import { z } from 'zod';
import { sponsorSchema } from './sponsor';
import { guidesSchema } from './guides';
import { SCENES } from './scenes';
import { questRulesSchema } from './quests';

// Stable identifiers for settings, migrations and corresponding homepage blocks.
// Only these plugins own a site_plugins row. Existing tools keep their settings.
export const STORED_PLUGIN_IDS = ['polls', 'countdown', 'launch', 'guides', 'sponsor'] as const;
export type StoredPluginId = typeof STORED_PLUGIN_IDS[number];
export const INTEGRATED_PLUGIN_IDS = ['shoutbox', 'quests', 'watchlist', 'telegram', 'artwork'] as const;
export type IntegratedPluginId = typeof INTEGRATED_PLUGIN_IDS[number];
export const PLUGIN_IDS = [...INTEGRATED_PLUGIN_IDS, ...STORED_PLUGIN_IDS] as const;
export type PluginId = typeof PLUGIN_IDS[number];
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
export const LAUNCH_DESIGNS = [...SCENES, 'solid', 'gradient'] as const;
export const LAUNCH_COLORS = ['#162338', '#56476f'] as const;
const launchColor = z.string().regex(/^#[0-9a-f]{6}$/i);
export const LAUNCH_MEDIA = /^launch-[0-9a-f]{32}\.(webp|mp4|webm)$/;
export const LAUNCH_BYTES = 10 * 1024 * 1024;
const launch = z.object({
  id: z.literal('launch'),
  title: label,
  endsAt: z.iso.datetime(),
  design: z.enum(LAUNCH_DESIGNS),
  reservations: z.boolean(),
  media: z.string().regex(LAUNCH_MEDIA).optional(),
  color: launchColor.optional(),
  colorEnd: launchColor.optional(),
  glass: z.boolean().optional(),
  focus: z.number().int().min(0).max(100).optional(),
}).strict();
type Permission = 'visitor' | 'member' | 'moderator' | 'admin';
export interface PluginManifest {
  version: number;
  icon: string;
  title: string;
  hint: string;
  path?: string;
  storage: 'settings' | 'site_plugins';
  schema: z.ZodType;
  requires: readonly (PluginId | 'trophies')[];
  permissions: { configure: 'admin'; view: Permission; actions: Readonly<Record<string, Permission>> };
  blocks: readonly PluginId[];
  jobs: readonly string[];
}

export const SITE_PLUGINS = {
  shoutbox: {
    version: 1, icon: 'chats-circle-duotone', title: 'shoutbox.title', hint: 'shoutbox.admin.enabledHint',
    path: '/admin/shoutbox', storage: 'settings', schema: z.object({ enabled: z.boolean() }).strict(),
    requires: [], blocks: ['shoutbox'], jobs: ['shout-releases'],
    permissions: { configure: 'admin', view: 'member', actions: { post: 'member', moderate: 'moderator' } },
  },
  quests: {
    version: 1, icon: 'flag-checkered', title: 'quests.title', hint: 'quests.nav.description',
    path: '/admin/quests', storage: 'settings', schema: questRulesSchema,
    requires: ['trophies'], blocks: ['quests'], jobs: ['quest-activity'],
    permissions: { configure: 'admin', view: 'member', actions: { claim: 'member' } },
  },
  watchlist: {
    version: 1, icon: 'bookmark-simple-duotone', title: 'plugins.watchlist', hint: 'plugins.watchlistHint',
    path: '/watchlist', storage: 'settings', schema: z.object({ enabled: z.boolean() }).strict(),
    requires: [], blocks: [], jobs: [],
    permissions: { configure: 'admin', view: 'member', actions: { save: 'member', follow: 'member', feed: 'member' } },
  },
  telegram: {
    version: 1, icon: 'telegram-logo', title: 'telegram.title', hint: 'telegram.hint',
    path: '/admin/integrations?section=telegram', storage: 'settings',
    schema: z.object({ enabled: z.boolean(), expectedVersion: z.string().max(64) }).strict(),
    requires: [], blocks: [], jobs: ['telegram'],
    permissions: { configure: 'admin', view: 'admin', actions: { test: 'admin' } },
  },
  artwork: {
    version: 1, icon: 'images-duotone', title: 'plugins.artwork', hint: 'enrichment.intro',
    path: '/admin/integrations?section=metadata', storage: 'settings',
    schema: z.object({
      paused: z.boolean(), previous: z.boolean().optional(),
      formats: z.object({ posters: z.boolean(), banners: z.boolean() }).strict().optional(),
    }).strict(),
    requires: [], blocks: [], jobs: ['artwork-enrichment'],
    permissions: { configure: 'admin', view: 'admin', actions: { scan: 'admin' } },
  },
  polls: {
    version: 1, icon: 'chart-bar-horizontal', title: 'plugins.polls', hint: 'plugins.pollsHint',
    storage: 'site_plugins', schema: poll, requires: [], blocks: ['polls'], jobs: [],
    permissions: { configure: 'admin', view: 'member', actions: { vote: 'member' } },
  },
  countdown: {
    version: 1, icon: 'timer', title: 'plugins.countdown', hint: 'plugins.countdownHint',
    storage: 'site_plugins', schema: countdown, requires: [], blocks: ['countdown'], jobs: [],
    permissions: { configure: 'admin', view: 'member', actions: {} },
  },
  guides: {
    version: 1, icon: 'book-open-text-duotone', title: 'plugins.guides', hint: 'plugins.guidesHint',
    storage: 'site_plugins', schema: guidesSchema, requires: [], blocks: ['guides'], jobs: [],
    permissions: { configure: 'admin', view: 'member', actions: {} },
  },
  sponsor: {
    version: 1, icon: 'handshake-duotone', title: 'plugins.sponsor', hint: 'plugins.sponsorHint',
    storage: 'site_plugins', schema: sponsorSchema, requires: [], blocks: ['sponsor'], jobs: [],
    permissions: { configure: 'admin', view: 'member', actions: {} },
  },
  launch: {
    version: 1, icon: 'rocket-launch', title: 'plugins.launch', hint: 'plugins.launchHint',
    storage: 'site_plugins', schema: launch, requires: [], blocks: [], jobs: [],
    permissions: { configure: 'admin', view: 'visitor', actions: { reserve: 'visitor' } },
  },
} as const satisfies Record<PluginId, PluginManifest>;

// Resolve the graph once for shipped code. No network lookups or dynamic imports.
// Core capabilities have no plugin dependencies and cannot be disabled here.
export function validatePluginRegistry(registry: Record<string, PluginManifest>) {
  const resolved = new Set<string>();
  const visiting = new Set<string>();
  const providers = new Set<string>();
  function visit(id: string) {
    if (resolved.has(id)) return;
    if (visiting.has(id)) throw new Error('Circular plugin dependency: ' + id);
    const item = registry[id];
    if (!item || !Object.hasOwn(registry, id) || !PLUGIN_IDS.some(key => key === id)) {
      throw new Error('Unknown plugin: ' + id);
    }
    visiting.add(id);
    for (const required of item.requires) {
      if (required !== 'trophies') visit(required);
    }
    for (const block of item.blocks) {
      if (providers.has(block)) throw new Error('Duplicate plugin block: ' + block);
      providers.add(block);
    }
    visiting.delete(id);
    resolved.add(id);
  }
  for (const id of PLUGIN_IDS) visit(id);
  for (const id of Object.keys(registry)) visit(id);
}

export function isPlugin(id: string): id is PluginId {
  return Object.hasOwn(SITE_PLUGINS, id);
}

export function isStoredPlugin(id: string): id is StoredPluginId {
  return isPlugin(id) && SITE_PLUGINS[id].storage === 'site_plugins';
}

export const pluginPreviewQuery = z.object({ audience: z.enum(['visitor', 'member']) }).strict();
export type PreviewAudience = z.infer<typeof pluginPreviewQuery>['audience'];

export type Launch = z.infer<typeof launch>;

export function activeLaunch(state: PluginState | undefined, now: number): Launch | null {
  return state?.enabled && state.config.id === 'launch' && Date.parse(state.config.endsAt) > now
    ? state.config : null;
}

export const pluginConfig = z.discriminatedUnion('id', [SITE_PLUGINS.polls.schema, SITE_PLUGINS.countdown.schema, SITE_PLUGINS.launch.schema, SITE_PLUGINS.guides.schema, SITE_PLUGINS.sponsor.schema]);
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
  reason?: 'demo' | 'token' | 'channel' | 'key' | 'formats';
  version?: string;
  artwork?: { posters: boolean; banners: boolean };
  artworkPaused?: boolean;
  mode?: import('./quests').StreaksMode;
  rewards?: 'full' | 'trophies_only' | null;
}

