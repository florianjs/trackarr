import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LAUNCH_DESIGNS, PLUGIN_IDS, pluginConfig } from '../shared/utils/sitePlugins';
import { pageSchema } from '../shared/utils/sitePages';
import { createMemoryApi, EXAMPLES } from '../tools/gallery/app/utils/examples';

const t = (key: string) => key;
const answers = async (plugin: string, state: string, path: string) => createMemoryApi(plugin, state, t)('GET', path) as Promise<Record<string, any>>;

describe('plugin gallery', () => {
  it('has examples for every plugin members can see', () => {
    // Settings only: nothing of theirs is drawn for members
    const hidden = ['telegram', 'artwork'];
    expect(Object.keys(EXAMPLES).sort()).toEqual([...PLUGIN_IDS.filter((id) => !hidden.includes(id)), 'page'].sort());
    expect(Object.keys(EXAMPLES.launch!)).toEqual(expect.arrayContaining([...LAUNCH_DESIGNS]));
  });
  it('uses settings an admin could save', async () => {
    for (const plugin of ['polls', 'countdown', 'guides']) {
      for (const state of Object.keys(EXAMPLES[plugin]!).filter((name) => name !== 'loading')) {
        const config = (await answers(plugin, state, '/api/plugins'))[plugin]?.config;
        if (config) expect(pluginConfig.safeParse(config).error, `${plugin} ${state}`).toBeUndefined();
      }
    }
    for (const state of Object.keys(EXAMPLES.launch!)) {
      expect(pluginConfig.safeParse((await answers('launch', state, '/api/auth/status')).launch).error, state).toBeUndefined();
    }
    expect(pageSchema.safeParse(EXAMPLES.page!.mixed!.page!(Date.now()).page).error).toBeUndefined();
  });
  it('keeps a vote in its own copy', async () => {
    const api = createMemoryApi('polls', 'open', t);
    await api('POST', '/api/plugins/vote', { choice: 2, revision: 1 });
    expect(await api('GET', '/api/plugins')).toMatchObject({ polls: { results: { mine: 2 } } });
    expect((await answers('polls', 'open', '/api/plugins')).polls.results.mine).toBeNull();
  });
  it('refuses a request it does not know', async () => {
    await expect(createMemoryApi('polls', 'open', t)('POST', '/api/torrents')).rejects.toMatchObject({ statusCode: 404 });
  });
  it('is not part of the site', () => {
    const files = readdirSync('app', { recursive: true, encoding: 'utf8' }).filter((name) => /\.(vue|ts)$/.test(name));
    for (const file of files) expect(readFileSync('app/' + file, 'utf8'), file).not.toContain('tools/gallery');
    expect(readFileSync('nuxt.config.ts', 'utf8')).not.toContain('tools/gallery');
  });
});
