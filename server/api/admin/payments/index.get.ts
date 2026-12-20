import { listPage } from '~~/shared/utils/listPages';
import { count, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../../../db';
import { registrationPayments, users } from '../../../db/schema';
import { requireAdminSession } from '../../../utils/adminAuth';
import { invoiceView } from '../../../utils/payments/invoices';

/**
 * GET /api/admin/payments
 * Locked accounts with their invoices, and the latest paid invoices
 */
export default defineEventHandler(async (event) => {
  await requireAdminSession(event);

  const query = getQuery(event);
  const paged = query.pendingPage != null || query.paidPage != null;
  const locked = listPage(query.pendingPage, paged ? 15 : 200);
  const settled = listPage(query.paidPage, paged ? 15 : 50);
  const pending = await db
    .select({ id: users.id, username: users.username, createdAt: users.createdAt })
    .from(users)
    .where(eq(users.paymentPending, true))
    .orderBy(desc(users.createdAt), desc(users.id))
    .limit(locked.limit).offset(locked.offset);

  const invoices = pending.length
    ? await db
        .select()
        .from(registrationPayments)
        .where(inArray(registrationPayments.userId, pending.map((u) => u.id)))
    : [];

  const paid = await db
    .select({ invoice: registrationPayments, username: users.username })
    .from(registrationPayments)
    .innerJoin(users, eq(users.id, registrationPayments.userId))
    .where(eq(registrationPayments.status, 'paid'))
    .orderBy(desc(registrationPayments.paidAt), desc(registrationPayments.id))
    .limit(settled.limit).offset(settled.offset);

  const totals = paged ? await Promise.all([
    db.select({ n: count() }).from(users).where(eq(users.paymentPending, true)),
    db.select({ n: count() }).from(registrationPayments).innerJoin(users, eq(users.id, registrationPayments.userId))
      .where(eq(registrationPayments.status, 'paid')),
  ]) : null;

  return {
    ...(totals && {
      pendingPagination: locked.pagination(totals[0][0]?.n ?? 0),
      paidPagination: settled.pagination(totals[1][0]?.n ?? 0),
    }),
    pending: pending.map((user) => ({
      ...user,
      invoices: invoices.filter((i) => i.userId === user.id).map(invoiceView),
    })),
    paid: paid.map((row) => ({
      username: row.username,
      approvedBy: row.invoice.approvedBy,
      ...invoiceView(row.invoice),
    })),
  };
});
