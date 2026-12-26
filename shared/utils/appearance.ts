import { z } from 'zod';
import { QUEST_IMAGE_RE } from './questBackgrounds';
import { DEFAULT_LAYOUT, siteLayoutSchema } from './siteLayout';
import { SHELVES, cleanOptions, type StoredOptions } from './homeOptions';

/**
 * Admin-defined look of the site: colour tokens, fonts, corner radius, login
 * page design, fixed images and text overrides. Stored as one JSON setting,
 * served by GET /api/appearance and applied by app/plugins/appearance.ts.
 */

// Same names as the CSS variables of app/assets/css/main.css
export const THEME_TOKENS = [
  'bg',
  'surface',
  'raised',
  'hover',
  'line',
  'line-strong',
  'ink',
  'ink-2',
  'ink-3',
  'seed',
  'leech',
  'free',
  'danger',
  'contrast',
  'contrast-inv',
] as const;
export type ThemeToken = (typeof THEME_TOKENS)[number];
export type Palette = Record<ThemeToken, string>;
export type PaletteOverride = Partial<Palette>;

// Built-in theme, copied from main.css (the CSS keeps it for the first paint)
export const DEFAULT_PALETTES: { light: Palette; dark: Palette } = {
  light: {
    bg: '#f3f4f6',
    surface: '#ffffff',
    raised: '#f7f8fa',
    hover: '#eceef1',
    line: '#dcdfe4',
    'line-strong': '#c3c8d0',
    ink: '#1a1c20',
    'ink-2': '#4f555e',
    'ink-3': '#6b717b',
    seed: '#1d8556',
    leech: '#a86b0c',
    free: '#5b47d6',
    danger: '#c23a33',
    contrast: '#1a1c20',
    'contrast-inv': '#ffffff',
  },
  dark: {
    bg: '#17181b',
    surface: '#1f2125',
    raised: '#282a2f',
    hover: '#2e3036',
    line: '#33363c',
    'line-strong': '#464a52',
    ink: '#eceae5',
    'ink-2': '#a7a6a1',
    'ink-3': '#84857f',
    seed: '#4cb782',
    leech: '#e2a23e',
    free: '#9b8af7',
    danger: '#e6625b',
    contrast: '#f5f4f0',
    'contrast-inv': '#17181b',
  },
};

