import { describe, expect, it } from 'vitest';
import { sponsorCard, sponsorHost, sponsorSchema, sponsorVisible, type Sponsor } from '../shared/utils/sponsor';
import { nextPluginState, previewPluginBlocks, pluginChange } from '../shared/utils/sitePlugins';
import { pageSchema } from '../shared/utils/sitePages';

const config: Sponsor = {
  id: 'sponsor', title: 'Refuge', alt: 'Mountains', destination: 'https://refuge.example/about',
  media: 'sponsor/' + 'a'.repeat(32) + '.webp', startsAt: '2027-01-01T01:00:00Z', endsAt: '2027-01-02T01:00:00Z',
  exempt: ['staff'], exemptRoles: ['supporters'],
};
const start = Date.parse(config.startsAt);
const end = Date.parse(config.endsAt);

describe('page sponsors', () => {
  it.each(['//other', 'javascript:void(0)', 'https:///other', 'http://other', 'https://a@b', 'https://a\\b', 'https://two words'])('rejects %s', destination => {
    expect(sponsorHost(destination)).toBe('');
    expect(sponsorSchema.safeParse({ ...config, destination }).success).toBe(false);
  });

  it('requires an accessible local creative with a valid window', () => {
    expect(pluginChange.safeParse({ action: 'configure', revision: 0, config }).success).toBe(true);
    for (const patch of [{ alt: '  ' }, { title: '' }, { media: 'https://refuge.example/pixel' },
      { media: 'sponsor/../a.webp' }, { endsAt: config.startsAt }, { tracking: true }]) {
      expect(sponsorSchema.safeParse({ ...config, ...patch }).success).toBe(false);
    }
    expect(sponsorVisible({ ...config, media: undefined }, { role: 'member' }, start)).toBe(false);
  });

  it('respects dates and exact exemptions', () => {
    for (const now of [start - 1, end, end + 1]) expect(sponsorVisible(config, { role: 'member' }, now)).toBe(false);
    expect(sponsorVisible(config, { role: 'member' }, start)).toBe(true);
    expect(sponsorVisible(config, { role: 'admin' }, end - 1)).toBe(true);
    expect(sponsorVisible(config, { role: 'staff' }, start)).toBe(false);
    expect(sponsorVisible(config, { role: 'member', roleId: 'supporters' }, start)).toBe(false);
  });

  it('preserves the creative across toggles and omits it from the generic plugin endpoint', () => {
    let row = nextPluginState(undefined, { action: 'configure', revision: 0, config })!;
    expect(row.enabled).toBe(false);
    for (const enabled of [true, false, true]) {
      row = nextPluginState(row, { action: 'toggle', id: 'sponsor', enabled, revision: row.revision })!;
      expect(row.config).toEqual(config);
      expect(previewPluginBlocks([row], 'member', start).blocks).toEqual({});
    }
  });

  it('exposes no navigation in preview and no audience data or redirect in the live card', () => {
    const image = '/api/pages/demo/sponsor?v=1';
    const card = { image, title: config.title, alt: config.alt, host: 'refuge.example', endsAt: config.endsAt };
    expect(sponsorCard(config, image, true)).toEqual(card);
    expect(sponsorCard(config, image, false)).toEqual({ ...card, destination: config.destination });
  });

  it('allows only one sponsor block per custom page', () => {
    const block = { type: 'sponsor', id: crypto.randomUUID(), titles: {}, half: false, screens: 'all' };
    const page = { slug: 'films', titles: { fr: 'Films' }, labels: {}, fallback: 'fr', audience: 'member', menu: false };
    expect(pageSchema.safeParse({ ...page, blocks: [block] }).success).toBe(true);
    expect(pageSchema.safeParse({ ...page, blocks: [block, { ...block, id: crypto.randomUUID() }] }).success).toBe(false);
  });
});
