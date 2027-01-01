import { isCosmetic, validVariant } from '../../shared/utils/cosmetics';
import { z } from 'zod';
import { SHOP_ITEM_TYPES } from './bonus';

export const shopItemSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().max(500).nullable().optional(),
  type: z.enum(SHOP_ITEM_TYPES),
  price: z.number().int().min(1).max(10_000_000),
  // upload_credit: bytes; invite, freeleech_token: count; gif_avatar, username_change: ignored
  value: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(10000).default(0),
});

export function checkItemValue(item: { type: string; value: number }) {
  if (isCosmetic(item.type) && !validVariant(item.type, item.value)) {
    throw createError({statusCode:400, message:'Invalid variant'});
  }
  // Balances are 32-bit integers
  if (item.type === 'freeleech_token' && (item.value < 1 || item.value > 1000)) {
    throw createError({ statusCode: 400, message: 'Token items give between 1 and 1000 tokens' });
  }
  if ((item.type === 'upload_credit' || item.type === 'invite') && item.value <= 0) {
    throw createError({
      statusCode: 400,
      message: 'Upload credit and invite items need a positive value',
    });
  }
}
