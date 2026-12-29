import { describe, expect, it } from 'vitest';
import {
  DAY_MS,
  addDayKeys,
  computeStreaks,
  currentWeekKeys,
  dayKeyFromNumber,
  dayNumberFromKey,
  effectiveReward,
  effectiveRewardsMode,
  isQualifiedSeedDay,
  mondayIndex,
  mondayIndexFromKey,
  nextMilestone,
  normalizeMilestoneLadder,
  parseAutoClaim,
  parseMilestoneLadder,
  parseStreaksMode,
  parseThresholdSeconds,
  pendingMilestoneGrants,
  periodBounds,
  periodStartKey,
  questComplete,
  questProgressValue,
  questUnit,
  recentDayKeys,
  serializeMilestoneLadder,
  utcDayKey,
  utcDayNumber,
  weekStartDayKey,
} from '../shared/utils/quests';

describe('UTC day and week helpers', () => {
  it('keys days by UTC midnight', () => {
    const late = Date.UTC(2026, 0, 1, 23, 59, 59, 999);
    expect(utcDayKey(late)).toBe('2026-01-01');
    expect(utcDayNumber(late)).toBe(Math.floor(late / DAY_MS));
    expect(dayNumberFromKey('2026-01-01')).toBe(utcDayNumber(late));
    expect(dayKeyFromNumber(dayNumberFromKey('2026-01-01'))).toBe('2026-01-01');
    expect(addDayKeys('2026-01-01', 1)).toBe('2026-01-02');
    expect(addDayKeys('2025-12-31', 1)).toBe('2026-01-01');
    expect(Number.isNaN(dayNumberFromKey('not-a-day'))).toBe(true);
  });

  it('aligns weeks to Monday 00:00 UTC', () => {
    // 2026-01-01 is a Thursday
    const thursday = Date.UTC(2026, 0, 1, 12);
    expect(mondayIndex(utcDayNumber(thursday))).toBe(3);
    expect(mondayIndexFromKey('2025-12-29')).toBe(0);
    expect(mondayIndexFromKey('2026-01-04')).toBe(6);
    expect(weekStartDayKey(utcDayNumber(thursday))).toBe('2025-12-29');
    expect(currentWeekKeys(thursday)).toEqual([
      '2025-12-29', '2025-12-30', '2025-12-31', '2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04',
    ]);
    expect(periodStartKey('daily', thursday)).toBe('2026-01-01');
    expect(periodStartKey('weekly', thursday)).toBe('2025-12-29');
    const bounds = periodBounds('weekly', thursday);
    expect(bounds.startKey).toBe('2025-12-29');
    expect(bounds.endKey).toBe('2026-01-05');
    expect(bounds.startMs).toBe(Date.UTC(2025, 11, 29));
    expect(bounds.endMs).toBe(Date.UTC(2026, 0, 5));
  });

  it('lists the last 56 UTC days oldest first', () => {
    const now = Date.UTC(2026, 0, 10, 12);
    const days = recentDayKeys(now, 56);
    expect(days).toHaveLength(56);
    expect(days.at(0)).toBe('2025-11-16');
    expect(days.at(-1)).toBe('2026-01-10');
  });
});

