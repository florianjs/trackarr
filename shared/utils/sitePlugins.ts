import { z } from 'zod';

// Stable identifiers for settings, migrations and corresponding homepage blocks.
// Only these plugins own a site_plugins row. Existing tools keep their settings.
export const STORED_PLUGIN_IDS = ['polls', 'countdown', 'launch'] as const;
export type StoredPluginId = typeof STORED_PLUGIN_IDS[number];
export const INTEGRATED_PLUGIN_IDS = ['shoutbox', 'quests'] as const;
export type IntegratedPluginId = typeof INTEGRATED_PLUGIN_IDS[number];
export const PLUGIN_IDS = [...INTEGRATED_PLUGIN_IDS, ...STORED_PLUGIN_IDS] as const;
export type PluginId = typeof PLUGIN_IDS[number];
export const SITE_PLUGINS = {
  shoutbox: { icon: 'chats-circle-duotone', version: 1, title: 'shoutbox.title', hint: 'shoutbox.admin.enabledHint', path: '/admin/shoutbox' },
  quests: { icon: 'flag-checkered', version: 1, title: 'quests.title', hint: 'quests.nav.description', path: '/admin/quests' },
  polls: { icon: 'chart-bar-horizontal', version: 1, title: 'plugins.polls', hint: 'plugins.pollsHint' },
  launch: { icon: 'rocket-launch', version: 1, title: 'plugins.launch', hint: 'plugins.launchHint' },
  countdown: { icon: 'timer', version: 1, title: 'plugins.countdown', hint: 'plugins.countdownHint' },
} as const satisfies Record<PluginId, { icon: string; version: number; title: string; hint: string; path?: string }>;

export function isPlugin(id: string): id is PluginId {
  return Object.hasOwn(SITE_PLUGINS, id);
}

export function isStoredPlugin(id: string): id is StoredPluginId {
  return isPlugin(id) && !('path' in SITE_PLUGINS[id]);
}

const label = z.string().trim().min(1).max(160);
const poll = z.object({
  id: z.literal('polls'),
  question: label,
  choices: z.array(z.string().trim().min(1).max(80)).min(2).max(8)
    .refine(items => new Set(items.map(item => item.normalize().toLowerCase())).size === items.length),
}).strict();
const countdown = z.object({
  id: z.literal('countdown'),
  title: label,
  endsAt: z.iso.datetime(),
}).strict();
export const LAUNCH_DESIGNS = ['beacon', 'atlas', 'eclipse'] as const;
const launch = z.object({
  id: z.literal('launch'),
  title: label,
  endsAt: z.iso.datetime(),
  design: z.enum(LAUNCH_DESIGNS),
  reservations: z.boolean(),
}).strict();
export type Launch = z.infer<typeof launch>;

export function activeLaunch(state: PluginState | undefined, now: number): Launch | null {
  return state?.enabled && state.config.id === 'launch' && Date.parse(state.config.endsAt) > now
    ? state.config : null;
}

export const pluginConfig = z.discriminatedUnion('id', [poll, countdown, launch]);
export type PluginConfig = z.infer<typeof pluginConfig>;
const revision = z.number().int().min(0);
export const pluginChange = z.discriminatedUnion('action', [
  z.object({ action: z.literal('toggle'), id: z.enum(STORED_PLUGIN_IDS), revision, enabled: z.boolean() }).strict(),
  z.object({ action: z.literal('configure'), config: pluginConfig, revision, replacePoll: z.boolean().optional() }).strict(),
]);
export type PluginChange = z.infer<typeof pluginChange>;
export const pollVote = z.object({ revision, choice: z.number().int().min(0).max(7) }).strict();
export interface PluginState {
  enabled: boolean;
  revision: number;
  config: PluginConfig;
}
export interface IntegratedPluginState {
  config: { id: IntegratedPluginId };
  enabled: boolean;
  available: boolean;
  mode?: import('./quests').StreaksMode;
  rewards?: 'full' | 'trophies_only' | null;
}

export interface PollResults {
  counts: number[];
  mine: number | null;
}
export interface PluginBlock {
  config: PluginConfig;
  revision: number;
  results?: PollResults;
}
export type PluginBlocks = Partial<Record<StoredPluginId, PluginBlock>>;

export function nextPluginState(current: PluginState | undefined, change: PluginChange): PluginState | null {
  if ((current?.revision ?? 0) !== change.revision) return null;
  if (change.action === 'toggle') {
    if (!current || current.config.id !== change.id) return null;
    return { ...current, enabled: change.enabled, revision: current.revision + 1 };
  }
  if (current && (current.config.id !== change.config.id || (change.config.id === 'polls' && !change.replacePoll))) return null;
  return { config: change.config, enabled: current?.enabled ?? false, revision: change.revision + 1 };
}

export function acceptsVote(state: PluginState | undefined, vote: z.infer<typeof pollVote>) {
  return !!state?.enabled && state.revision === vote.revision && state.config.id === 'polls'
    && Number.isInteger(vote.choice) && vote.choice >= 0 && vote.choice < state.config.choices.length;
}
