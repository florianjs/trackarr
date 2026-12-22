import { db } from '../../db';
import { requireAdminSession } from '../../utils/adminAuth';
import { isDemoMode } from '../../utils/demo';
import { partners, federationDisabled } from '../../federation/protocol';
import { loadPeers, pendingInvites } from '../../federation/pairing';
import { capacityReport } from '../../federation/capacity';
import { overview } from '../../federation/management';

export default defineEventHandler(async event => {
  await requireAdminSession(event);
  if (isDemoMode()) throw createError({ statusCode: 404 });
  let peers: ReturnType<typeof partners> = [];
  let invalid = false;
  try { peers = partners(); } catch { invalid = true; }
  setHeader(event, 'cache-control', 'no-store');
  const secret = useRuntimeConfig().appSecret;
  const loaded = await loadPeers(db, secret, peers);
  return {
    ...await overview(db, loaded.peers),
    invitations: await pendingInvites(db, secret), invalid: invalid || loaded.invalid,
    disabled: federationDisabled(),
    capacity: await capacityReport(db),
  };
});