describe('streak evaluation', () => {
  const day = (key: string, hours: number) => ({ day: key, seedSeconds: hours * 3600 });

  it('qualifies a day only at the threshold', () => {
    expect(isQualifiedSeedDay(28799, 28800)).toBe(false);
    expect(isQualifiedSeedDay(28800, 28800)).toBe(true);
    expect(isQualifiedSeedDay(NaN, 28800)).toBe(false);
  });

  it('keeps a run through the open UTC day ending yesterday', () => {
    const now = Date.UTC(2026, 0, 10, 12);
    const summary = computeStreaks([
      day('2026-01-06', 9),
      day('2026-01-07', 8),
      day('2026-01-08', 8),
      day('2026-01-09', 8),
    ], 8 * 3600, now);
    expect(summary.current).toBe(4);
    expect(summary.longest).toBe(4);
    expect(summary.best).toBe(4);
    expect(summary.today).toBe('2026-01-10');
    expect(summary.todayQualified).toBe(false);
    expect(summary.qualifiedCount).toBe(4);
  });

  it('breaks the current streak after a missed day and ignores future rows', () => {
    const now = Date.UTC(2026, 0, 10, 12);
    const summary = computeStreaks([
      day('2026-01-01', 8),
      day('2026-01-02', 8),
      day('2026-01-03', 8),
      day('2026-01-05', 8),
      day('2026-01-08', 8),
      day('2026-01-09', 8),
      day('2026-01-10', 8),
      day('2026-01-11', 8),
    ], 8 * 3600, now);
    expect(summary.current).toBe(3);
    expect(summary.longest).toBe(3);
    expect(summary.todayQualified).toBe(true);
  });

  it('reports the longest historical run even when the current one is shorter', () => {
    const now = Date.UTC(2026, 0, 20, 12);
    const summary = computeStreaks([
      day('2026-01-01', 8), day('2026-01-02', 8), day('2026-01-03', 8),
      day('2026-01-04', 8), day('2026-01-05', 8),
      day('2026-01-19', 8),
    ], 8 * 3600, now);
    expect(summary.current).toBe(1);
    expect(summary.longest).toBe(5);
  });

  it('respects a changed threshold when evaluated live', () => {
    const rows = [day('2026-01-08', 4), day('2026-01-09', 9)];
    const now = Date.UTC(2026, 0, 10, 12);
    expect(computeStreaks(rows, 8 * 3600, now).current).toBe(1);
    expect(computeStreaks(rows, 3 * 3600, now).current).toBe(2);
  });
});

