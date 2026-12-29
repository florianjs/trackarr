import { MAX_ENABLED_QUESTS_PER_CADENCE, type QuestCadence, type QuestMetric, type StreaksMode, type StreakMilestone } from '../../shared/utils/quests';

export interface QuestDraft {
  name: string;
  description: string;
  cadence: QuestCadence;
  metric: QuestMetric;
  target: number;
  rewardPoints: number;
  rewardTokens: number;
  rewardTrophyId: string | null;
  enabled: boolean;
  sortOrder: number;
}
export interface AdminQuest extends QuestDraft { id: string }
export interface QuestRules {
  mode: StreaksMode;
  autoClaim: boolean;
  thresholdSeconds: number;
  ladder: StreakMilestone[];
}
export interface QuestPrize { id: string; label: string; enabled: boolean; art: string }

export const questTemplates = {
  seed_seconds: { icon: 'timer', scene: 'leviathan', target: 3600, bonus: 10 },
  approved_uploads: { icon: 'upload-simple', scene: 'cosmos', target: 1, bonus: 25 },
  reseed_answers: { icon: 'arrows-clockwise', scene: 'storm', target: 2, bonus: 20 },
  bounty_points: { icon: 'target', scene: 'citadel', target: 50, bonus: 15 },
} as const;

// Only send fields accepted by the strict create/update endpoints.
export function questDraft(metric: QuestMetric, source?: QuestDraft): QuestDraft {
  const template = questTemplates[metric];
  return {
    metric, name: source?.name ?? '', description: source?.description ?? '',
    cadence: source?.cadence ?? 'daily', target: source?.target ?? template.target,
    rewardPoints: source?.rewardPoints ?? template.bonus, rewardTokens: source?.rewardTokens ?? 0, rewardTrophyId: source?.rewardTrophyId ?? null,
    enabled: source?.enabled ?? true, sortOrder: source?.sortOrder ?? 0,
  };
}

export function quotaFull(rows: AdminQuest[], cadence: QuestCadence, editing?: string) {
  return rows.filter(row => row.cadence === cadence && row.enabled && row.id !== editing).length >= MAX_ENABLED_QUESTS_PER_CADENCE;
}

export function seedLimit(cadence: QuestCadence) {
  return (cadence === 'daily' ? 24 : 168) * 3600;
}

export function takenTrophies(rows: AdminQuest[], steps: StreakMilestone[], editing?: string) {
  return new Set([...rows.filter(row => row.id !== editing).map(row => row.rewardTrophyId), ...steps.map(step => step.trophyId)]);
}