/** Ready-made themes: overrides of the default palettes */
export const THEME_PRESETS: Record<string, { light: PaletteOverride; dark: PaletteOverride }> = {
  default: { light: {}, dark: {} },
  midnight: {
    light: {
      bg: '#eef1f7',
      raised: '#f5f7fb',
      hover: '#e4e9f2',
      line: '#d5dbe7',
      'line-strong': '#b8c1d3',
      ink: '#141a2a',
      'ink-2': '#475069',
      'ink-3': '#646d85',
      free: '#2f6fe0',
      contrast: '#141a2a',
    },
    dark: {
      bg: '#0f1420',
      surface: '#161c2b',
      raised: '#1d2436',
      hover: '#232b40',
      line: '#2a3349',
      'line-strong': '#3a4560',
      ink: '#e6e9f2',
      'ink-2': '#a3abc2',
      'ink-3': '#7d86a0',
      free: '#6ea8ff',
      contrast: '#eef2fb',
      'contrast-inv': '#0f1420',
    },
  },
  forest: {
    light: {
      bg: '#f1f3ef',
      raised: '#f6f8f4',
      hover: '#e6eae2',
      line: '#d6ddd0',
      'line-strong': '#bcc7b4',
      ink: '#1b211c',
      'ink-2': '#4c5a4f',
      'ink-3': '#66736a',
      free: '#0e7c7b',
      contrast: '#1b211c',
    },
    dark: {
      bg: '#151a17',
      surface: '#1c221e',
      raised: '#232a25',
      hover: '#29312b',
      line: '#313a33',
      'line-strong': '#435046',
      ink: '#e7ece6',
      'ink-2': '#a6b2a8',
      'ink-3': '#818d83',
      free: '#3cc4c0',
      contrast: '#eef3ed',
      'contrast-inv': '#151a17',
    },
  },
  sunset: {
    light: {
      bg: '#f7f3ef',
      surface: '#fffdfb',
      raised: '#faf6f2',
      hover: '#f0e9e2',
      line: '#e5dbd1',
      'line-strong': '#cfc1b3',
      ink: '#2a1f1a',
      'ink-2': '#5f4f45',
      'ink-3': '#7a685c',
      free: '#c43d52',
      contrast: '#2a1f1a',
      'contrast-inv': '#fffdfb',
    },
    dark: {
      bg: '#1c1714',
      surface: '#241e1a',
      raised: '#2c2520',
      hover: '#332b25',
      line: '#3b322b',
      'line-strong': '#51453c',
      ink: '#f2e9e1',
      'ink-2': '#bba99b',
      'ink-3': '#94857a',
      free: '#f07a8a',
      contrast: '#f7efe8',
      'contrast-inv': '#1c1714',
    },
  },
  mono: {
    light: { free: '#4a505a' },
    dark: { free: '#c9c9c4' },
  },
  contrast: {
    light: {
      bg: '#ffffff',
      raised: '#f2f2f2',
      hover: '#e6e6e6',
      line: '#8a8a8a',
      'line-strong': '#4a4a4a',
      ink: '#000000',
      'ink-2': '#1f1f1f',
      'ink-3': '#3d3d3d',
      free: '#3b1fd1',
      contrast: '#000000',
    },
    dark: {
      bg: '#000000',
      surface: '#0b0b0b',
      raised: '#161616',
      hover: '#1f1f1f',
      line: '#6b6b6b',
      'line-strong': '#9a9a9a',
      ink: '#ffffff',
      'ink-2': '#e6e6e6',
      'ink-3': '#c2c2c2',
      free: '#b4a6ff',
      contrast: '#ffffff',
      'contrast-inv': '#000000',
    },
  },
  ocean: {
    light: {
      bg: '#ebf4f9',
      surface: '#ffffff',
      raised: '#f3f9fc',
      hover: '#e0ecf1',
      line: '#d2dfe5',
      'line-strong': '#b5c4cb',
      ink: '#0c1d25',
      'ink-2': '#4b585e',
      'ink-3': '#616e75',
      free: '#047692',
      contrast: '#0c1d25',
    },
    dark: {
      bg: '#071820',
      surface: '#11232c',
      raised: '#192c35',
      hover: '#1f333d',
      line: '#243943',
      'line-strong': '#354b56',
      ink: '#e1e9ee',
      'ink-2': '#97abb6',
      'ink-3': '#7e939d',
      free: '#0bafd7',
      contrast: '#ecf3f6',
      'contrast-inv': '#071820',
    },
  },
  boreal: {
    light: {
      bg: '#eff3f9',
      surface: '#ffffff',
      raised: '#f6f8fc',
      hover: '#e5eaf2',
      line: '#d8dde5',
      'line-strong': '#bbc1cc',
      ink: '#141b26',
      'ink-2': '#50555e',
      'ink-3': '#686d77',
      free: '#037c6a',
      contrast: '#141b26',
    },
    dark: {
      bg: '#171d28',
      surface: '#212834',
      raised: '#29313e',
      hover: '#303846',
      line: '#353d4c',
      'line-strong': '#475060',
      ink: '#e4e8ee',
      'ink-2': '#a9b2c1',
      'ink-3': '#9099a8',
      free: '#40b6a0',
      contrast: '#eff2f7',
      'contrast-inv': '#171d28',
    },
  },
  slate: {
    light: {
      bg: '#eff3f8',
      surface: '#ffffff',
      raised: '#f5f8fb',
      hover: '#e5eaf0',
      line: '#d7dde3',
      'line-strong': '#bbc2c9',
      ink: '#161b21',
      'ink-2': '#50565c',
      'ink-3': '#686e75',
      free: '#457094',
      contrast: '#161b21',
    },
    dark: {
      bg: '#1a2026',
      surface: '#252b31',
      raised: '#2d343a',
      hover: '#353b43',
      line: '#3a4148',
      'line-strong': '#4c535c',
      ink: '#e5e8eb',
      'ink-2': '#acb4bb',
      'ink-3': '#959ca4',
      free: '#7eacd3',
      contrast: '#f0f2f4',
      'contrast-inv': '#1a2026',
    },
  },
  cobalt: {
    light: {
      bg: '#edf3fc',
      surface: '#ffffff',
      raised: '#f5f8fe',
      hover: '#e3eaf5',
      line: '#d6dde9',
      'line-strong': '#b9c1d0',
      ink: '#131b29',
      'ink-2': '#4f5662',
      'ink-3': '#666e7b',
      free: '#816c00',
      leech: '#a85a28',
      contrast: '#131b29',
    },
    dark: {
      bg: '#0e1c36',
      surface: '#182744',
      raised: '#1f304e',
      hover: '#263858',
      line: '#2b3d5e',
      'line-strong': '#3c5074',
      ink: '#e3e8f0',
      'ink-2': '#a5b0c3',
      'ink-3': '#8e99ab',
      free: '#c0a105',
      leech: '#f7945a',
      contrast: '#eef2f9',
      'contrast-inv': '#0e1c36',
    },
  },
  lavender: {
    light: {
      bg: '#f4f1fb',
      surface: '#ffffff',
      raised: '#f8f7fd',
      hover: '#ebe7f3',
      line: '#dedae7',
      'line-strong': '#c3bece',
      ink: '#1c1824',
      'ink-2': '#575360',
      'ink-3': '#6f6b79',
      free: '#8555bd',
      contrast: '#1c1824',
    },
    dark: {
      bg: '#1a1622',
      surface: '#25202d',
      raised: '#2d2937',
      hover: '#35303f',
      line: '#3a3544',
      'line-strong': '#4d4758',
      ink: '#e9e6ed',
      'ink-2': '#ada8b8',
      'ink-3': '#948f9f',
      free: '#b887f4',
      contrast: '#f2f1f6',
      'contrast-inv': '#1a1622',
    },
  },
  neon: {
    light: {
      bg: '#f2f1fd',
      surface: '#ffffff',
      raised: '#f8f7fe',
      hover: '#e9e7f6',
      line: '#dcdae9',
      'line-strong': '#c1bed1',
      ink: '#1b1827',
      'ink-2': '#555363',
      'ink-3': '#6d6b7b',
      free: '#c218ac',
      contrast: '#1b1827',
    },
    dark: {
      bg: '#0c071a',
      surface: '#151126',
      raised: '#1d192f',
      hover: '#242038',
      line: '#29253d',
      'line-strong': '#3b3652',
      ink: '#e8e7ef',
      'ink-2': '#a4a2b6',
      'ink-3': '#858296',
      free: '#f252d8',
      contrast: '#f2f1f8',
      'contrast-inv': '#0c071a',
    },
  },
  rose: {
    light: {
      bg: '#faeff2',
      surface: '#ffffff',
      raised: '#fcf6f7',
      hover: '#f2e6e9',
      line: '#e6d8dc',
      'line-strong': '#ccbcc0',
      ink: '#21181a',
      'ink-2': '#5f5155',
      'ink-3': '#77696d',
      free: '#bd3c6f',
      contrast: '#21181a',
    },
    dark: {
      bg: '#1c1316',
      surface: '#271d20',
      raised: '#302528',
      hover: '#382d30',
      line: '#3e3235',
      'line-strong': '#514447',
      ink: '#ece6e8',
      'ink-2': '#afa2a6',
      'ink-3': '#988b8f',
      free: '#f36e9d',
      contrast: '#f5f0f1',
      'contrast-inv': '#1c1316',
    },
  },
  plum: {
    light: {
      bg: '#f8f0f6',
      surface: '#ffffff',
      raised: '#fbf6fa',
      hover: '#f0e6ed',
      line: '#e3d9e0',
      'line-strong': '#c9bcc6',
      ink: '#231520',
      'ink-2': '#5c515a',
      'ink-3': '#756972',
      free: '#8a6700',
      leech: '#aa5830',
      contrast: '#231520',
    },
    dark: {
      bg: '#1f101c',
      surface: '#2b1a27',
      raised: '#342230',
      hover: '#3c2938',
      line: '#422e3d',
      'line-strong': '#563f50',
      ink: '#ede5eb',
      'ink-2': '#b4a1af',
      'ink-3': '#9b8997',
      free: '#c3972a',
      leech: '#f99262',
      contrast: '#f6eff4',
      'contrast-inv': '#1f101c',
    },
  },
  ember: {
    light: {
      bg: '#f9f0ed',
      surface: '#ffffff',
      raised: '#fbf7f4',
      hover: '#f1e7e3',
      line: '#e4dad5',
      'line-strong': '#cabeb9',
      ink: '#201916',
      'ink-2': '#5d534e',
      'ink-3': '#766b66',
      free: '#b84b03',
      leech: '#806e00',
      contrast: '#201916',
    },
    dark: {
      bg: '#19120f',
      surface: '#231c19',
      raised: '#2c2521',
      hover: '#342c28',
      line: '#39312d',
      'line-strong': '#4c433f',
      ink: '#ebe7e5',
      'ink-2': '#aba29e',
      'ink-3': '#948c88',
      free: '#ed7940',
      leech: '#c9b135',
      contrast: '#f4f1f0',
      'contrast-inv': '#19120f',
    },
  },
  coffee: {
    light: {
      bg: '#fbf0e8',
      surface: '#ffffff',
      raised: '#fdf6f1',
      hover: '#f3e7dd',
      line: '#e7dacf',
      'line-strong': '#cebeb1',
      ink: '#211912',
      'ink-2': '#605247',
      'ink-3': '#786a5e',
      free: '#8e6333',
      leech: '#806e00',
      contrast: '#211912',
    },
    dark: {
      bg: '#1e1710',
      surface: '#2a211a',
      raised: '#332922',
      hover: '#3a3129',
      line: '#40362d',
      'line-strong': '#53483f',
      ink: '#ebe7e3',
      'ink-2': '#b2a79e',
      'ink-3': '#9b9087',
      free: '#c29563',
      leech: '#c9b135',
      contrast: '#f5f1ee',
      'contrast-inv': '#1e1710',
    },
  },
  paper: {
    light: {
      bg: '#f9f2e2',
      surface: '#fefbf4',
      raised: '#fcf7ee',
      hover: '#f2e9d6',
      line: '#e5dbc8',
      'line-strong': '#cbc0a8',
      ink: '#1d1a15',
      'ink-2': '#5e543f',
      'ink-3': '#776c56',
      free: '#326eb7',
      contrast: '#1d1a15',
    },
    dark: {
      bg: '#1a1813',
      surface: '#25221d',
      raised: '#2e2b25',
      hover: '#35322d',
      line: '#3b3831',
      'line-strong': '#4d4a43',
      ink: '#e9e8e5',
      'ink-2': '#aca9a2',
      'ink-3': '#95928b',
      free: '#64a1ee',
      contrast: '#f3f2ef',
      'contrast-inv': '#1a1813',
    },
  },
  oled: {
    light: {
      bg: '#f1f2f5',
      surface: '#ffffff',
      raised: '#f7f8f9',
      hover: '#e8e9ed',
      line: '#dbdce0',
      'line-strong': '#bfc1c5',
      ink: '#1b1b1b',
      'ink-2': '#545559',
      'ink-3': '#6c6d71',
      free: '#5763c4',
      contrast: '#1b1b1b',
    },
    dark: {
      bg: '#000000',
      surface: '#0a0a0a',
      raised: '#141414',
      hover: '#1d1d1d',
      line: '#262626',
      'line-strong': '#3d3d3d',
      ink: '#e8e8e8',
      'ink-2': '#a4a4a4',
      'ink-3': '#808080',
      free: '#8494fa',
      contrast: '#f2f2f2',
      'contrast-inv': '#000000',
    },
  },
};
export const PRESET_IDS = Object.keys(THEME_PRESETS) as [string, ...string[]];

