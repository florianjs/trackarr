import { z } from 'zod';
import { MILESTONE_REWARD_TOKENS_MAX } from './freeleechTokens';

/**
 * Seed streaks and daily/weekly quests (issue #265).
 *
 * Pure rules shared by the tracker-adjacent server code, the APIs and the UI:
 * UTC day/week keys, streak evaluation, the fixed milestone ladder, effective
 * reward visibility per mode and quest unit/progress helpers.
 */

export const DAY_MS = 86_400_000;
export const WEEK_DAYS = 7;

export const STREAKS_MODES = ['off', 'full', 'trophies_only'] as const;
export type StreaksMode = typeof STREAKS_MODES[number];
export const DEFAULT_STREAKS_MODE: StreaksMode = 'full';

export const QUEST_CADENCES = ['daily', 'weekly'] as const;
export type QuestCadence = typeof QUEST_CADENCES[number];

export const QUEST_METRICS = ['seed_seconds', 'approved_uploads', 'reseed_answers', 'bounty_points'] as const;
export type QuestMetric = typeof QUEST_METRICS[number];

export const STREAK_MILESTONE_DAYS = [3, 7, 14, 30, 60, 100, 365] as const;
export type StreakMilestoneDay = typeof STREAK_MILESTONE_DAYS[number];

export const DEFAULT_STREAK_THRESHOLD_SECONDS = 8 * 60 * 60;
export const MAX_ENABLED_QUESTS_PER_CADENCE = 3;
export const QUEST_REWARD_POINTS_MAX = 100;
export const STREAK_MILESTONE_REWARD_POINTS_MAX = 500;

export interface StreakMilestone {
  days: StreakMilestoneDay;
  rewardPoints: number;
  rewardTokens: number;
  trophyId: string | null;
}

export const defaultMilestoneLadder = (): StreakMilestone[] =>
  STREAK_MILESTONE_DAYS.map(days => ({ days, rewardPoints: 0, rewardTokens: 0, trophyId: null }));

export const milestoneStepSchema = z.object({
  days: z.number().int().refine(
    (days): days is StreakMilestoneDay => (STREAK_MILESTONE_DAYS as readonly number[]).includes(days),
    'Unknown milestone day'
  ),
  rewardPoints: z.number().int().min(0).max(STREAK_MILESTONE_REWARD_POINTS_MAX).default(0),
  rewardTokens: z.number().int().min(0).max(MILESTONE_REWARD_TOKENS_MAX).default(0),
  trophyId: z.string().trim().min(1).max(64).nullable().default(null),
}).strict();

export const milestoneLadderSchema = z.array(milestoneStepSchema).min(1).max(STREAK_MILESTONE_DAYS.length)
  .refine(steps => new Set(steps.map(step => step.days)).size === steps.length, 'Duplicate milestone day');

export const questRulesSchema = z.object({
  mode: z.enum(STREAKS_MODES),
  autoClaim: z.boolean(),
  thresholdSeconds: z.number().int().min(0).max(86400),
  ladder: milestoneLadderSchema,
}).strict();

export const questCadenceSchema = z.enum(QUEST_CADENCES);
export const questMetricSchema = z.enum(QUEST_METRICS);

export function parseStreaksMode(value: string | null | undefined): StreaksMode {
  const mode = value?.trim();
  return (STREAKS_MODES as readonly string[]).includes(mode ?? '') ? mode as StreaksMode : DEFAULT_STREAKS_MODE;
}

/** A legacy installation already set to off has no previous mode. */
export function resumeStreaksMode(value: string | null | undefined) {
  const mode = parseStreaksMode(value);
  return mode === 'off' ? 'full' : mode;
}

export function parseAutoClaim(value: string | null | undefined): boolean {
  return value === 'true';
}

export function parseThresholdSeconds(value: string | null | undefined): number {
  if (value == null) return DEFAULT_STREAK_THRESHOLD_SECONDS;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return DEFAULT_STREAK_THRESHOLD_SECONDS;
  return Math.floor(n);
}

export function normalizeMilestoneLadder(input: unknown): StreakMilestone[] {
  const byDay = new Map<number, StreakMilestone>();
  if (Array.isArray(input)) {
    for (const raw of input) {
      const parsed = milestoneStepSchema.safeParse(raw);
      if (!parsed.success || byDay.has(parsed.data.days)) continue;
      byDay.set(parsed.data.days, {
        days: parsed.data.days,
        rewardPoints: parsed.data.rewardPoints ?? 0,
        rewardTokens: parsed.data.rewardTokens ?? 0,
        trophyId: parsed.data.trophyId ?? null,
      });
    }
  }
  return STREAK_MILESTONE_DAYS.map(days => byDay.get(days) ?? { days, rewardPoints: 0, rewardTokens: 0, trophyId: null });
}

