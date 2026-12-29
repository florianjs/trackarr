import type { QuestState } from '../../server/utils/quests';
import { currentWeekKeys, recentDayKeys, utcDayKey, periodStartKey } from '../../shared/utils/quests';

// Opening the editor must never grant the administrator real points or trophies.
export function previewQuests(now: number, t: (key: string) => string): QuestState {
  const today = utcDayKey(now);
  const recent = recentDayKeys(now);
  const seed = (day: string) => {
    const qualified = day >= recent[recent.length - 7]! && day <= today;
    return { day, qualified, seedSeconds: qualified ? 28800 : 0 };
  };
  function sample(cadence: 'daily' | 'weekly', name: string, target: number, points: number) {
    const daily = cadence === 'daily';
    return {
      id: cadence, name, description: '', cadence, metric: daily ? 'approved_uploads' : 'reseed_answers',
      target, sortOrder: 0, unit: 'count', progress: 1, complete: daily, claimed: false, claimable: daily,
      periodStart: periodStartKey(cadence, now), rewardPoints: points, rewardTrophyId: null,
      effectiveRewards: { points, tokens: 0, trophyId: null, hasReward: true },
    } as const;
  }
  return {
    memberId: '', mode: 'full', bonusEnabled: true, autoClaim: false, thresholdSeconds: 28800,
    streak: { current: 7, longest: 7, best: 7, today, todayQualified: true, qualifiedCount: 7 },
    days: recent.map(seed), week: currentWeekKeys(now).map(day => ({ ...seed(day), isToday: day === today })),
    next: { days: 14, effectivePoints: 75, effectiveTokens: 0, effectiveTrophyId: null, hasReward: true },
    ladder: [], grants: [], trophies: [],
    quests: [
      sample('daily', t('quests.metricApprovedUploads'), 1, 25),
      sample('weekly', t('quests.metricReseedAnswers'), 3, 50),
    ],
  };
}
