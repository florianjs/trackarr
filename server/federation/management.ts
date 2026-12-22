import { randomUUID } from 'node:crypto';
import { eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import { categoryTree, flattenCategories } from '../../shared/utils/categoryTree';
import { z } from 'zod';
import type { db } from '../db';
import { categories, federationPeerScopes, federationLinks as links, federationSources as sources, torrents,
  federationInvitations, federationCredentials, successionCases, federationWatches } from '../db/schema';
import { expired, localCanary, quarantine, type Clearance } from './canary';
import { INTERVAL, MAX_PENDING } from './protocol';
import { inventory, withdrawalImpact } from './preview';
import { resetWorker } from './lease';
import { locked, withdraw } from './catalog';
import type { Partner } from './protocol';

const category = z.string().min(1).max(128);
export const changeSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('leave') }).strict(),
  z.object({
    action: z.enum(['activate', 'resume', 'pause', 'revoke']),
    id: z.string().regex(/^[0-9a-f]{64}$/), generation: z.uuid().nullable(),
    exports: z.array(category).max(256), destination: category.nullable(),
  }).strict(),
]);

export async function overview(database: typeof db, peers: Partner[]) {
  const policies = await database.select().from(links);
  const scopes = await database.select().from(federationPeerScopes);
  const counts = await database.select({
    id: sources.linkId, n: sql<number>`count(*)::int`,
    pending: sql<number>`count(*) filter (where not ${torrents.isApproved} and ${torrents.isActive} and ${torrents.uploaderId} is null)::int`,
  }).from(sources).innerJoin(torrents, eq(torrents.id, sources.torrentId))
    .where(eq(sources.available, true)).groupBy(sources.linkId);
  const options = await database.select({ id: categories.id, name: categories.name, parentId: categories.parentId })
    .from(categories).orderBy(categories.name);
  const ids = new Set([...peers.map(p => p.id), ...policies.filter(p => p.state !== 'revoked').map(p => p.id)]);
  const offers = peers.length ? await inventory(database) : null;
  const impact = counts.length ? await withdrawalImpact(database) : null;
  return {
    localValid: !!await localCanary(database),
    hiddenOnExit: impact?.all ?? 0,
    categories: flattenCategories(categoryTree(options)).map(({ id, path }) => ({
      id, name: path, ...(offers?.get(id) ?? { candidates: 0, bytes: 0, excluded: 0, incomplete: 0 }),
    })),
    links: [...ids].map(id => {
      const row = policies.find(p => p.id === id);
      const peer = peers.find(p => p.id === id);
      const count = counts.find(c => c.id === id);
      return {
        id, host: peer?.host ?? null, address: peer?.address ?? null, state: row?.state ?? 'ready', generation: row?.generation ?? null,
        verified: !!row?.remoteEpoch && !!row.canaryUntil && !expired(row),
        exports: row?.exports ?? [], destination: row?.destination ?? null,
        peerScopes: scopes.filter(s=>s.linkId===id && s.generation===row?.generation)
          .map(({id,categoryId})=>({id,categoryId})),
        savedDestination: row?.destination ?? null, savedExports: [...(row?.exports ?? [])], receiving: !!row?.destination,
        hiddenOnStop: impact?.byLink.get(id) ?? 0,
        scanAt: row?.scanAt?.toISOString() ?? null, sentBytes: row?.sentBytes ?? 0, receivedBytes: row?.receivedBytes ?? 0,
        syncedAt: row?.syncedAt?.toISOString() ?? null, appliedPages: row?.appliedPages ?? 0,
        failed: !!row?.failedAt, failureKind: row?.failureKind ?? null,
        waitingMinutes: row?.failedAt ? Math.max(0, Math.floor((Date.now() - row.failedAt.getTime()) / 60_000)) : 0,
        retryAt: row?.retryAt?.toISOString() ?? null,
        skipped: row?.skipped ?? 0, count: count?.n ?? 0, pending: count?.pending ?? 0, maxPending: MAX_PENDING,
      };
    }),
  };
}

