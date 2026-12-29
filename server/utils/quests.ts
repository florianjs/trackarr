import { z } from 'zod';
import { SITE_PLUGINS } from '../../shared/utils/sitePlugins';
import { and, asc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { db } from '../db';
import {
  bounties,
  bountyContributions,
  memberDailyActivity,
  memberTrophies,
  questClaims,
  quests,
  streakMilestoneGrants,
  trophies,
  users,
  type Quest,
} from '../db/schema';
import { changeBonusPoints, type Tx } from './bonus';
import { changeFreeleechTokens } from './freeleechTokens';
import { QUEST_REWARD_TOKENS_MAX } from '../../shared/utils/freeleechTokens';
import {
  SETTINGS_KEYS,
  questResumePreference,
  getSettingsFresh,
  getSettingFresh,
  setSetting,
  type SettingsExecutor,
} from './settings';
import { requireTrophies, trophiesEnabled } from './trophies';
import { withTrophyLabel } from '../db/defaultTrophies';
import {
  MAX_ENABLED_QUESTS_PER_CADENCE,
  QUEST_REWARD_POINTS_MAX,
  STREAKS_MODES,
  computeStreaks,
  currentWeekKeys,
  dayKeyFromNumber,
  effectiveReward,
  effectiveRewardsMode,
  isQualifiedSeedDay,
  nextMilestone,
  normalizeMilestoneLadder,
  parseAutoClaim,
  parseMilestoneLadder,
  parseStreaksMode,
  resumeStreaksMode,
  parseThresholdSeconds,
  pendingMilestoneGrants,
  periodBounds,
  questComplete,
  questMetricSchema,
  questCadenceSchema,
  questProgressValue,
  questUnit,
  recentDayKeys,
  serializeMilestoneLadder,
  utcDayKey,
  type QuestCadence,
  type QuestMetric,
  type StreakMilestone,
  type StreaksMode,
} from '../../shared/utils/quests';

// ============================================================================
// Settings
// ============================================================================

export interface QuestSettings {
  mode: StreaksMode;
  autoClaim: boolean;
  thresholdSeconds: number;
  ladder: StreakMilestone[];
}

export async function getQuestSettings(executor: SettingsExecutor = db): Promise<QuestSettings> {
  const { STREAKS_MODE, QUESTS_AUTO_CLAIM, STREAK_THRESHOLD_SECONDS, STREAK_MILESTONE_LADDER } = SETTINGS_KEYS;
  const values = await getSettingsFresh([
    STREAKS_MODE, QUESTS_AUTO_CLAIM, STREAK_THRESHOLD_SECONDS, STREAK_MILESTONE_LADDER,
  ], executor);
  return {
    mode: parseStreaksMode(values.get(STREAKS_MODE)),
    autoClaim: parseAutoClaim(values.get(QUESTS_AUTO_CLAIM)),
    thresholdSeconds: parseThresholdSeconds(values.get(STREAK_THRESHOLD_SECONDS)),
    ladder: parseMilestoneLadder(values.get(STREAK_MILESTONE_LADDER)),
  };
}

const questRulesSchema = SITE_PLUGINS.quests.schema;
export const questSettingsInputSchema = z.union([
  questRulesSchema.extend({ previous: questRulesSchema }),
  z.object({ enabled: z.boolean(), expectedMode: z.enum(STREAKS_MODES) }).strict(),
]);

export const questInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).default(''),
  cadence: questCadenceSchema,
  metric: questMetricSchema,
  target: z.number().finite().positive().max(1_000_000_000),
  rewardPoints: z.number().int().min(0).max(QUEST_REWARD_POINTS_MAX).default(0),
  rewardTokens: z.number().int().min(0).max(QUEST_REWARD_TOKENS_MAX).default(0),
  rewardTrophyId: z.preprocess(value => value === '' ? null : value, z.string().trim().min(1).max(64).nullable().default(null)),
  enabled: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(100_000).default(0),
}).strict().refine(quest => quest.rewardPoints > 0 || quest.rewardTokens > 0 || !!quest.rewardTrophyId, 'A quest needs a reward')
  // Seed time is real time, whatever the number of torrents
  .refine(quest => quest.metric !== 'seed_seconds' || quest.target <= (quest.cadence === 'daily' ? 1 : 7) * 86400,
    'More seed time than the period holds');

