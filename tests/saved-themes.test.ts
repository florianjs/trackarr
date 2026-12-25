import { describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE, type Appearance } from '../shared/utils/appearance';
import { changeThemes, MAX_SAVED_THEMES, themeChange } from '../shared/utils/savedThemes';
import { applyThemeFile, themeFile } from '../shared/utils/themeFile';

const file = themeFile(DEFAULT_APPEARANCE);
const id = '7ed51339-9fe5-4bc6-8a4c-dc7c97e40d0b';
const entry = { id, name: 'Été', file };
const create = { action: 'create' as const, file, name: ' Été ' };

describe('personal editor templates', () => {
  it('only accepts named themes and drops site data', () => {
    const raw = JSON.parse(file);
    raw.theme.home.questImage = '/uploads/quest-1234567890abcdef.webp';
    raw.theme.home.title = 'private';
    const input = themeChange.parse({ ...create, file: JSON.stringify(raw) });
    expect(changeThemes([], input, () => id)).toEqual([entry]);
    for (const bad of [{ name: '  ' }, { name: 'a'.repeat(61) }, { file: '{}' }, { file: 'bad' }]) {
      expect(themeChange.safeParse({ ...create, ...bad }).success).toBe(false);
    }
  });

  it('requires an explicit update and rejects duplicate or unknown entries', () => {
    const list = [entry];
    const next = () => id;
    expect(changeThemes(list, { ...create, name: 'été'.normalize('NFD') }, next)).toBe('duplicate');
    expect(changeThemes(list, { action: 'rename', id, name: 'New' }, next)).toEqual([{ ...entry, name: 'New' }]);
    expect(changeThemes(list, { action: 'update', id, file: 'new' }, next)).toEqual([{ ...entry, file: 'new' }]);
    expect(changeThemes(list, { action: 'delete', id }, next)).toEqual([]);
    expect(changeThemes([], { action: 'delete', id }, next)).toBe('missing');
    expect(changeThemes(Array(MAX_SAVED_THEMES).fill(entry), { ...create, name: 'New' }, next)).toBe('full');
  });

  it('keeps the receiving site’s currency and balance settings', () => {
    const layout = { ...DEFAULT_APPEARANCE.layout, pointName: 'Perles', hideAccountBalance: true };
    const local = { ...DEFAULT_APPEARANCE, layout };
    expect(themeFile(local)).not.toContain('Perles');
    expect(applyThemeFile(local, file)?.layout).toMatchObject({ pointName: 'Perles', hideAccountBalance: true });
  });

  it('uses the receiving site’s artwork and never requires a missing file', () => {
    const site = (questBackdrop: string, questImage?: string): Appearance => ({
      ...DEFAULT_APPEARANCE, home: { ...DEFAULT_APPEARANCE.home, questImage,
        sections: [{ id: 'quests', visible: true, options: { questBackdrop } }] },
    });
    const text = themeFile(site('custom', 'blob:local'));
    expect(text).not.toContain('blob:');
    expect(applyThemeFile(site('shrine'), text)?.home.sections?.[0]?.options?.questBackdrop).toBe('shrine');
    const local = '/uploads/quest-1234567890abcdef.webp';
    const copy = applyThemeFile(site('shrine', local), text);
    expect(copy?.home.questImage).toBe(local);
    expect(copy?.home.sections?.[0]?.options?.questBackdrop).toBe('custom');
    expect(applyThemeFile(DEFAULT_APPEARANCE, text)?.home.sections?.[0]?.options).toBeUndefined();
  });
});
