import { and, eq } from 'drizzle-orm';
import { federationLinks } from '../../db/schema';
import { clearance, localCanary, type Clearance } from '../../federation/canary';
import { exchange } from '../../federation/transport';
import { db } from '../../db';
import { invalidateTrackerTorrents } from '../../tracker/client';
import { requireAdminSession } from '../../utils/adminAuth';
import { logAdminAction } from '../../utils/adminLog';
import { isDemoMode } from '../../utils/demo';
import { rateLimit, RATE_LIMITS } from '../../utils/rateLimit';
import { validateBody } from '../../utils/schemas';
import { partners, federationDisabled } from '../../federation/protocol';
import { loadPeers } from '../../federation/pairing';
import { federationScheduler } from '../../federation/scheduler';
import { changePolicy, changeSchema } from '../../federation/management';

export default defineEventHandler(async event => {
  const session = await requireAdminSession(event);
  if (isDemoMode()) throw createError({ statusCode: 404 });
  await rateLimit(event, RATE_LIMITS.mutation);
  const change = await validateBody(event, changeSchema);
  const opening = change.action === 'activate' || change.action === 'resume';
  if (opening && federationDisabled()) throw createError({ statusCode: 403 });
  const peers = opening ? (await loadPeers(db, useRuntimeConfig().appSecret, partners())).peers : [];
  let verified: Clearance | undefined;
  if (change.action === 'resume') {
    const peer = peers.find(p => p.id === change.id);
    const [row] = await db.select().from(federationLinks).where(and(
      eq(federationLinks.id, change.id), eq(federationLinks.state, 'quarantined'),
    ));
    if (!peer || !row || row.generation !== change.generation || !await localCanary(db)) {
      throw createError({ statusCode: 409 });
    }
    verified = clearance(await exchange(peer, { action: 'canary' }).catch(() => null)) ?? undefined;
    if (!verified) throw createError({ statusCode: 409, message: 'Partner canary unverified' });
  }
  const invalidated = await changePolicy(db, peers, change, verified);
  if (invalidated === null) throw createError({ statusCode: 409, message: 'Check the current federation policy' });
  if (invalidated) invalidateTrackerTorrents();
  if (opening) federationScheduler.wake?.();
  await logAdminAction(event, session.user, {
    action: 'federation.' + change.action, targetType: 'federation',
    targetId: change.action === 'leave' ? 'all' : change.id.slice(0, 12),
    summary: 'Federation policy changed',
    metadata: opening ? { categories: change.exports.length, receive: !!change.destination } : {},
  });
  return { success: true };
});
