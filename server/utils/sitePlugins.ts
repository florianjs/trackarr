import { cleanGuides } from './guideText';
import { eq, sql } from 'drizzle-orm';
import { db } from '../db';
import { panicState, pollVotes, sitePages, sitePlugins, uploads, users } from '../db/schema';
import { PANIC_LOCK_ID, decryptJsonOrKeep, decryptOrKeep, encrypt, encryptJson } from './panic';
import type { PanicTx } from './panicRun';
import {
  activeLaunch, acceptsVote, nextPluginState, pluginConfig, SITE_PLUGINS, validatePluginRegistry,
  isStoredPlugin, type PluginBlocks, type PluginChange,
  type PluginState, type PollResults,
} from '../../shared/utils/sitePlugins';

// Validate at the plugin entry points. A bad graph should never block login
// or the ability to recover a site through the panic controls.
let validated = false;
function checkRegistry() {
  if (validated) return;
  validatePluginRegistry(SITE_PLUGINS);
  validated = true;
}

function stateOf(row: typeof sitePlugins.$inferSelect): PluginState | undefined {
  const config = pluginConfig.safeParse(row.config);
  if (!config.success || config.data.id !== row.id) return;
  const data = config.data.id === 'guides' ? cleanGuides(config.data) : config.data;
  if (!data) return;
  return { enabled: row.enabled, revision: row.revision, config: data };
}

export async function checkPanic(tx: PanicTx) {
  await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
  const [state] = await tx.select({ locked: panicState.isEncrypted }).from(panicState).limit(1);
  if (state?.locked) throw createError({ statusCode: 503, message: 'Site locked' });
}

// Registration and launch changes use the same lock, including the first
// activation when there is no configuration row to lock yet.
export const REGISTRATION_LOCK = 7_202_601;

export async function getLaunch(connection: PanicTx | typeof db = db) {
  const [row] = await connection.select().from(sitePlugins).where(eq(sitePlugins.id, 'launch'));
  if (!row?.enabled) return null;
  const state = stateOf(row);
  if (!state) throw createError({ statusCode: 503, message: 'Launch unavailable' });
  return activeLaunch(state, Date.now());
}

export async function listSitePlugins() {
  checkRegistry();
  const rows = await db.select().from(sitePlugins);
  return rows.flatMap(row => stateOf(row) ?? []);
}

export async function getRescueGuide() {
  checkRegistry();
  return db.transaction(async tx => {
    await checkPanic(tx);
    const [row] = await tx.select().from(sitePlugins).where(eq(sitePlugins.id, 'guides')).for('share');
    if (!row?.enabled) return null;
    const config = stateOf(row)?.config;
    if (config?.id !== 'guides') throw createError({ statusCode: 503 });
    return config.rescue ?? null;
  });
}

function conflict(): never {
  throw createError({ statusCode: 409, message: 'Plugin changed. Reload and try again.' });
}

export async function saveSitePlugin(change: PluginChange, upload?: typeof uploads.$inferInsert) {
  checkRegistry();
  const id = change.action === 'toggle' ? change.id : change.config.id;
  return db.transaction(async tx => {
    await checkPanic(tx);
    if (id === 'launch') await tx.execute(sql`select pg_advisory_xact_lock(${REGISTRATION_LOCK})`);
    const [row] = await tx.select().from(sitePlugins).where(eq(sitePlugins.id, id)).for('update');
    const current = row && stateOf(row);
    if (row && !current) conflict();
    const next = nextPluginState(current, change);
    if (!next) conflict();
    if (next.config.id === 'guides') {
      const safe = cleanGuides(next.config);
      if (!safe) throw createError({ statusCode: 400, message: 'Invalid guide content' });
      next.config = safe;
    }
    if ('endsAt' in next.config && next.enabled && Date.parse(next.config.endsAt) <= Date.now()) {
      throw createError({ statusCode: 400, message: 'Choose a future date' });
    }
    if (next.config.id === 'launch' || next.config.id === 'sponsor') {
      const previous = current?.config.id === next.config.id ? current.config.media : undefined;
      if (next.config.id === 'sponsor' && !next.config.media) {
        throw createError({ statusCode: 400, message: 'A sponsor image is required' });
      }
      if (upload) {
        if (next.config.media !== upload.name) conflict();
        await tx.insert(uploads).values(upload);
      } else if (next.config.media && next.config.media !== previous) {
        throw createError({ statusCode: 400, message: 'Upload the image or video first' });
      }
      if (previous && previous !== next.config.media) await tx.delete(uploads).where(eq(uploads.name, previous));
    }
    if (next.config.id === 'launch' && current?.enabled && current.config.id === 'launch'
      && (!next.enabled || current.config.endsAt !== next.config.endsAt)) {
      // Moving a launch only affects accounts that have never opened.
      const now = Date.now();
      const scheduled = activeLaunch(next, now);
      await tx.update(users).set({ reservedUntil: scheduled ? Date.parse(scheduled.endsAt) : now })
        .where(sql`${users.reservedUntil} > ${now}`);
    }
    if (row) {
      await tx.update(sitePlugins).set(next).where(eq(sitePlugins.id, id));
      if (id === 'polls' && change.action === 'configure') await tx.delete(pollVotes);
    } else {
      const [created] = await tx.insert(sitePlugins).values({ id, ...next }).onConflictDoNothing().returning();
      if (!created) conflict();
    }
    return next;
  });
}

