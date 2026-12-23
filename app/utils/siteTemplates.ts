import { DEFAULT_APPEARANCE, homeSections, type Appearance, type HomeBlock, type HomeSettings } from '../../shared/utils/appearance';
import { barEntries, DEFAULT_LAYOUT, type SiteLayout } from '../../shared/utils/siteLayout';

/** One-click looks of the visual editor, made only of settings an admin can change by hand */
export interface SiteTemplate {
  look: Pick<Appearance, 'preset' | 'fonts' | 'radius'>;
  header: HomeSettings['header'];
  /** The blocks to show, in order. None: as shipped */
  blocks?: (HomeBlock | [HomeBlock, 'half' | 'panorama'])[];
  nav?: Partial<Pick<SiteLayout['nav'], 'position' | 'collapsed' | 'showVersion'>>;
  /** Only the search is left in the top bar */
  bareBar?: boolean;
}

const { preset, fonts, radius } = DEFAULT_APPEARANCE;
const shipped = { preset, fonts, radius };

export const SITE_TEMPLATES = {
  shipped: { look: shipped, header: 'auto' },
  community: {
    look: shipped, header: 'auto',
    blocks: ['hero', ['shoutbox', 'half'], ['forum', 'half'], 'account', 'shelf', 'latest'],
  },
  streaming: {
    look: { preset: 'midnight', fonts: { sans: 'inter', heading: 'inter', mono: 'plex' }, radius: 'round' }, header: 'floating',
    blocks: ['hero', 'shelf', 'mosaic', 'discovery', ['comments', 'panorama'], 'uhd'],
    nav: { position: 'top' },
  },
  portal: {
    look: shipped, header: 'solid',
    blocks: ['account', 'categories', 'latest', ['popular', 'half'], ['rescue', 'half'], ['bounties', 'half'], ['forum', 'half']],
    nav: { position: 'top' },
  },
  compact: {
    look: { preset: 'mono', fonts: { sans: 'system', heading: 'system', mono: 'jetbrains' }, radius: 'none' }, header: 'solid',
    blocks: ['account', 'latest', ['popular', 'half'], ['rescue', 'half'], ['shoutbox', 'half'], ['forum', 'half']],
    nav: { collapsed: true },
  },
  magazine: {
    look: { preset: 'sunset', fonts: { sans: 'plex', heading: 'serif', mono: 'plex' }, radius: 'small' }, header: 'auto',
    blocks: ['hero', 'discovery', ['comments', 'panorama'], ['forum', 'half'], ['bounties', 'half'], 'shelf'],
    nav: { position: 'end' },
  },
  help: {
    look: { preset: 'forest', fonts: { sans: 'nunito', heading: 'nunito', mono: 'plex' }, radius: 'large' }, header: 'solid',
    blocks: ['account', ['rescue', 'half'], ['bounties', 'half'], ['shoutbox', 'half'], ['forum', 'half'], 'shelf'],
  },
  minimal: {
    look: { preset: 'mono', fonts: { sans: 'grotesk', heading: 'grotesk', mono: 'plex' }, radius: 'large' }, header: 'auto',
    blocks: ['hero', 'shelf'],
    nav: { collapsed: true, showVersion: false },
    bareBar: true,
  },
} satisfies Record<string, SiteTemplate>;
export type SiteTemplateId = keyof typeof SITE_TEMPLATES;
export const SITE_TEMPLATE_IDS = Object.keys(SITE_TEMPLATES) as SiteTemplateId[];

/**
 * The same site with another look. What the admin typed or picked stays: menu
 * entries and links, block options, featured torrents, images and texts.
 */
export function applyTemplate(appearance: Appearance, id: SiteTemplateId): Appearance {
  const template: SiteTemplate = SITE_TEMPLATES[id];
  const { groups } = appearance.layout.nav;
  const rows = homeSections(appearance.home);
  const wanted: NonNullable<HomeSettings['sections']> = template.blocks?.map((block) => typeof block === 'string'
    ? { id: block, visible: true }
    : { id: block[0], visible: true, [block[1]]: true }) ?? homeSections(DEFAULT_APPEARANCE.home);
  const shown = new Set(wanted.map((row) => row.id));
  const sections = [...wanted, ...rows.filter((row) => !shown.has(row.id)).map((row) => ({ ...row, visible: false }))]
    .map((row) => ({ ...row, options: rows.find((old) => old.id === row.id)?.options }));
  return JSON.parse(JSON.stringify({
    ...appearance,
    ...template.look,
    colors: { light: {}, dark: {} },
    home: { ...appearance.home, header: template.header, sections },
    layout: {
      ...appearance.layout,
      nav: { ...DEFAULT_LAYOUT.nav, ...template.nav, groups },
      bar: barEntries(appearance.layout).map((entry) => entry.id === 'stats' || entry.id === 'transfer'
        ? { ...entry, hidden: template.bareBar || undefined } : entry),
    },
  }));
}
