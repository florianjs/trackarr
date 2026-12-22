import { db } from '../../db';
import { changeWatch, watchCommand, watchPage } from '../../utils/sourceWatch';
import { requireAdminSession } from '../../utils/adminAuth';
import { logAdminAction } from '../../utils/adminLog';
import { isDemoMode } from '../../utils/demo';
import { rateLimit, RATE_LIMITS } from '../../utils/rateLimit';
import { validateBody } from '../../utils/schemas';

export default defineEventHandler(async event => {
  const session = await requireAdminSession(event);
  if (isDemoMode()) throw createError({statusCode:404});
  setHeader(event,'cache-control','no-store');
  const cmd = await validateBody(event, watchCommand);
  await rateLimit(event, cmd.action === 'list' ? RATE_LIMITS.admin : RATE_LIMITS.mutation);
  if (cmd.action === 'list') {
    const report = await watchPage(db, cmd);
    if (!report) throw createError({statusCode:409});
    return report;
  }
  if (!await changeWatch(db, cmd)) throw createError({statusCode:409});
  await logAdminAction(event, session.user, {
    action:'rarity.' + cmd.action, targetType:cmd.action === 'call' ? 'torrent' : 'site',
    targetId:cmd.action === 'call' ? cmd.hash : 'source_watch',
    summary:cmd.action === 'call' ? 'Changed local reseed call' : 'Changed source monitoring',
    metadata:{enabled:cmd.enable},
  });
  return {ok:true};
});
