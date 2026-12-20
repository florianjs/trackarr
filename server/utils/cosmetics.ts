import { and, eq, inArray } from 'drizzle-orm';
import type { Outfit } from '../../shared/utils/cosmetics';
import { db } from '../db';
import { memberCosmetics as inventory } from '../db/schema';

export async function equippedStyles(ids: string[]) {
  const result = new Map<string, Outfit>();
  if (!ids.length) return result;
  const rows = await db.select().from(inventory).where(and(inArray(inventory.userId, ids), eq(inventory.equipped, true)));
  for (const row of rows) {
    const outfit = result.get(row.userId) ?? {};
    outfit[row.type] = row.variant;
    result.set(row.userId, outfit);
  }
  return result;
}