export function parseMilestoneLadder(value: string | null | undefined): StreakMilestone[] {
  if (!value) return defaultMilestoneLadder();
  let raw: unknown;
  try {
    raw = JSON.parse(value);
  } catch {
    return defaultMilestoneLadder();
  }
  return normalizeMilestoneLadder(raw);
}

export function serializeMilestoneLadder(steps: unknown): string {
  return JSON.stringify(normalizeMilestoneLadder(steps));
}

/** 0 = Monday … 6 = Sunday for a UTC day index (Unix epoch was a Thursday). */
export function mondayIndex(day: number): number {
  return (((day + 3) % WEEK_DAYS) + WEEK_DAYS) % WEEK_DAYS;
}

export function utcDayNumber(ms: number): number {
  return Math.floor(ms / DAY_MS);
}

export function dayKeyFromNumber(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export function dayNumberFromKey(key: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return NaN;
  return Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / DAY_MS);
}

export function utcDayKey(ms = Date.now()): string {
  return dayKeyFromNumber(utcDayNumber(ms));
}

export function addDayKeys(key: string, delta: number): string {
  return dayKeyFromNumber(dayNumberFromKey(key) + delta);
}

export function mondayIndexFromKey(key: string): number {
  return mondayIndex(dayNumberFromKey(key));
}

export function weekStartDayNumber(day: number): number {
  return day - mondayIndex(day);
}

export function weekStartDayKey(day: number): string {
  return dayKeyFromNumber(weekStartDayNumber(day));
}

/** Period key used in `quest_claims.period_start`: UTC day or Monday UTC. */
export function periodStartKey(cadence: QuestCadence, nowMs = Date.now()): string {
  const day = utcDayNumber(nowMs);
  return cadence === 'weekly' ? weekStartDayKey(day) : dayKeyFromNumber(day);
}

export function periodBounds(cadence: QuestCadence, nowMs = Date.now()) {
  const startKey = periodStartKey(cadence, nowMs);
  const startDay = dayNumberFromKey(startKey);
  const endDay = startDay + (cadence === 'weekly' ? WEEK_DAYS : 1);
  const endKey = dayKeyFromNumber(endDay);
  return {
    startKey,
    endKey,
    startMs: startDay * DAY_MS,
    endMs: endDay * DAY_MS,
    start: new Date(startDay * DAY_MS),
    end: new Date(endDay * DAY_MS),
  };
}

/** Oldest → newest UTC day keys, ending today (inclusive). */
export function recentDayKeys(nowMs = Date.now(), count = 56): string[] {
  const today = utcDayNumber(nowMs);
  return Array.from({ length: count }, (_, index) => dayKeyFromNumber(today - count + 1 + index));
}

/** Monday → Sunday keys of the UTC week containing `nowMs`. */
export function currentWeekKeys(nowMs = Date.now()): string[] {
  const monday = weekStartDayNumber(utcDayNumber(nowMs));
  return Array.from({ length: WEEK_DAYS }, (_, index) => dayKeyFromNumber(monday + index));
}

export interface DailySeed {
  day: string;
  seedSeconds: number;
}

export interface StreakSummary {
  current: number;
  longest: number;
  best: number;
  today: string;
  todayQualified: boolean;
  qualifiedCount: number;
}

export function isQualifiedSeedDay(seedSeconds: number, thresholdSeconds: number): boolean {
  return Number.isFinite(seedSeconds) && seedSeconds >= thresholdSeconds;
}

/**
 * Current streak counts consecutive qualified UTC days, with grace through the
 * open UTC day: a run ending yesterday still counts. Longest streak is the
 * historical max across all recorded days.
 */