export async function changePolicy(database: typeof db, peers: Partner[], change: z.infer<typeof changeSchema>, verified?: Clearance) {
  return locked(database, async tx => {
    if (change.action === 'leave') {
      await tx.delete(federationInvitations).where(isNotNull(federationInvitations.sealed));
      await tx.delete(federationCredentials);
      const rows = await tx.update(links).set({
        state: 'revoked', ...resetWorker, exports: [], destination: null, generation: randomUUID(), cursor: '', auditCursor: '',
      }).where(ne(links.state, 'revoked')).returning({ id: links.id });
      return withdraw(tx, rows.map(row => row.id));
    }
    const [old] = await tx.select().from(links).where(eq(links.id, change.id));
    if ((old?.generation ?? null) !== change.generation || old?.state === 'revoked') return null;
    const generation = randomUUID();
    if (change.action === 'pause' || change.action === 'revoke') {
      if (!old) return null;
      if (change.action === 'pause') {
        if (old.state !== 'active') return null;
        await tx.update(links).set({ state: 'paused', ...resetWorker, generation, canaryUntil: null, remoteEpoch: null }).where(eq(links.id, old.id));
        return false;
      }
      await tx.update(links).set({ state: 'revoked', ...resetWorker, generation, exports: [], destination: null,
        cursor: '', auditCursor: '' }).where(eq(links.id, old.id));
      await tx.delete(federationCredentials).where(eq(federationCredentials.linkId, old.id));
      const [remaining] = await tx.select({ id: links.id }).from(links).where(ne(links.state, 'revoked')).limit(1);
      if (!remaining) await tx.delete(federationInvitations).where(isNotNull(federationInvitations.sealed));
      return withdraw(tx, [old.id]);
    }
    if (!peers.some(p => p.id === change.id)) return null;
    if (!await localCanary(tx)) { await quarantine(tx); return null; }
    if (old?.state === 'active' && expired(old)) { await quarantine(tx, old.id); return null; }
    if (change.action === 'resume') {
      if (old?.state !== 'quarantined' || !verified || expired(verified)) return null;
    } else if (old?.state === 'quarantined') return null;
    const selected = new Set(change.exports);
    if (change.destination) selected.add(change.destination);
    if (!selected.size) return null;
    const valid = await tx.select({ id: categories.id }).from(categories)
      .where(inArray(categories.id, [...selected]));
    if (valid.length !== selected.size) return null;
    // Saving the same policy again must not close peer scopes or drop the
    // choices members made under this agreement.
    if (change.action === 'activate' && old?.state === 'active' && old.destination === change.destination &&
        old.exports.length === new Set(change.exports).size && change.exports.every(id => old.exports.includes(id))) return false;
    const check = change.action === 'resume' ? verified :
      old?.state === 'active' ? {} : { remoteEpoch: null, canaryUntil: new Date(Date.now() + 3 * INTERVAL) };
    // A pause, manual canary recovery or outgoing policy edit need not
    // restart the incoming scan. Changing its destination starts a fresh pass.
    const incoming = old && old.destination === change.destination ? {} :
      { cursor:'', auditCursor:'', appliedPages:0, syncedAt:null, scanAt:null, skipped:0 };
    const settings = { generation, state:'active', ...resetWorker, ...check, ...incoming,
      exports:[...new Set(change.exports)], destination:change.destination, journalCursor:'' };
    await tx.insert(links).values({ id: change.id, ...settings })
      .onConflictDoUpdate({ target: links.id, set: settings });
    await tx.update(federationWatches).set({due:new Date(Date.now())}).where(eq(federationWatches.linkId,change.id));
    // A later outage requires a new closure decision and waiting period.
    if (change.action === 'resume') {
      await tx.update(successionCases).set({ incidentAt: null }).where(eq(successionCases.custodyLink, change.id));
    }
    return old?.destination && !change.destination ? withdraw(tx, [old.id]) : false;
  });
}
