import { and, eq, inArray } from 'drizzle-orm';
import type { Outfit } from '../../shared/utils/cosmetics';
import {
  parseCosmeticVisibility,
  visibleOutfit,
  type CosmeticVisibility,
} from '../../shared/utils/cosmeticVisibility';
import { db } from '../db';
import { memberCosmetics as inventory } from '../db/schema';
import { getSetting, SETTINGS_KEYS } from './settings';

export async function profileCosmetics(): Promise<CosmeticVisibility> {
  const value = await getSetting(SETTINGS_KEYS.PROFILE_COSMETICS);
  try { return parseCosmeticVisibility(value ? JSON.parse(value) : null); }
  catch { return parseCosmeticVisibility(null); }
}

export async function equippedStyles(ids: string[]) {
  const result = new Map<string, Outfit>();
  if (!ids.length) return result;
  const [visibility, rows] = await Promise.all([
    profileCosmetics(),
    db.select().from(inventory).where(and(inArray(inventory.userId, ids), eq(inventory.equipped, true))),
  ]);
  for (const row of rows) {
    const outfit = result.get(row.userId) ?? {};
    outfit[row.type] = row.variant;
    result.set(row.userId, outfit);
  }
  for (const [id, outfit] of result) result.set(id, visibleOutfit(outfit, visibility));
  return result;
}
