import { describe, expect, it } from 'vitest';
import { questDraft, quotaFull, seedLimit, takenTrophies } from '../app/utils/questAdmin';
import { darkInk, questChoices, questImage } from '../shared/utils/questBackgrounds';
import { existsSync } from 'node:fs';

describe('quest builder', () => {
  const rows = ['a','b','c'].map(id => ({ ...questDraft('seed_seconds'), id, rewardTrophyId: id }));
  it('reserves one slot per active quest and allows editing the last slot', () => {
    expect(quotaFull(rows, 'daily')).toBe(true);
    expect(quotaFull(rows, 'weekly')).toBe(false);
    expect(quotaFull(rows, 'daily', 'b')).toBe(false);
    expect(quotaFull(rows.map(row => ({ ...row, enabled: false })), 'daily')).toBe(false);
    expect(seedLimit('weekly')).toBe(168 * 3600);
    expect(seedLimit('daily')).toBe(24 * 3600);
  });
  it('keeps existing trophy assignments except for the quest being edited', () => {
    expect(takenTrophies(rows, [{ days: 7, trophyId: 'd', rewardPoints: 0 }], 'b')).toEqual(new Set(['a','c','d']));
    expect(questDraft('seed_seconds',rows[0])).not.toHaveProperty('id');
  });
  it('ships every scene and thumbnail and excludes arbitrary paths', () => {
    for (const id of [...questChoices.scene, ...questChoices.epic]) {
      for (const thumbnail of [true,false]) expect(existsSync('public' + questImage(id, thumbnail))).toBe(true);
    }
    expect(questImage('../test')).toBeUndefined();
    expect(darkInk('#ffffff')).toBe(true);
    expect(darkInk('#191c3b')).toBe(false);
  });
});
