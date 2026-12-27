import { describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE, homeSchema, homeSections } from '../shared/utils/appearance';
import {
  activeLaunch, acceptsVote, nextPluginState, pluginChange, pluginConfig, pollVote, type PluginConfig,
  pluginPreviewQuery, previewPluginBlocks, validatePluginRegistry, SITE_PLUGINS, type PluginManifest,
} from '../shared/utils/sitePlugins';

const poll: PluginConfig = { id: 'polls', question: 'Film?', choices: ['Moon', 'Sun'] };
const current = { config: poll, enabled: true, revision: 3 };
const launch: PluginConfig = { id: 'launch', title: 'Opening', endsAt: '2027-01-02T03:04:00Z', design: 'atlas', reservations: true };

describe('native plugins', () => {
  it('only accepts known features with validated settings', () => {
    expect(pluginChange.safeParse({ action: 'toggle', id: 'other', revision: 1, enabled: true }).success).toBe(false);
    expect(pluginConfig.safeParse({ ...poll, choices: ['Moon', ' moon '] }).success).toBe(false);
    expect(pluginConfig.safeParse({ ...poll, choices: ['Sun', ' '] }).success).toBe(false);
    expect(pluginConfig.safeParse({ ...poll, script: 'x' }).success).toBe(false);
    expect(pluginConfig.safeParse({ ...launch, design: 'unknown' }).success).toBe(false);
    expect(pluginConfig.safeParse({ ...launch, endsAt: '2027-01-02' }).success).toBe(false);
  });

  it('starts disabled and preserves the published position', () => {
    const state = nextPluginState(undefined, { action: 'configure', revision: 0, config: poll });
    expect(state).toEqual({ config: poll, enabled: false, revision: 1 });
    const blocks = homeSections(DEFAULT_APPEARANCE.home);
    expect(blocks.filter(row => row.visible).map(row => row.id)).not.toContain('polls');
    const sections = [{ id: 'polls', visible: true, half: true }, { id: 'countdown', visible: true }];
    expect(homeSchema.parse({ ...DEFAULT_APPEARANCE.home, sections }).sections).toEqual(sections);
  });

  it('rejects stale changes and requires explicit poll replacement', () => {
    expect(nextPluginState(current, { action: 'toggle', id: 'polls', revision: 2, enabled: false })).toBeNull();
    expect(nextPluginState(current, { action: 'configure', revision: 3, config: poll })).toBeNull();
    expect(nextPluginState(current, { action: 'configure', revision: 3, config: poll, replacePoll: true })?.revision).toBe(4);
  });

  it('refuses disabled, stale and out-of-range ballots', () => {
    const vote = { revision: 3, choice: 1 };
    expect(acceptsVote(current, vote)).toBe(true);
    expect(acceptsVote(current, { ...vote, choice: 2 })).toBe(false);
    expect(pollVote.safeParse({ ...vote, choice: -1 }).success).toBe(false);
    const off = nextPluginState(current, { action: 'toggle', id: 'polls', enabled: false, revision: 3 })!;
    expect(acceptsVote(off, { ...vote, revision: 4 })).toBe(false);
    const on = nextPluginState(off, { action: 'toggle', id: 'polls', enabled: true, revision: 4 })!;
    expect(on.config).toEqual(poll);
    expect(acceptsVote(on, vote)).toBe(false);
  });

  it('ends the public launch exactly at the deadline in both registration modes', () => {
    const at = Date.parse(launch.endsAt);
    for (const reservations of [false, true]) {
      const state = { config: { ...launch, reservations }, enabled: true, revision: 1 };
      expect(activeLaunch(state, at - 1)).toEqual(state.config);
      expect(activeLaunch(state, at)).toBeNull();
      expect(activeLaunch({ ...state, enabled: false }, at - 1)).toBeNull();
    }
  });
});

describe('built-in plugin registry', () => {
  it('links integrated services to their own configuration tabs', () => {
    expect(SITE_PLUGINS.telegram.path).toBe('/admin/integrations?section=telegram');
    expect(SITE_PLUGINS.artwork.path).toBe('/admin/integrations?section=metadata');
  });

  it('checks the complete graph, unknown IDs, cycles and duplicate providers', () => {
    expect(() => validatePluginRegistry(SITE_PLUGINS)).not.toThrow();
    const registry: Record<string, PluginManifest> = { ...SITE_PLUGINS };
    registry.polls = { ...SITE_PLUGINS.polls, requires: ['countdown'] };
    registry.countdown = { ...SITE_PLUGINS.countdown, requires: ['polls'] };
    expect(() => validatePluginRegistry(registry)).toThrow(/Circular/);
    delete registry.countdown;
    expect(() => validatePluginRegistry(registry)).toThrow(/Unknown plugin/);
    expect(() => validatePluginRegistry({ ...SITE_PLUGINS, custom: SITE_PLUGINS.launch })).toThrow(/Unknown plugin/);
    expect(() => validatePluginRegistry({ ...SITE_PLUGINS, launch: { ...SITE_PLUGINS.launch, blocks: ['polls'] } }))
      .toThrow(/Duplicate/);
  });

  it('limits previews to explicit audiences and blocks role or action overrides', () => {
    for (const payload of [{}, { audience: 'admin' }, { audience: 'member', role: 'admin' },
      { audience: 'visitor', action: 'vote' }, { audience: 'member', userId: 'other' }]) {
      expect(pluginPreviewQuery.safeParse(payload).success).toBe(false);
    }
    expect(pollVote.safeParse({ choice: 1, revision: 1, preview: true }).success).toBe(false);
  });

  it('keeps votes private and removes expired and disabled content from previews', () => {
    const opening = { config: launch, enabled: true, revision: 1 };
    const states = [{ ...current, results: { counts: [1, 0], mine: 0 } }, opening];
    const end = Date.parse(launch.endsAt);
    expect(previewPluginBlocks(states, 'member', end - 1)).toEqual({
      audience: 'member', readOnly: true, blocks: { polls: { config: poll, revision: 3 } },
    });
    expect(previewPluginBlocks(states, 'visitor', end - 1).blocks).toEqual({ launch: { config: launch, revision: 1 } });
    expect(previewPluginBlocks(states, 'visitor', end).blocks).toEqual({});
    expect(previewPluginBlocks([{ ...current, enabled: false }], 'member', end).blocks).toEqual({});
  });
});