export function computeStreaks(
  days: Iterable<DailySeed>,
  thresholdSeconds: number,
  nowMs = Date.now()
): StreakSummary {
  const today = utcDayNumber(nowMs);
  const qualified = new Set<number>();
  for (const row of days) {
    const day = dayNumberFromKey(row.day);
    if (Number.isFinite(day) && day <= today && isQualifiedSeedDay(row.seedSeconds, thresholdSeconds)) {
      qualified.add(day);
    }
  }

  let current = 0;
  let cursor = qualified.has(today) ? today : today - 1;
  while (qualified.has(cursor)) {
    current++;
    cursor--;
  }

  const sorted = [...qualified].sort((a, b) => a - b);
  let longest = 0;
  let run = 0;
  let previous = NaN;
  for (const day of sorted) {
    run = day === previous + 1 ? run + 1 : 1;
    if (run > longest) longest = run;
    previous = day;
  }

  return {
    current,
    longest,
    best: longest,
    today: dayKeyFromNumber(today),
    todayQualified: qualified.has(today),
    qualifiedCount: qualified.size,
  };
}

/** Next not-yet-passed step, or null once the whole ladder is reached. */
export function nextMilestone<T extends { days: number }>(ladder: readonly T[], longestStreak: number): T | null {
  return ladder.find(step => step.days > longestStreak) ?? null;
}

export interface EffectiveReward {
  points: number;
  rewardPoints: number;
  tokens: number;
  trophyId: string | null;
  hasReward: boolean;
}

/**
 * Effective mode for rewards: full behaves as trophies_only while bonus points
 * are disabled. Null means the streak/quest feature is off.
 */
export function effectiveRewardsMode(mode: StreaksMode, bonusEnabled: boolean): 'full' | 'trophies_only' | null {
  if (mode === 'off') return null;
  return mode === 'trophies_only' || !bonusEnabled ? 'trophies_only' : 'full';
}

export function effectiveReward(
  reward: { rewardPoints: number; rewardTokens?: number; trophyId: string | null; trophyAvailable?: boolean },
  mode: 'full' | 'trophies_only'
): EffectiveReward {
  const points = mode === 'full' && Number.isFinite(reward.rewardPoints) && reward.rewardPoints > 0
    ? reward.rewardPoints
    : 0;
  const tokens = mode === 'full' ? Math.max(0, reward.rewardTokens ?? 0) : 0;
  const trophyId = reward.trophyId && reward.trophyAvailable !== false ? reward.trophyId : null;
  return { points, rewardPoints: points, tokens, trophyId, hasReward: points > 0 || tokens > 0 || !!trophyId };
}

export interface PendingMilestoneGrant {
  days: StreakMilestoneDay;
  rewardPoints: number;
  rewardTokens: number;
  trophyId: string | null;
}

/**
 * Configured, reached steps that have no grant row yet. Unconfigured (or not
 * effective in the current mode) steps produce no grant row, so configuring
 * them later can still pay eligible members once.
 */
export function pendingMilestoneGrants(
  ladder: readonly StreakMilestone[],
  longestStreak: number,
  grantedDays: Iterable<number>,
  mode: 'full' | 'trophies_only',
  trophyAvailable: (trophyId: string) => boolean
): PendingMilestoneGrant[] {
  const granted = new Set(grantedDays);
  const due: PendingMilestoneGrant[] = [];
  for (const step of [...ladder].sort((a, b) => a.days - b.days)) {
    if (step.days > longestStreak || granted.has(step.days)) continue;
    const reward = effectiveReward({
      rewardPoints: step.rewardPoints,
      rewardTokens: step.rewardTokens,
      trophyId: step.trophyId,
      trophyAvailable: step.trophyId ? trophyAvailable(step.trophyId) : false,
    }, mode);
    if (!reward.hasReward) continue;
    due.push({ days: step.days, rewardPoints: reward.points, rewardTokens: reward.tokens, trophyId: reward.trophyId });
  }
  return due;
}

export type QuestUnit = 'seconds' | 'count' | 'points';

export function questUnit(metric: QuestMetric): QuestUnit {
  if (metric === 'seed_seconds') return 'seconds';
  if (metric === 'bounty_points') return 'points';
  return 'count';
}

export function questProgressValue(
  metric: QuestMetric,
  activity: { seedSeconds: number; approvedUploads: number; reseedAnswers: number },
  bountyPoints = 0
): number {
  switch (metric) {
    case 'seed_seconds': return Math.max(0, activity.seedSeconds);
    case 'approved_uploads': return Math.max(0, activity.approvedUploads);
    case 'reseed_answers': return Math.max(0, activity.reseedAnswers);
    case 'bounty_points': return Math.max(0, bountyPoints);
  }
}

export function questComplete(progress: number, target: number): boolean {
  return Number.isFinite(progress) && Number.isFinite(target) && target > 0 && progress >= target;
}
