import type { H3Event } from 'h3';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '../db';
import { logAdminAction, type AdminActor } from './adminLog';
import { changeFreeleechTokens } from './freeleechTokens';

export const tokenAmountSchema = z.number().int().min(-1000).max(1000).refine((n) => n !== 0);

const tokens = (n: number) => `${n} freeleech token${n === 1 ? '' : 's'}`;

export async function grantTokens(
  event: H3Event, admin: AdminActor & { username: string }, userId: string, amount: number, reason: string
) {
  const balance = await db.transaction((tx) => changeFreeleechTokens(tx, {
    userId, amount, type: 'admin', description: `${reason} (by ${admin.username})`,
  }));
  const [member] = await db.select({ username: schema.users.username }).from(schema.users)
    .where(eq(schema.users.id, userId));
  const username = member?.username ?? null;
  await logAdminAction(event, admin, {
    action: 'user.tokens',
    targetType: 'user',
    targetId: userId,
    summary: amount > 0
      ? `Granted ${tokens(amount)} to ${username ?? 'a member'}`
      : `Removed ${tokens(-amount)} from ${username ?? 'a member'}`,
    metadata: { amount, reason },
  });
  return { members: 1, balance, username };
}

/** Every account that can use the site: not banned, nor waiting for its payment */
export async function giveTokensToAll(amount: number, description: string): Promise<number> {
  // One statement: each balance moves together with its ledger line
  const rows = await db.execute(sql`
    with paid as (
      update users set freeleech_tokens = freeleech_tokens + ${amount}
      where not is_banned and not payment_pending
        and (reserved_until is null or reserved_until <= extract(epoch from now()) * 1000)
      returning id
    )
    insert into freeleech_token_transactions (id, user_id, amount, type, description)
    select gen_random_uuid()::text, id, ${amount}, 'admin', ${description} from paid
    returning 1`);
  return rows.length;
}

export async function grantTokensToAll(
  event: H3Event, admin: AdminActor & { username: string }, amount: number, reason: string
) {
  const members = await giveTokensToAll(amount, `${reason} (by ${admin.username})`);
  await logAdminAction(event, admin, {
    action: 'freeleech.tokens.grant',
    targetType: 'user',
    summary: `Granted ${tokens(amount)} to all ${members} members`,
    metadata: { amount, reason, members },
  });
  return { members, balance: null, username: null };
}
