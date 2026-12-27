import { z } from 'zod';
import { SETTINGS_KEYS, getSetting, getSettingFresh } from '../utils/settings';
import { isDemoMode } from '../utils/demo';
import type { PlayerSettings } from '../../shared/utils/mediaPlayer';
import demo from './demo.json';

export function playableHash(hash: string) {
  return !isDemoMode() || hash === demo.hash;
}

export const playerSchema = z.object({
  enabled: z.boolean(),
  percent: z.number().int().min(0).max(100),
  billing: z.enum(['pieces', 'file']),
  intro: z.boolean(),
}).strict();

export async function playerSettings(fresh = true): Promise<PlayerSettings> {
  const raw = await (fresh ? getSettingFresh : getSetting)(SETTINGS_KEYS.MEDIA_PLAYER);
  if (raw) {
    try {
      return playerSchema.parse(JSON.parse(raw));
    } catch { /* Invalid configuration must leave the reader off. */ }
  }
  return { enabled: false, percent: isDemoMode() ? 0 : 100, billing: 'pieces', intro: true };
}