async function results(tx: PanicTx, size: number, userId: string): Promise<PollResults> {
  const counts = Array<number>(size).fill(0);
  let mine: number | null = null;
  const rows = await tx.select({
    choice: pollVotes.choice, count: sql<number>`count(*)::int`,
    own: sql<boolean>`bool_or(${pollVotes.userId} = ${userId})`,
  }).from(pollVotes).groupBy(pollVotes.choice);
  for (const row of rows) {
    const index = Number(row.choice);
    if (!Number.isInteger(index) || index < 0 || index >= size) continue;
    counts[index] = row.count;
    if (row.own) mine = index;
  }
  return { counts, mine };
}

// Shared row locks let members vote concurrently. Disabling or replacing a poll
// waits for accepted votes, and a stale tab cannot vote on a different question.
export async function memberPluginBlocks(userId: string, vote?: { choice: number; revision: number }) {
  checkRegistry();
  return db.transaction(async tx => {
    await checkPanic(tx);
    const rows = await tx.select().from(sitePlugins).where(eq(sitePlugins.enabled, true)).for('share');
    const blocks: PluginBlocks = {};
    for (const row of rows) {
      const state = stateOf(row);
      if (!state) {
        if (isStoredPlugin(row.id)) (blocks.failed ??= []).push(row.id);
        continue;
      }
      const { config, revision } = state;
      if (config.id === 'polls') {
        if (vote) {
          if (!acceptsVote(state, vote)) conflict();
          await tx.insert(pollVotes).values({ userId, choice: String(vote.choice) }).onConflictDoNothing();
        }
        try {
          // A failed aggregate must not abort a sibling countdown. The nested
          // transaction is a savepoint on the same connection. Never mask a
          // failed vote or acknowledge a write that will be rolled back.
          const tally = vote
            ? await results(tx, config.choices.length, userId)
            : await tx.transaction(inner => results(inner, config.choices.length, userId));
          blocks.polls = { config, revision, results: tally };
        } catch (error) {
          if (vote) throw error;
          (blocks.failed ??= []).push('polls');
        }
      } else if (config.id === 'guides' && config.home) {
        blocks.guides = { config: { id: 'guides', home: config.home }, revision };
      } else if (config.id === 'countdown' && Date.parse(config.endsAt) > Date.now()) {
        blocks.countdown = { config, revision };
      }
    }
    if (vote && !blocks.polls) throw createError({ statusCode: 404, message: 'Poll unavailable' });
    return blocks;
  });
}

export async function protectSitePlugins(tx: PanicTx, key: Buffer, phase: 'encrypt' | 'restore') {
  for (const row of await tx.select().from(sitePages)) {
    const protect = (value: unknown) => phase === 'encrypt' ? encryptJson(value, key) : decryptJsonOrKeep(value, key);
    await tx.update(sitePages).set({
      draft: protect(row.draft), published: row.published === null ? null : protect(row.published),
    }).where(eq(sitePages.id, row.id));
  }
  for (const row of await tx.select().from(sitePlugins)) {
    const config = phase === 'encrypt' ? encryptJson(row.config, key) : decryptJsonOrKeep(row.config, key);
    await tx.update(sitePlugins).set({ config }).where(eq(sitePlugins.id, row.id));
  }
  for (const vote of await tx.select().from(pollVotes)) {
    const choice = phase === 'encrypt' ? encrypt(vote.choice, key) : decryptOrKeep(vote.choice, key)!;
    await tx.update(pollVotes).set({ choice }).where(eq(pollVotes.userId, vote.userId));
  }
}