// Fonts bundled with the app (the CSP only allows same-origin fonts),
// imported in main.css. Browsers only download the ones in use.
export const SANS_FONTS = {
  plex: '"IBM Plex Sans", system-ui, sans-serif',
  inter: '"Inter", system-ui, sans-serif',
  grotesk: '"Space Grotesk", system-ui, sans-serif',
  nunito: '"Nunito", system-ui, sans-serif',
  serif: '"Source Serif 4", Georgia, serif',
  system: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
} as const;
export const MONO_FONTS = {
  plex: '"IBM Plex Mono", ui-monospace, monospace',
  jetbrains: '"JetBrains Mono", ui-monospace, monospace',
  system: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
} as const;
type SansFont = keyof typeof SANS_FONTS;
type MonoFont = keyof typeof MONO_FONTS;
const SANS_IDS = Object.keys(SANS_FONTS) as [SansFont, ...SansFont[]];
const MONO_IDS = Object.keys(MONO_FONTS) as [MonoFont, ...MonoFont[]];

export const RADII = {
  none: '0rem',
  small: '0.1875rem',
  default: '0.3125rem',
  large: '0.5rem',
  round: '0.75rem',
} as const;
type Radius = keyof typeof RADII;
const RADIUS_IDS = Object.keys(RADII) as [Radius, ...Radius[]];