describe('milestone ladder and reward visibility', () => {
  it('parses settings with safe defaults', () => {
    expect(parseStreaksMode('off')).toBe('off');
    expect(parseStreaksMode('bogus')).toBe('full');
    expect(parseStreaksMode(null)).toBe('full');
    expect(parseAutoClaim('true')).toBe(true);
    expect(parseAutoClaim(undefined)).toBe(false);
    expect(parseThresholdSeconds(null)).toBe(28800);
    expect(parseThresholdSeconds('-1')).toBe(28800);
    expect(parseThresholdSeconds('bad')).toBe(28800);
    expect(parseThresholdSeconds('0')).toBe(0);
    expect(parseThresholdSeconds('3600.9')).toBe(3600);
  });

  it('normalizes the fixed ladder and ignores invalid steps', () => {
    const ladder = normalizeMilestoneLadder([
      { days: 7, rewardPoints: 50, trophyId: 't1' },
      { days: 7, rewardPoints: 99, trophyId: null },
      { days: 4, rewardPoints: 10, trophyId: null },
      { days: 30, rewardPoints: 1000, trophyId: null },
    ]);
    expect(ladder.map(step => step.days)).toEqual([3, 7, 14, 30, 60, 100, 365]);
    expect(ladder.find(step => step.days === 7)).toEqual({ days: 7, rewardPoints: 50, rewardTokens: 0, trophyId: 't1' });
    expect(ladder.find(step => step.days === 30)).toEqual({ days: 30, rewardPoints: 0, rewardTokens: 0, trophyId: null });
    expect(parseMilestoneLadder('{bad json')).toEqual(ladder.map(step => ({ ...step })).map(step => step.days === 7 ? { days: 7, rewardPoints: 0, rewardTokens: 0, trophyId: null } : step));
    expect(parseMilestoneLadder(serializeMilestoneLadder(ladder))).toEqual(ladder);
  });

  it('finds the next unreached step by longest streak', () => {
    const ladder = normalizeMilestoneLadder([{ days: 7, rewardPoints: 25, trophyId: null }]);
    expect(nextMilestone(ladder, 0)?.days).toBe(3);
    expect(nextMilestone(ladder, 2)?.days).toBe(3);
    expect(nextMilestone(ladder, 3)?.days).toBe(7);
    expect(nextMilestone(ladder, 365)).toBeNull();
  });

  it('degrades full mode without bonus points and turns off with off', () => {
    expect(effectiveRewardsMode('full', true)).toBe('full');
    expect(effectiveRewardsMode('full', false)).toBe('trophies_only');
    expect(effectiveRewardsMode('trophies_only', true)).toBe('trophies_only');
    expect(effectiveRewardsMode('off', true)).toBeNull();
  });

  it('computes effective rewards per mode', () => {
    expect(effectiveReward({ rewardPoints: 25, trophyId: 't1', trophyAvailable: true }, 'full'))
      .toEqual({ points: 25, rewardPoints: 25, tokens: 0, trophyId: 't1', hasReward: true });
    expect(effectiveReward({ rewardPoints: 25, trophyId: 't1', trophyAvailable: true }, 'trophies_only'))
      .toEqual({ points: 0, rewardPoints: 0, tokens: 0, trophyId: 't1', hasReward: true });
    expect(effectiveReward({ rewardPoints: 25, trophyId: null }, 'trophies_only').hasReward).toBe(false);
    expect(effectiveReward({ rewardPoints: 25, trophyId: 'gone', trophyAvailable: false }, 'full'))
      .toEqual({ points: 25, rewardPoints: 25, tokens: 0, trophyId: null, hasReward: true });
    expect(effectiveReward({ rewardPoints: 0, trophyId: null }, 'full').hasReward).toBe(false);
  });

  it('gives freeleech tokens on their own, but not in trophies-only mode', () => {
    const reward = { rewardPoints: 0, rewardTokens: 2, trophyId: null };
    expect(effectiveReward(reward, 'full')).toMatchObject({ tokens: 2, points: 0, hasReward: true });
    expect(effectiveReward(reward, 'trophies_only')).toMatchObject({ tokens: 0, hasReward: false });
    const ladder = normalizeMilestoneLadder([{ days: 3, rewardTokens: 1 }, { days: 7, rewardTokens: 51 }]);
    expect(pendingMilestoneGrants(ladder, 10, [], 'full', () => true))
      .toEqual([{ days: 3, rewardPoints: 0, rewardTokens: 1, trophyId: null }]);
  });

  it('grants reached configured milestones once and skips ineffective ones', () => {
    const ladder = normalizeMilestoneLadder([
      { days: 3, rewardPoints: 10, trophyId: null },
      { days: 7, rewardPoints: 0, trophyId: 't1' },
      { days: 14, rewardPoints: 50, trophyId: 't2' },
      { days: 30, rewardPoints: 0, trophyId: null },
    ]);
    const available = (id: string) => id !== 't2';
    const due = pendingMilestoneGrants(ladder, 20, [3, 14], 'full', available);
    expect(due).toEqual([{ days: 7, rewardPoints: 0, rewardTokens: 0, trophyId: 't1' }]);
    expect(pendingMilestoneGrants(ladder, 20, [3], 'full', available)).toEqual([
      { days: 7, rewardPoints: 0, rewardTokens: 0, trophyId: 't1' },
      { days: 14, rewardPoints: 50, rewardTokens: 0, trophyId: null },
    ]);
    // In trophies-only mode point-only steps write no grant row
    expect(pendingMilestoneGrants(ladder, 5, [], 'trophies_only', available)).toEqual([]);
    expect(pendingMilestoneGrants(ladder, 8, [], 'trophies_only', available)).toEqual([
      { days: 7, rewardPoints: 0, rewardTokens: 0, trophyId: 't1' },
    ]);
    // Unavailable trophies and unreached steps are skipped
    expect(pendingMilestoneGrants(ladder, 20, [], 'trophies_only', available)).toEqual([
      { days: 7, rewardPoints: 0, rewardTokens: 0, trophyId: 't1' },
    ]);
  });
});

describe('quest progress helpers', () => {
  it('maps metrics to display units', () => {
    expect(questUnit('seed_seconds')).toBe('seconds');
    expect(questUnit('approved_uploads')).toBe('count');
    expect(questUnit('reseed_answers')).toBe('count');
    expect(questUnit('bounty_points')).toBe('points');
  });

  it('reads the period activity for each metric', () => {
    const activity = { seedSeconds: 7200, approvedUploads: 2, reseedAnswers: 1 };
    expect(questProgressValue('seed_seconds', activity, 0)).toBe(7200);
    expect(questProgressValue('approved_uploads', activity, 0)).toBe(2);
    expect(questProgressValue('reseed_answers', activity, 0)).toBe(1);
    expect(questProgressValue('bounty_points', activity, 75)).toBe(75);
    expect(questProgressValue('seed_seconds', { ...activity, seedSeconds: -5 }, 0)).toBe(0);
  });

  it('only completes positive targets', () => {
    expect(questComplete(10, 10)).toBe(true);
    expect(questComplete(9.99, 10)).toBe(false);
    expect(questComplete(10, 0)).toBe(false);
    expect(questComplete(NaN, 10)).toBe(false);
  });
});