/** Serializes reward assignment edits so one trophy never rewards two things. */
export async function lockQuestRewards(tx: Tx): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(7202665)`);
}

/** Not from the cache: another process may just have changed it */
async function currentLadder(conn: SettingsExecutor): Promise<StreakMilestone[]> {
  return parseMilestoneLadder(await getSettingFresh(SETTINGS_KEYS.STREAK_MILESTONE_LADDER, conn));
}

/** Call under lockQuestRewards */
export async function isQuestReward(conn: SettingsExecutor, trophyId: string): Promise<boolean> {
  const [quest] = await conn.select({ id: quests.id }).from(quests)
    .where(eq(quests.rewardTrophyId, trophyId)).limit(1);
  return !!quest || (await currentLadder(conn)).some(step => step.trophyId === trophyId);
}

/** Call under lockQuestRewards */
export async function validateRewardAssignments(
  conn: SettingsExecutor,
  input: { ladder?: StreakMilestone[]; quest?: { id?: string; rewardTrophyId: string | null } }
): Promise<void> {
  const ladder = input.ladder ?? await currentLadder(conn);
  const rows = await conn.select({ id: quests.id, trophyId: quests.rewardTrophyId }).from(quests);
  const assigned = [
    ...ladder.map(step => step.trophyId),
    ...rows.filter(row => row.id !== input.quest?.id).map(row => row.trophyId),
    input.quest?.rewardTrophyId,
  ].filter(id => !!id);
  if (new Set(assigned).size !== assigned.length) {
    throw createError({ statusCode: 400, message: 'A trophy can only be attached to one quest or milestone' });
  }

  // Only what this request sets: a trophy deleted since must not block the rest
  const added = (input.ladder ?? []).map(step => step.trophyId).concat(input.quest?.rewardTrophyId ?? null)
    .filter(id => id !== null);
  if (!added.length) return;
  const found = await conn.select({ id: trophies.id, metric: trophies.metric }).from(trophies)
    .where(and(inArray(trophies.id, added), eq(trophies.deleted, false)));
  if (found.length !== added.length) throw createError({ statusCode: 400, message: 'Unknown trophy' });
  // The others are bought, discovered or earned by their own condition
  if (found.some(row => row.metric !== 'quest')) {
    throw createError({ statusCode: 400, message: 'This trophy is not meant to be a quest or streak reward' });
  }
}

export async function assertEnabledQuestCap(
  conn: SettingsExecutor,
  cadence: QuestCadence,
  enabled: boolean,
  excludeId?: string
): Promise<void> {
  if (!enabled) return;
  const rows = await conn.select({ id: quests.id }).from(quests)
    .where(and(eq(quests.enabled, true), eq(quests.cadence, cadence)));
  const enabledCount = rows.filter(row => row.id !== excludeId).length;
  if (enabledCount >= MAX_ENABLED_QUESTS_PER_CADENCE) {
    throw createError({
      statusCode: 400,
      message: `At most ${MAX_ENABLED_QUESTS_PER_CADENCE} enabled ${cadence} quests are allowed`,
    });
  }
}

export async function saveQuestSettings(
  tx: Tx,
  input: z.infer<typeof questSettingsInputSchema>
): Promise<QuestSettings> {
  await lockQuestRewards(tx);
  const current = parseStreaksMode(await getSettingFresh(SETTINGS_KEYS.STREAKS_MODE, tx));
  // Both entry points remember the configured mode, even when bonus points
  // are temporarily disabled and the effective mode is trophies only.
  const stale = 'enabled' in input
    ? current !== input.expectedMode
    : JSON.stringify(await getQuestSettings(tx)) !== JSON.stringify(input.previous);
  if (stale) {
    throw createError({ statusCode: 409, message: 'Quest settings changed. Refresh and try again.' });
  }
  const updatedAt = new Date();
  if (current !== 'off' && ('enabled' in input ? !input.enabled : input.mode === 'off')) {
    await setSetting(SETTINGS_KEYS.STREAKS_RESUME_MODE, current, tx, updatedAt);
  }
  if ('enabled' in input) {
    if (input.enabled !== (current !== 'off')) {
      const mode = input.enabled
        ? resumeStreaksMode(await questResumePreference(tx))
        : 'off';
      await setSetting(SETTINGS_KEYS.STREAKS_MODE, mode, tx, updatedAt);
    }
    return getQuestSettings(tx);
  }
  const ladder = normalizeMilestoneLadder(input.ladder);
  await validateRewardAssignments(tx, { ladder });
  if (input.mode !== current) await setSetting(SETTINGS_KEYS.STREAKS_MODE, input.mode, tx, updatedAt);
  await setSetting(SETTINGS_KEYS.QUESTS_AUTO_CLAIM, String(input.autoClaim), tx);
  await setSetting(SETTINGS_KEYS.STREAK_THRESHOLD_SECONDS, String(input.thresholdSeconds), tx);
  await setSetting(SETTINGS_KEYS.STREAK_MILESTONE_LADDER, serializeMilestoneLadder(ladder), tx);
  return { mode: input.mode, autoClaim: input.autoClaim, thresholdSeconds: input.thresholdSeconds, ladder };
}

// ============================================================================
// Activity counters
// ============================================================================

/**
 * False for a banned account. Deleting an account bans it and removes its
 * activity: with the row locked, that waits for what `tx` writes, or comes first.
 * Points and roles update this row later in `tx`: taking the same lock now keeps
 * one order, account then activity, for every request.
 */
async function lockMember(tx: Tx, userId: string): Promise<boolean> {
  const [member] = await tx.select({ id: users.id }).from(users)
    .where(and(eq(users.id, userId), eq(users.isBanned, false))).for('no key update');
  return !!member;
}

/** Count an upload on the UTC day it is approved, or published without review */
export async function recordApprovedUpload(
  tx: Tx,
  uploaderId: string | null | undefined,
  nowMs = Date.now()
): Promise<void> {
  if (!uploaderId) return;
  // Off keeps no daily activity, as in the tracker (tracker/src/settings.rs)
  if (parseStreaksMode(await getSettingFresh(SETTINGS_KEYS.STREAKS_MODE, tx)) === 'off' || !await trophiesEnabled(tx)) return;
  if (!await lockMember(tx, uploaderId)) return;
  const day = utcDayKey(nowMs);
  await tx.insert(memberDailyActivity).values({ userId: uploaderId, day, approvedUploads: 1 })
    .onConflictDoUpdate({
      target: [memberDailyActivity.userId, memberDailyActivity.day],
      set: { approvedUploads: sql`${memberDailyActivity.approvedUploads} + 1` },
    });
}

interface ActivityRow {
  day: string;
  seedSeconds: number;
  approvedUploads: number;
  reseedAnswers: number;
}

async function loadActivityRows(conn: SettingsExecutor, userId: string): Promise<ActivityRow[]> {
  return conn.select({
    day: memberDailyActivity.day,
    seedSeconds: memberDailyActivity.seedSeconds,
    approvedUploads: memberDailyActivity.approvedUploads,
    reseedAnswers: memberDailyActivity.reseedAnswers,
  }).from(memberDailyActivity)
    .where(eq(memberDailyActivity.userId, userId))
    .orderBy(asc(memberDailyActivity.day));
}

function sumActivity(rows: readonly ActivityRow[], startKey: string, endKey: string) {
  let seedSeconds = 0;
  let approvedUploads = 0;
  let reseedAnswers = 0;
  for (const row of rows) {
    if (row.day < startKey || row.day >= endKey) continue;
    seedSeconds += row.seedSeconds;
    approvedUploads += row.approvedUploads;
    reseedAnswers += row.reseedAnswers;
  }
  return { seedSeconds, approvedUploads, reseedAnswers };
}

/**
 * Points given to bounties, counted when the bounty is filled. Until then it
 * can be cancelled and refunded, which would make the quest reward free.
 */
async function loadBountyPoints(conn: SettingsExecutor, userId: string, nowMs: number) {
  const weekly = periodBounds('weekly', nowMs);
  const daily = periodBounds('daily', nowMs);
  const rows = await conn.select({ amount: bountyContributions.amount, filledAt: bounties.filledAt })
    .from(bountyContributions)
    .innerJoin(bounties, eq(bounties.id, bountyContributions.bountyId))
    .where(and(
      eq(bountyContributions.userId, userId),
      eq(bounties.status, 'filled'),
      gte(bounties.filledAt, weekly.start),
      lt(bounties.filledAt, weekly.end)
    ));
  const sum = (items: typeof rows) => items.reduce((total, row) => total + row.amount, 0);
  return {
    daily: sum(rows.filter(row => row.filledAt && row.filledAt >= daily.start && row.filledAt < daily.end)),
    weekly: sum(rows),
  };
}

/** Trophies a quest or milestone can give now, with their display name */
async function availableTrophies(conn: SettingsExecutor) {
  const rows = await conn.select({ id: trophies.id, name: trophies.name }).from(trophies)
    .where(and(eq(trophies.metric, 'quest'), eq(trophies.enabled, true), eq(trophies.deleted, false)));
  return new Map(rows.map(row => [row.id, withTrophyLabel(row)]));
}
type AvailableTrophies = Awaited<ReturnType<typeof availableTrophies>>;

// ============================================================================
// Evaluation, claims and card state
// ============================================================================

function questReward(
  quest: { rewardPoints: number; rewardTokens: number; rewardTrophyId: string | null },
  mode: 'full' | 'trophies_only',
  available: AvailableTrophies
) {
  return effectiveReward({
    rewardPoints: quest.rewardPoints,
    rewardTokens: quest.rewardTokens,
    trophyId: quest.rewardTrophyId,
    trophyAvailable: quest.rewardTrophyId ? available.has(quest.rewardTrophyId) : false,
  }, mode);
}

function questPeriodProgress(
  quest: Pick<Quest, 'cadence' | 'metric'>,
  rows: readonly ActivityRow[],
  bounty: { daily: number; weekly: number },
  nowMs: number
) {
  const bounds = periodBounds(quest.cadence, nowMs);
  const activity = sumActivity(rows, bounds.startKey, bounds.endKey);
  const points = quest.cadence === 'daily' ? bounty.daily : bounty.weekly;
  return {
    bounds,
    activity,
    progress: questProgressValue(quest.metric, activity, points),
  };
}

async function claimCompletedQuest(
  tx: Tx,
  userId: string,
  quest: Quest,
  rows: readonly ActivityRow[],
  bounty: { daily: number; weekly: number },
  mode: 'full' | 'trophies_only',
  available: AvailableTrophies,
  nowMs: number
): Promise<boolean> {
  const reward = questReward(quest, mode, available);
  if (!reward.hasReward) return false;
  const { bounds, progress } = questPeriodProgress(quest, rows, bounty, nowMs);
  if (!questComplete(progress, quest.target)) return false;
  const [inserted] = await tx.insert(questClaims).values({
    userId,
    questId: quest.id,
    periodStart: bounds.startKey,
  }).onConflictDoNothing().returning({ questId: questClaims.questId });
  if (!inserted) return false;
  if (reward.points > 0) {
    await changeBonusPoints(tx, {
      userId,
      amount: reward.points,
      type: 'quest_reward',
      description: quest.name,
      refId: `${quest.id}:${bounds.startKey}`,
    });
  }
  if (reward.tokens > 0) {
    await changeFreeleechTokens(tx, {
      userId,
      amount: reward.tokens,
      type: 'quest_reward',
      description: quest.name,
      refId: `${quest.id}:${bounds.startKey}`,
    });
  }
  if (reward.trophyId) {
    await tx.insert(memberTrophies).values({ userId, trophyId: reward.trophyId }).onConflictDoNothing();
  }
  return true;
}

export interface QuestState {
  /** Whose board this is */
  memberId: string;
  mode: 'full' | 'trophies_only';
  bonusEnabled: boolean;
  autoClaim: boolean;
  thresholdSeconds: number;
  streak: {
    current: number;
    longest: number;
    best: number;
    today: string;
    todayQualified: boolean;
    qualifiedCount: number;
  };
  days: { day: string; seedSeconds: number; qualified: boolean }[];
  week: { day: string; seedSeconds: number; qualified: boolean; isToday: boolean }[];
  ladder: {
    days: number;
    rewardPoints: number;
    trophyId: string | null;
    effectivePoints: number;
    effectiveTokens: number;
    effectiveTrophyId: string | null;
    hasReward: boolean;
    reached: boolean;
    granted: boolean;
  }[];
  next: { days: number; effectivePoints: number; effectiveTokens: number; effectiveTrophyId: string | null; hasReward: boolean } | null;
  grants: number[];
  trophies: { id: string; name: string; nameKey?: string }[];
  quests: {
    id: string;
    name: string;
    description: string;
    cadence: QuestCadence;
    metric: QuestMetric;
    target: number;
    sortOrder: number;
    unit: 'seconds' | 'count' | 'points';
    progress: number;
    complete: boolean;
    claimed: boolean;
    claimable: boolean;
    periodStart: string;
    rewardPoints: number;
    rewardTrophyId: string | null;
    effectiveRewards: { points: number; tokens: number; trophyId: string | null; hasReward: boolean };
  }[];
}

export async function evaluateMemberQuests(
  tx: Tx,
  userId: string,
  nowMs = Date.now(),
  claim?: { questId: string; periodStart?: string }
): Promise<QuestState & { claimed?: boolean; autoClaimed: string[]; rewarded: boolean }> {
  // Quests live on the trophies page: both are off together
  await requireTrophies(tx);
  const settings = await getQuestSettings(tx);
  const bonusEnabled = await getSettingFresh(SETTINGS_KEYS.BONUS_ENABLED, tx) !== 'false';
  const mode = effectiveRewardsMode(settings.mode, bonusEnabled);
  if (!mode) throw createError({ statusCode: 404 });

  if (!await lockMember(tx, userId)) throw createError({ statusCode: 403 });
  const available = await availableTrophies(tx);
  const rows = await loadActivityRows(tx, userId);
  const streaks = computeStreaks(rows, settings.thresholdSeconds, nowMs);

  // Grant reached, configured milestones once. A failed credit rolls back the
  // grant row with it, and concurrent requests cannot double-pay.
  const grantedRows = await tx.select({ days: streakMilestoneGrants.days }).from(streakMilestoneGrants)
    .where(eq(streakMilestoneGrants.userId, userId));
  let rewarded = false;
  const granted = new Set<number>(grantedRows.map(row => row.days));
  const due = pendingMilestoneGrants(settings.ladder, streaks.longest, granted, mode, id => available.has(id));
  for (const grant of due) {
    const [row] = await tx.insert(streakMilestoneGrants).values({ userId, days: grant.days })
      .onConflictDoNothing().returning({ days: streakMilestoneGrants.days });
    if (!row) continue;
    granted.add(grant.days);
    rewarded = true;
    if (grant.rewardPoints > 0) {
      await changeBonusPoints(tx, {
        userId,
        amount: grant.rewardPoints,
        type: 'streak_milestone',
        description: `Streak milestone: ${grant.days} days`,
        refId: `streak:${grant.days}`,
      });
    }
    if (grant.rewardTokens > 0) {
      await changeFreeleechTokens(tx, {
        userId,
        amount: grant.rewardTokens,
        type: 'streak_milestone',
        description: `Streak milestone: ${grant.days} days`,
        refId: `streak:${grant.days}`,
      });
    }
    if (grant.trophyId) {
      await tx.insert(memberTrophies).values({ userId, trophyId: grant.trophyId }).onConflictDoNothing();
    }
  }

  const questRows = await tx.select().from(quests).where(eq(quests.enabled, true))
    .orderBy(asc(quests.sortOrder), asc(quests.createdAt), asc(quests.id));
  const bounty = await loadBountyPoints(tx, userId, nowMs);

  const autoClaimed: string[] = [];
  if (settings.autoClaim) {
    for (const quest of questRows) {
      if (await claimCompletedQuest(tx, userId, quest, rows, bounty, mode, available, nowMs)) {
        autoClaimed.push(quest.id);
      }
    }
  }

  let manualClaimed: boolean | undefined;
  if (claim) {
    const quest = questRows.find(row => row.id === claim.questId);
    if (!quest) throw createError({ statusCode: 404 });
    const reward = questReward(quest, mode, available);
    if (!reward.hasReward) throw createError({ statusCode: 404 });
    const { bounds, progress } = questPeriodProgress(quest, rows, bounty, nowMs);
    // The day or week the member was looking at is over
    if (claim.periodStart && claim.periodStart !== bounds.startKey) throw createError({ statusCode: 409 });
    if (!questComplete(progress, quest.target)) throw createError({ statusCode: 403 });
    manualClaimed = await claimCompletedQuest(tx, userId, quest, rows, bounty, mode, available, nowMs);
    if (autoClaimed.includes(quest.id)) manualClaimed = true;
  }

  const daily = periodBounds('daily', nowMs);
  const weekly = periodBounds('weekly', nowMs);
  const claimedRows = await tx.select({
    questId: questClaims.questId,
    periodStart: questClaims.periodStart,
  }).from(questClaims).where(and(
    eq(questClaims.userId, userId),
    inArray(questClaims.periodStart, [...new Set([daily.startKey, weekly.startKey])])
  ));
  const claimedKeys = new Set(claimedRows.map(row => `${row.questId}:${row.periodStart}`));

  const byDay = new Map(rows.map(row => [row.day, row]));
  const dayState = (day: string) => {
    const seedSeconds = byDay.get(day)?.seedSeconds ?? 0;
    return { day, seedSeconds, qualified: isQualifiedSeedDay(seedSeconds, settings.thresholdSeconds) };
  };
  const today = dayKeyFromNumber(Math.floor(nowMs / 86_400_000));
  const week = currentWeekKeys(nowMs).map(day => ({ ...dayState(day), isToday: day === today }));

  const ladder = settings.ladder.map(step => {
    const reward = effectiveReward({
      rewardPoints: step.rewardPoints,
      rewardTokens: step.rewardTokens,
      trophyId: step.trophyId,
      trophyAvailable: step.trophyId ? available.has(step.trophyId) : false,
    }, mode);
    return {
      days: step.days,
      rewardPoints: step.rewardPoints,
      trophyId: step.trophyId,
      effectivePoints: reward.points,
      effectiveTokens: reward.tokens,
      effectiveTrophyId: reward.trophyId,
      hasReward: reward.hasReward,
      reached: streaks.longest >= step.days,
      granted: granted.has(step.days),
    };
  });
  const nextStep = nextMilestone(settings.ladder, streaks.longest);
  const next = nextStep ? (() => {
    const step = ladder.find(item => item.days === nextStep.days)!;
    return {
      days: step.days,
      effectivePoints: step.effectivePoints,
      effectiveTokens: step.effectiveTokens,
      effectiveTrophyId: step.effectiveTrophyId,
      hasReward: step.hasReward,
    };
  })() : null;

  const visibleQuests: QuestState['quests'] = [];
  for (const quest of questRows) {
    const reward = questReward(quest, mode, available);
    if (!reward.hasReward) continue;
    const { bounds, progress } = questPeriodProgress(quest, rows, bounty, nowMs);
    const complete = questComplete(progress, quest.target);
    const claimed = claimedKeys.has(`${quest.id}:${bounds.startKey}`);
    visibleQuests.push({
      id: quest.id,
      name: quest.name,
      description: quest.description,
      cadence: quest.cadence,
      metric: quest.metric,
      target: quest.target,
      sortOrder: quest.sortOrder,
      unit: questUnit(quest.metric),
      progress,
      complete,
      claimed,
      claimable: complete && !claimed,
      periodStart: bounds.startKey,
      rewardPoints: reward.points,
      rewardTrophyId: reward.trophyId,
      effectiveRewards: {
        points: reward.points,
        tokens: reward.tokens,
        trophyId: reward.trophyId,
        hasReward: reward.hasReward,
      },
    });
  }

  return {
    memberId: userId,
    mode,
    bonusEnabled,
    autoClaim: settings.autoClaim,
    thresholdSeconds: settings.thresholdSeconds,
    streak: {
      current: streaks.current,
      longest: streaks.longest,
      best: streaks.best,
      today: streaks.today,
      todayQualified: streaks.todayQualified,
      qualifiedCount: streaks.qualifiedCount,
    },
    days: recentDayKeys(nowMs, 56).map(dayState),
    week,
    ladder,
    next,
    grants: [...granted].sort((a, b) => a - b),
    trophies: [...available.values()],
    quests: visibleQuests,
    ...(claim ? { claimed: manualClaimed ?? false } : {}),
    autoClaimed,
    // Something was given on the way: balance and trophies changed
    rewarded: rewarded || autoClaimed.length > 0,
  };
}
