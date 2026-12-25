import { z } from 'zod';
import { MAX_THEME_FILE_SIZE, normalizeThemeFile } from './themeFile';

export const MAX_SAVED_THEMES = 50;
export const MAX_THEME_NAME = 60;
export type SavedTheme = { id: string; name: string; file: string };
const name = z.string().trim().min(1).max(MAX_THEME_NAME);
const id = z.uuid();
const file = z.string().max(MAX_THEME_FILE_SIZE).transform((raw, ctx) => {
  const clean = normalizeThemeFile(raw);
  if (!clean || new TextEncoder().encode(clean).length > MAX_THEME_FILE_SIZE) {
    ctx.addIssue({ code: 'custom', message: 'Invalid theme' });
    return z.NEVER;
  }
  return clean;
});

export const themeChange = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), name, file }),
  z.object({ action: z.literal('rename'), id, name }),
  z.object({ action: z.literal('update'), id, file }),
  z.object({ action: z.literal('delete'), id }),
]);
export type ThemeChange = z.infer<typeof themeChange>;
export function changeThemes(list: SavedTheme[], change: ThemeChange, newId: () => string) {
  const existing = change.action === 'create' ? undefined : list.find(item => item.id === change.id);
  if (change.action !== 'create' && !existing) return 'missing';
  if ('name' in change && list.some(item => item !== existing &&
    item.name.normalize().toLowerCase() === change.name.normalize().toLowerCase())) return 'duplicate';
  if (change.action === 'create') {
    if (list.length >= MAX_SAVED_THEMES) return 'full';
    return [{ id: newId(), name: change.name, file: change.file }, ...list];
  }
  const rest = list.filter(item => item !== existing);
  if (change.action === 'delete') return rest;
  if (change.action === 'rename') return list.map(item => item === existing ? { ...item, name: change.name } : item);
  return [{ ...existing!, file: change.file }, ...rest];
}
