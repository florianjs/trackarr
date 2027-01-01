/**
 * Bonus points (issue #48)
 *
 * Pure rules (seeding accrual, shop effects, bounty transitions) are kept
 * free of DB access so they can be unit tested; `changeBonusPoints` is the
 * single place balances move, always with a ledger entry.
 */

import { randomUUID } from 'crypto';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import type { db as Db } from '../db';
import { bonusTransactions, users } from '../db/schema';

// ============================================================================
// Seeding accrual
// ============================================================================

/** Announces further apart than this do not earn more (client went away) */
export const MAX_ACCRUAL_SECONDS = 3600;

export function computeSeedPoints(
  elapsedSeconds: number,
  pointsPerDay: number
): number {
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0) return 0;
  if (!Number.isFinite(pointsPerDay) || pointsPerDay <= 0) return 0;
  const seconds = Math.min(elapsedSeconds, MAX_ACCRUAL_SECONDS);
  return (pointsPerDay * seconds) / 86400;
}

// ============================================================================
// Shop
// ============================================================================

import { cosmeticTypes, isCosmetic, validVariant, type CosmeticType } from '../../shared/utils/cosmetics';

export const SHOP_ITEM_TYPES = ['upload_credit', 'gif_avatar', 'username_change', 'invite', 'freeleech_token', ...cosmeticTypes] as const;
export type ShopItemType = (typeof SHOP_ITEM_TYPES)[number];

export function shopPrice(item: { type: string; price: number }, isAdmin: boolean) {
  return isAdmin && item.type === 'username_change' ? 0 : item.price;
}

export interface PurchaseTarget {
  canUseGifAvatar: boolean;
}

export type PurchaseEffect =
  | { kind: 'cosmetic'; type: CosmeticType; variant: number }
  | { kind: 'upload_credit'; bytes: number }
  | { kind: 'gif_avatar' }
  | { kind: 'username_change' }
  | { kind: 'invite'; count: number }
  | { kind: 'freeleech_token'; count: number };

/**
 * Resolve what buying an item does, or why it cannot be bought.
 */
export function resolvePurchase(
  item: { type: string; value: number; isActive: boolean },
  target: PurchaseTarget
): { ok: true; effect: PurchaseEffect } | { ok: false; reason: string } {
  if (!item.isActive) return { ok: false, reason: 'Item is not available' };

  if (isCosmetic(item.type) && validVariant(item.type, item.value)) {
    return { ok: true, effect: { kind: 'cosmetic', type: item.type, variant: item.value } };
  }
  switch (item.type) {
    case 'upload_credit':
      if (!(item.value > 0)) return { ok: false, reason: 'Invalid item' };
      return { ok: true, effect: { kind: 'upload_credit', bytes: item.value } };
    case 'invite':
      if (!(item.value > 0)) return { ok: false, reason: 'Invalid item' };
      return { ok: true, effect: { kind: 'invite', count: item.value } };
    case 'freeleech_token':
      if (!(item.value > 0)) return { ok: false, reason: 'Invalid item' };
      return { ok: true, effect: { kind: 'freeleech_token', count: item.value } };
    case 'username_change':
      return { ok: true, effect: { kind: 'username_change' } };
    case 'gif_avatar':
      if (target.canUseGifAvatar) {
        return { ok: false, reason: 'You already own this item' };
      }
      return { ok: true, effect: { kind: 'gif_avatar' } };
    default:
      return { ok: false, reason: 'Invalid item' };
  }
}

// ============================================================================
// Bounties
// ============================================================================

export {
  canBountyAction,
  type BountyAction,
  type BountyActor,
  type BountyStatus,
} from '../../shared/utils/bounties';

// ============================================================================
// Balance changes
// ============================================================================

export type Tx = Parameters<Parameters<typeof Db.transaction>[0]>[0];

export class InsufficientPointsError extends Error {
  constructor() {
    super('Not enough bonus points');
  }
}

/**
 * Move a user's balance and record it in the ledger, inside `tx`.
 * Debits fail atomically (no negative balance, safe against races).
 */
export async function changeBonusPoints(
  tx: Tx,
  entry: {
    userId: string;
    amount: number;
    type: string;
    description?: string;
    refId?: string;
  }
): Promise<void> {
  if (!Number.isFinite(entry.amount) || entry.amount === 0) return;

  const conditions = [eq(users.id, entry.userId)];
  if (entry.amount < 0) {
    conditions.push(gte(users.bonusPoints, -entry.amount));
  }

  const updated = await tx
    .update(users)
    .set({ bonusPoints: sql`${users.bonusPoints} + ${entry.amount}` })
    .where(and(...conditions))
    .returning({ id: users.id });

  if (updated.length === 0) {
    throw new InsufficientPointsError();
  }

  await tx.insert(bonusTransactions).values({
    id: randomUUID(),
    userId: entry.userId,
    amount: entry.amount,
    type: entry.type,
    description: entry.description,
    refId: entry.refId,
  });
}

/**
 * Convert InsufficientPointsError into a 400 for API handlers
 */
export function rethrowBonusError(err: unknown): never {
  if (err instanceof InsufficientPointsError) {
    throw createError({ statusCode: 400, message: err.message });
  }
  throw err;
}

/**
 * Throw 403 when the bonus system is disabled
 */
export async function requireBonusEnabled(): Promise<void> {
  const { getBonusSettings } = await import('./settings');
  const settings = await getBonusSettings();
  if (!settings.enabled) {
    throw createError({ statusCode: 403, message: 'Bonus system is disabled' });
  }
}

/**
 * Award the upload bonus once per torrent, when it becomes approved
 */
export async function awardUploadBonus(
  database: typeof Db,
  torrent: { id: string; infoHash: string; uploaderId: string | null; name: string }
): Promise<void> {
  if (!torrent.uploaderId) return;
  await database.transaction((tx) => creditUploadBonus(tx, torrent));
}

/**
 * Same, inside the caller's transaction: approving a torrent and paying its
 * upload bonus commit together, so a failed credit leaves it pending and the
 * approval can simply be retried.
 */
export async function creditUploadBonus(
  tx: Tx,
  torrent: { id: string; infoHash: string; uploaderId: string | null; name: string }
): Promise<void> {
  if (!torrent.uploaderId) return;

  const { getBonusSettings } = await import('./settings');
  // On the transaction's own connection: see getSetting() about transactions
  const settings = await getBonusSettings(tx);
  if (!settings.enabled || settings.pointsPerUpload <= 0) return;

  // Keyed by info hash: deleting and re-uploading the same torrent creates a
  // new row id and must not pay again. Older entries were keyed by row id.
  const [already] = await tx
    .select({ id: bonusTransactions.id })
    .from(bonusTransactions)
    .where(
      and(
        eq(bonusTransactions.type, 'upload'),
        inArray(bonusTransactions.refId, [torrent.infoHash, torrent.id])
      )
    )
    .limit(1);
  if (already) return;

  await changeBonusPoints(tx, {
    userId: torrent.uploaderId,
    amount: settings.pointsPerUpload,
    type: 'upload',
    description: torrent.name,
    refId: torrent.infoHash,
  });
}
