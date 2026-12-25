import { describe, expect, it } from 'vitest';
import { duration, timeLeft } from '../app/utils/questDisplay';
import { previewQuests } from '../app/utils/previewQuests';

describe('member quests', () => {
  it('distinguishes cumulative seeding hours from the time until a weekly reset', () => {
    const hours = 40 * 3600;
    expect(duration(hours, 'en')).toBe('40 hr');
    expect(timeLeft(hours * 1000, 'en')).toBe('1 day 16 hr');
    expect(timeLeft(15000, 'en')).toBe('1 min');
    expect(duration(30, 'en')).toBe('30 sec');
    expect(duration(30000, 'fr').replace(/\s/g, ' ')).toBe('8 h 20 min');
  });

  it('previews the current UTC week with no future check marks', () => {
    const sample = previewQuests(Date.parse('2026-12-25T02:00:00Z'), key => key);
    expect(sample.days).toHaveLength(56);
    expect(sample.week.filter(day => day.isToday).map(day => day.day)).toEqual(['2026-12-25']);
    expect(sample.week.map(day => day.qualified)).toEqual([true, true, true, true, true, false, false]);
    expect(sample.quests.map(q => q.periodStart)).toEqual(['2026-12-25', '2026-12-21']);
  });
});