/** What turning a plugin off changes for members */
export interface PluginImpact {
  home: boolean;
  pages: Pick<import('./sitePages').PageDraft, 'slug' | 'titles' | 'fallback'>[];
  /** Launch only: accounts reserved and not opened yet */
  pending?: number;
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
export type PluginBlocks = Partial<Record<StoredPluginId, PluginBlock>> & { failed?: StoredPluginId[] };
export interface PluginPreview {
  audience: PreviewAudience;
  readOnly: true;
  blocks: PluginBlocks;
}

// Project only the fields needed to draw a published block. Never read or
// serialize the viewer's ballot, personal progress or a live chat for previews.
export function previewPluginBlocks(states: PluginState[], audience: PreviewAudience, now: number): PluginPreview {
  const blocks: PluginBlocks = {};
  for (const { enabled, config, revision } of states) {
    // Sponsors only appear on an authorized custom page, never in the homepage projection.
    if (config.id === 'sponsor') continue;
    if (!enabled || SITE_PLUGINS[config.id].permissions.view !== audience) continue;
    if ('endsAt' in config && Date.parse(config.endsAt) <= now) continue;
    if (config.id === 'guides') {
      if (config.home) blocks.guides = { config: { id: 'guides', home: config.home }, revision };
      continue;
    }
    blocks[config.id] = { config, revision };
  }
  return { audience, readOnly: true, blocks };
}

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
