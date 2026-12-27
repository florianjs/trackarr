import { z } from 'zod';
import { requireAdminSession } from '../../../utils/adminAuth';
import { getMcpActivityLogs, getMcpActivityStats, listMcpAccounts } from '../../../utils/mcpActivity';
import { validateQuery } from '../../../utils/schemas';
import { db, schema } from '../../../db';
import { inArray } from 'drizzle-orm';
import { getSettingFresh, SETTINGS_KEYS } from '../../../utils/settings';

const querySchema = z.object({
  panel: z.enum(['config', 'accounts', 'logs']).default('config'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
  search: z.string().trim().max(64).default(''),
});

export default defineEventHandler(async event => {
  await requireAdminSession(event);
  const query = validateQuery(event, querySchema);
  const cleanupPending = await getSettingFresh(SETTINGS_KEYS.PANIC_REDIS_PURGE_PENDING) !== null;
  const [stats, rawLogs, accounts] = await Promise.all([
    query.panel === 'config' && !cleanupPending ? getMcpActivityStats() : null,
    query.panel === 'logs' && !cleanupPending ? getMcpActivityLogs(query.limit, query.offset) : [],
    query.panel === 'accounts' ? listMcpAccounts(query.limit, query.offset, query.search) : [],
  ]);
  const ids = [...new Set(rawLogs.map(log => log.userId))];
  const names = ids.length ? await db.select({ id: schema.users.id, username: schema.users.username })
    .from(schema.users).where(inArray(schema.users.id, ids)) : [];
  const usernames = new Map(names.map(user => [user.id, user.username]));
  return {
    stats,
    logs: rawLogs.map(({ userId, ...log }) => ({ ...log, username: usernames.get(userId) ?? null })),
    accounts: accounts.map(({ blockedId, lastUsedAt, ...account }) => ({ ...account, blocked: !!blockedId, lastUsedAt: lastUsedAt?.toISOString() ?? null })),
  };
});
