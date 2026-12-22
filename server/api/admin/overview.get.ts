import { protectionAlert } from '../../federation/protection';
import { count, desc, eq } from 'drizzle-orm';
import { db, schema } from '../../db';
import { requireAdminSession } from '../../utils/adminAuth';
import { listSecurityAlerts } from '../../utils/alerts';

export default defineEventHandler(async event => {
  await requireAdminSession(event);
  const { torrents, users, reports, hnrTracking } = schema;
  const [accounts, waiting, flagged, violations, alerts, protection, recent] = await Promise.all([
    db.select({ n: count() }).from(users),
    db.select({ n: count() }).from(torrents).where(eq(torrents.isApproved, false)),
    db.select({ n: count() }).from(reports).where(eq(reports.status, 'pending')),
    db.select({ n: count() }).from(hnrTracking).where(eq(hnrTracking.isHnr, true)),
    listSecurityAlerts().then(items => items.length).catch(() => null),
    protectionAlert(db),
    db.query.torrents.findMany({
      columns: { name: true, infoHash: true, poster: true, banner: true, size: true, createdAt: true, isApproved: true },
      with: { category: { columns: { name: true } } },
      orderBy: [desc(torrents.createdAt), desc(torrents.id)],
      limit: 4,
    }),
  ]);
  return {
    protection,
    users: accounts[0]!.n,
    queue: { pending: waiting[0]!.n, reports: flagged[0]!.n, hnr: violations[0]!.n, alerts },
    recent,
  };
});