export const LOGIN_LAYOUTS = ['centered', 'split', 'background', 'minimal'] as const;
export type LoginLayout = (typeof LOGIN_LAYOUTS)[number];

export const APPEARANCE_LOCALES = ['en', 'fr', 'es', 'de', 'it', 'zh', 'ja', 'ru', 'ar'] as const;

export const MAX_TEXT_OVERRIDE_LENGTH = 2000;
const TEXT_KEY_RE = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+){0,8}$/;
const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);

/** Dotted locale key, without segments that would reach Object.prototype */
export function isTextKey(key: string): boolean {
  return TEXT_KEY_RE.test(key) && !key.split('.').some((part) => FORBIDDEN_SEGMENTS.has(part));
}

// Images uploaded through POST /api/admin/appearance/image only
export const APPEARANCE_IMAGE_RE = /^\/uploads\/appearance-[a-f0-9]{16}\.(png|jpg|webp)$/;
export const APPEARANCE_IMAGE_SLOTS = ['loginImage', 'headerBanner', 'homeBanner'] as const;
export type AppearanceImageSlot = (typeof APPEARANCE_IMAGE_SLOTS)[number];

const hex = z.string().regex(/^#[0-9a-f]{6}$/i).transform((v) => v.toLowerCase());
const paletteOverrideSchema = z
  .object(Object.fromEntries(THEME_TOKENS.map((t) => [t, hex.optional()])) as Record<ThemeToken, z.ZodOptional<typeof hex>>)
  .strict();
const imageSchema = z.string().regex(APPEARANCE_IMAGE_RE).nullable();

export const HOME_DESIGNS = ['cinema'] as const;
export const HOME_HEADERS = ['auto', 'glass', 'floating', 'solid'] as const;
const featureHash = z.string().regex(/^[a-f0-9]{40}$/);
export const homeSelectionSchema = z.object({
  source: z.enum(['auto', 'manual']),
  picks: z.array(featureHash).max(8).refine(ids => new Set(ids).size === ids.length).optional(),
  rule: z.object({
    sort: z.enum(['latest', 'downloads', 'discussed']),
    category: z.string().max(64),
    bannerOnly: z.boolean(),
    limit: z.number().int().min(1).max(8),
  }).optional(),
  bannerHash: featureHash.optional(),
});
export type HomeSelection = z.infer<typeof homeSelectionSchema>;
export const HOME_BLOCKS = ['hero', 'account', 'shelf', 'downloads', 'comments', 'welcome', 'latest', 'bounties', 'forum',
  'categories', 'mosaic', 'discovery', 'uhd', 'popular', 'rescue', 'shoutbox', 'online', 'quests', 'shelf2', 'shelf3', 'shelf4', 'polls', 'countdown', 'guides'] as const;
export type HomeBlock = typeof HOME_BLOCKS[number];
// These run edge to edge: they always take the whole row
export const FULL_WIDTH_BLOCKS: readonly HomeBlock[] = ['hero', 'account', ...SHELVES];
export const homeSchema = homeSelectionSchema.extend({
  questImage: z.string().regex(QUEST_IMAGE_RE).nullish(),
  questFocus: z.number().int().min(0).max(100).optional(),
  sections: z.array(z.object({
    id: z.enum(HOME_BLOCKS), visible: z.boolean(), panorama: z.boolean().optional(),
    half: z.boolean().optional(), options: z.unknown().optional(),
  }).transform(({ options, ...row }) => {
    const kept = cleanOptions(row.id, options);
    return kept ? { ...row, options: kept } : row as typeof row & { options?: StoredOptions };
  })).min(1).max(HOME_BLOCKS.length).refine(rows =>
    rows.some(row => row.visible) && new Set(rows.map(row => row.id)).size === rows.length).optional(),
  design: z.enum(['cinema', 'crystal', 'gallery', 'editorial', 'classic']).transform(() => 'cinema' as const),
  header: z.enum(HOME_HEADERS),
  title: z.string().trim().max(80),
  description: z.string().trim().max(280),
  rotate: z.boolean(),
  captions: z.array(z.object({
    hash: featureHash.optional(), locale: z.enum(APPEARANCE_LOCALES).optional(),
    title: z.string().trim().max(80), text: z.string().trim().max(280),
  })).max(80).refine(rows => new Set(rows.map(row => [row.hash, row.locale].join('/'))).size === rows.length
    && rows.every(row => row.hash || row.locale)).optional(),
  hideAccount: z.boolean().optional(),
  hideShelf: z.boolean().optional(),
  hideRankings: z.boolean().optional(),
  showPoster: z.boolean().optional(),
  blur: z.number().int().min(0).max(64).optional(),
  fan: z.boolean().optional(),
  imageLeft: z.boolean().optional(),
  compactPosters: z.boolean().optional(),
});
export type HomeSettings = z.infer<typeof homeSchema>;

// Older installations only stored three hide switches. New blocks are opt-in.
export function homeSections(home: HomeSettings): NonNullable<HomeSettings['sections']> {
  const hidden = new Set<HomeBlock>(['categories', 'mosaic', 'discovery', 'uhd', 'popular', 'rescue', 'shoutbox', 'online', 'quests', 'shelf2', 'shelf3', 'shelf4', 'polls', 'countdown', 'guides']);
  if (home.hideRankings) { hidden.add('downloads'); hidden.add('comments'); }
  if (home.hideAccount) hidden.add('account');
  if (home.hideShelf) hidden.add('shelf');
  const rows = home.sections ?? [];
  return [...rows, ...HOME_BLOCKS.filter(id => !rows.some(row => row.id === id))
    .map(id => ({ id, visible: !home.sections && !hidden.has(id), panorama: id === 'comments' }))];
}

export function resolveHeader(home: HomeSettings) {
  if (home.header !== 'auto') return home.header;
  return 'glass' as const;
}

const sections = {
  home: homeSchema,
  layout: siteLayoutSchema,
  preset: z.enum(PRESET_IDS),
  colors: z.object({ light: paletteOverrideSchema, dark: paletteOverrideSchema }),
  fonts: z.object({ sans: z.enum(SANS_IDS), heading: z.enum(SANS_IDS), mono: z.enum(MONO_IDS) }),
  radius: z.enum(RADIUS_IDS),
  login: z.object({ layout: z.enum(LOGIN_LAYOUTS), image: imageSchema }),
  // Added after homeBanner: absent from older stored settings
  images: z.object({ homeBanner: imageSchema, headerBanner: imageSchema.default(null) }),
  // partialRecord: a locale without overrides is simply absent
  texts: z.partialRecord(
    z.enum(APPEARANCE_LOCALES),
    z.record(z.string().refine(isTextKey), z.string().max(MAX_TEXT_OVERRIDE_LENGTH))
  ),
};

export const appearanceSchema = z.object(sections);
export type Appearance = z.infer<typeof appearanceSchema>;

export const DEFAULT_APPEARANCE: Appearance = {
  home: { design: 'cinema', header: 'auto', source: 'auto', title: '', description: '', rotate: false },
  layout: DEFAULT_LAYOUT,
  preset: 'default',
  colors: { light: {}, dark: {} },
  fonts: { sans: 'plex', heading: 'plex', mono: 'plex' },
  radius: 'default',
  login: { layout: 'centered', image: null },
  images: { homeBanner: null, headerBanner: null },
  texts: {},
};

/**
 * Text overrides of the locales this version knows. A locale added by a
 * newer version (or dropped since) is skipped, not a reason to lose the
 * overrides of every other language, e.g. after a rollback.
 */
function knownLocaleTexts(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const known = APPEARANCE_LOCALES as readonly string[];
  return Object.fromEntries(Object.entries(raw).filter(([locale]) => known.includes(locale)));
}

/**
 * Leave out blocks this version does not know. After a rollback, the rest of a
 * page published by a newer version still shows instead of the default one.
 */
function knownHomeBlocks(home: unknown): unknown {
  if (!home || typeof home !== 'object' || !('sections' in home) || !Array.isArray(home.sections)) return home;
  const known: readonly string[] = HOME_BLOCKS;
  return { ...home, sections: home.sections.filter((row: unknown) =>
    !(row && typeof row === 'object' && 'id' in row && typeof row.id === 'string') || known.includes(row.id)) };
}

/**
 * Read the stored setting. Each section falls back to its default on its own,
 * so one invalid section (older format, manual edit) does not reset the rest.
 */
export function parseAppearance(raw: unknown): Appearance {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return structuredClone(DEFAULT_APPEARANCE);
    }
  }
  const input = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const out = structuredClone(DEFAULT_APPEARANCE) as Record<string, unknown>;
  for (const [name, schema] of Object.entries(sections)) {
    const parsed = schema.safeParse(
      name === 'texts' ? knownLocaleTexts(input.texts) : name === 'home' ? knownHomeBlocks(input.home) : input[name]
    );
    if (parsed.success) out[name] = parsed.data;
  }
  return out as Appearance;
}

/** Preset, then the admin's own colours on top */
export function resolvePalettes(a: Appearance): { light: Palette; dark: Palette } {
  const preset = THEME_PRESETS[a.preset] ?? THEME_PRESETS.default!;
  return {
    light: { ...DEFAULT_PALETTES.light, ...preset.light, ...a.colors.light },
    dark: { ...DEFAULT_PALETTES.dark, ...preset.dark, ...a.colors.dark },
  };
}

/** '#1d8556' -> '29 133 86', the channel format the Tailwind tokens expect */
export function hexToChannels(value: string): string {
  const n = parseInt(value.slice(1), 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

const declarations = (palette: Palette) =>
  THEME_TOKENS.map((t) => `--${t}:${hexToChannels(palette[t])};`).join('');

/**
 * CSS overriding main.css. `html:root` outranks main.css's `:root` whatever
 * the order the stylesheets load in. Every value comes from a validated enum
 * or hex colour, so nothing admin-typed reaches the stylesheet as is.
 */
export function buildThemeCss(a: Appearance): string {
  const { light, dark } = resolvePalettes(a);
  const base =
    `--font-sans:${SANS_FONTS[a.fonts.sans]};` +
    `--font-heading:${SANS_FONTS[a.fonts.heading]};` +
    `--font-mono:${MONO_FONTS[a.fonts.mono]};` +
    `--radius:${RADII[a.radius]};`;
  return (
    `html:root{${base}${declarations(light)}}` +
    `@media (prefers-color-scheme: dark){html:root:not([data-theme='light']){${declarations(dark)}}}` +
    `html:root[data-theme='dark']{${declarations(dark)}}` +
    designOverrides(a, dark)
  );
}

/**
 * The home design brings its own corners, title font and button colour. What
 * the admin changed from the defaults wins over it; the rest stays as drawn.
 * Buttons carry dark text in both themes, hence the accent of the dark one.
 */
function designOverrides(a: Appearance, dark: Palette): string {
  const css =
    (a.radius !== DEFAULT_APPEARANCE.radius ? `--room-radius:${RADII[a.radius]};--control-radius:${RADII[a.radius]};--site-corner:${RADII[a.radius]};` : '') +
    (a.fonts.heading !== DEFAULT_APPEARANCE.fonts.heading ? `--display:${SANS_FONTS[a.fonts.heading]};--site-title:${SANS_FONTS[a.fonts.heading]};` : '') +
    (dark.free !== DEFAULT_PALETTES.dark.free ? `--tint:${dark.free};--site-accent:${dark.free};` : '');
  return css && `html:root [data-design]{${css}}`;
}

/** The parts of vue-i18n's MessageContext an override message uses */
export interface OverrideMessageContext {
  named: (key: string) => unknown;
  plural: (messages: string[]) => string;
}
export type OverrideMessage = (ctx: OverrideMessageContext) => string;
export interface OverrideTree {
  [key: string]: OverrideTree | OverrideMessage;
}

/**
 * An admin text as a vue-i18n message function: {name} placeholders and
 * ' | ' plural forms work like in the locale files, and nothing else is
 * special (no @ links, no compiler). Output is text, escaped by Vue.
 */
export function overrideMessage(text: string): OverrideMessage {
  const forms = text.split(' | ');
  return (ctx) => {
    const fill = (form: string) =>
      form.replace(/\{(\w+)\}/g, (match, name: string) => {
        const value = ctx.named(name);
        return value === undefined || value === null ? match : String(value);
      });
    return forms.length > 1 ? ctx.plural(forms.map(fill)) : fill(text);
  };
}

/** Flat 'a.b.c' overrides as the nested message tree vue-i18n merges */
export function buildOverrideTree(texts: Record<string, string> | undefined): OverrideTree {
  const tree: OverrideTree = Object.create(null);
  for (const [key, text] of Object.entries(texts ?? {})) {
    if (!isTextKey(key)) continue;
    const parts = key.split('.');
    let node: OverrideTree | null = tree;
    for (const part of parts.slice(0, -1)) {
      const next: OverrideTree | OverrideMessage | undefined = node[part];
      // 'a.b' already holds a text: 'a.b.c' cannot exist next to it
      if (typeof next === 'function') {
        node = null;
        break;
      }
      node = next ?? (node[part] = Object.create(null) as OverrideTree);
    }
    if (node) node[parts[parts.length - 1]!] = overrideMessage(text);
  }
  return tree;
}

export interface MessageTree {
  [key: string]: MessageTree | string;
}

/** Locale file tree as flat 'a.b.c' keys (strings only) */
export function flattenMessages(tree: MessageTree, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out[path] = value;
    else if (value && typeof value === 'object') flattenMessages(value, path, out);
  }
  return out;
}

/**
 * Overrides worth storing: keys the shipped translations define (own keys
 * only, not toString & co.), and no copy of the shipped text, which would
 * hide later translation fixes.
 */
export function keepTextOverrides(
  overrides: Record<string, string>,
  source: Record<string, string>
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(overrides).filter(
      ([key, text]) => Object.hasOwn(source, key) && text.trim() !== '' && text !== source[key]
    )
  );
}
