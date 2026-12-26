import { backdropKind } from './questBackgrounds';

/**
 * Options of the home page blocks. This list is the single source: the server
 * validates with it, the visual editor builds its panel from it, the blocks
 * read their values through blockOptions().
 *
 * Each default is the look the block ships with, so nothing changes until an
 * admin touches something. Only what differs from the default is stored.
 */
type Field = { when?: { field: string; is: readonly string[] } } & (
  | { kind: 'backdrop'; default: string }
  | { kind: 'text'; max: number; default: string }
  | { kind: 'switch'; default: boolean }
  | { kind: 'range'; min: number; max: number; step?: number; unit?: 's'; default: number }
  | { kind: 'pick'; values: readonly string[]; default: string }
  | { kind: 'checks'; values: readonly string[]; default: readonly string[] }
  /** Ids of categories, none meaning all */
  | { kind: 'categories'; default: readonly string[] }
);
export type OptionField = Field;

const text = (max = 60) => ({ kind: 'text', max, default: '' }) as const;
const toggle = (value: boolean) => ({ kind: 'switch', default: value }) as const;
const range = (min: number, max: number, value: number) => ({ kind: 'range', min, max, default: value }) as const;
const pick = <const V extends readonly string[]>(values: V, value: V[number]) => ({ kind: 'pick', values, default: value }) as const;
const checks = <const V extends readonly string[]>(values: V, value: readonly V[number][]) =>
  ({ kind: 'checks', values, default: value }) as const;

const categories = { kind: 'categories', default: [] } as const;
const SIZES = ['small', 'medium', 'large'] as const;
const FILM_FACTS = ['quality', 'format', 'year', 'category', 'size', 'seeders', 'leechers', 'age'] as const;
const LIST_FACTS = ['category', 'size', 'seeders', 'leechers', 'age'] as const;
const SHIPPED_FACTS = ['quality', 'year', 'category', 'size'] as const;

const titled = { heading: toggle(true), title: { ...text(), when: { field: 'heading', is: ['true'] } } } as const;
const linked = { ...titled, link: toggle(true) } as const;
const hover = pick(['zoom', 'lift', 'glow', 'none'], 'zoom');
/** The large pictures brighten by default */
const light = pick(['bright', 'zoom', 'lift', 'glow', 'none'], 'bright');
const gap = pick(['small', 'normal', 'large'], 'normal');
const placed = {
  space: pick(['none', 'small', 'normal', 'large'], 'normal'),
  screens: pick(['all', 'computer', 'phone'], 'all'),
} as const;
/** Width of the posters of a ranking; 'auto' follows the size of the block */
export const COVERS = { auto: undefined, small: 56, medium: 96, large: 144, huge: 200 } as const;
const ranking = {
  ...titled, categories, size: pick(SIZES, 'medium'), gap, numbers: toggle(true), posters: toggle(true),
  cover: { ...pick(['auto', 'small', 'medium', 'large', 'huge'], 'auto'), when: { field: 'posters', is: ['true'] } },
  score: toggle(true), facts: checks(['seeders', 'leechers'], []), ...placed,
} as const;
const swarm = {
  ...titled, categories, count: range(2, 12, 6), columns: range(1, 3, 2), facts: checks(LIST_FACTS, ['seeders', 'leechers']), ...placed,
} as const;

const shelf = {
  ...linked, categories, count: range(4, 24, 24),
  scroll: pick(['steps', 'auto', 'marquee', 'grid'], 'steps'),
  speed: { ...pick(['slow', 'normal', 'fast'], 'normal'), when: { field: 'scroll', is: ['auto', 'marquee'] } },
  size: pick(SIZES, 'medium'), shape: pick(['poster', 'square', 'wide'], 'poster'), gap,
  caption: pick(['below', 'over', 'none'], 'below'),
  facts: checks(FILM_FACTS, SHIPPED_FACTS), hover, ...placed,
} as const;

/** The poster rows: the shipped one and three more, e.g. one per category */
export const SHELVES = ['shelf', 'shelf2', 'shelf3', 'shelf4'] as const;
export type Shelf = (typeof SHELVES)[number];
export const isShelf = (id: string): id is Shelf => (SHELVES as readonly string[]).includes(id);

export const BLOCK_OPTIONS = {
  hero: {
    height: pick(['small', 'medium', 'large', 'full'], 'medium'), align: pick(['start', 'center', 'end'], 'start'),
    veil: pick(['light', 'normal', 'strong'], 'normal'), transition: pick(['fade', 'slide', 'cut'], 'fade'),
    interval: { ...range(4, 30, 10), unit: 's' }, arrows: toggle(true), dots: toggle(true), description: toggle(true),
    facts: checks(['quality', 'format', 'year', 'category', 'size', 'age'], SHIPPED_FACTS),
    buttons: checks(['details', 'browse'], ['details', 'browse']), screens: placed.screens,
  },
  account: {
    greeting: toggle(true), since: toggle(true), stats: checks(['ratio', 'seeding', 'points', 'hnr'], ['ratio', 'seeding', 'points', 'hnr']),
    buttons: checks(['browse', 'assistant', 'upload'], ['browse', 'assistant', 'upload']), screens: placed.screens,
  },
  shelf, shelf2: shelf, shelf3: shelf, shelf4: shelf,
  mosaic: {
    ...titled, categories, lead: pick(['start', 'end', 'even'], 'start'), count: range(3, 12, 5),
    height: pick(SIZES, 'medium'), gap, facts: checks(FILM_FACTS, SHIPPED_FACTS), hover: light, ...placed,
  },
  discovery: {
    ...titled, categories, height: pick(SIZES, 'medium'), description: toggle(true), facts: checks(FILM_FACTS, SHIPPED_FACTS), hover: light, ...placed,
  },
  uhd: {
    ...titled, categories, count: range(2, 12, 6), size: pick(SIZES, 'medium'), height: pick(SIZES, 'medium'), gap,
    facts: checks(FILM_FACTS, SHIPPED_FACTS), hover: light, ...placed,
  },
  downloads: { ...ranking, count: range(1, 24, 6) },
  comments: { ...ranking, count: range(1, 24, 3) },
  latest: {
    ...linked, categories, count: range(5, 20, 8), density: pick(['comfortable', 'compact'], 'comfortable'),
    facts: checks(LIST_FACTS, LIST_FACTS), ...placed,
  },
  popular: swarm,
  rescue: swarm,
  bounties: { ...linked, count: range(3, 15, 5), density: pick(['comfortable', 'compact'], 'comfortable'), facts: checks(['points'], ['points']), ...placed },
  forum: {
    ...linked, count: range(3, 15, 5), density: pick(['comfortable', 'compact'], 'comfortable'),
    facts: checks(['category', 'author', 'age'], ['category', 'author', 'age']), ...placed,
  },
  categories: { ...titled, heading: toggle(false), look: pick(['cards', 'tiles', 'pills'], 'cards'), icons: toggle(true), gap, ...placed },
  welcome: { tone: pick(['plain', 'accent', 'warning'], 'plain'), icons: toggle(true), align: pick(['start', 'center'], 'start'), ...placed },
  quests: { questBackdrop: { kind: 'backdrop', default: 'beacon' }, ...linked, density: pick(['comfortable', 'compact'], 'comfortable'), ...placed },
  online: { ...titled, count: range(5, 50, 20), ...placed },
  polls: placed,
  countdown: placed,
  guides: placed,
  shoutbox: { height: pick(SIZES, 'medium'), ...placed },
} as const satisfies Record<string, Record<string, Field>>;

type Blocks = typeof BLOCK_OPTIONS;
type ValueOf<F> = F extends { kind: 'switch' } ? boolean
  : F extends { kind: 'categories' } ? string[]
    : F extends { kind: 'range' } ? number
    : F extends { kind: 'pick'; values: readonly (infer V)[] } ? V
      : F extends { kind: 'checks'; values: readonly (infer V)[] } ? V[]
        : string;
export type BlockOptions<B extends keyof Blocks> = { -readonly [K in keyof Blocks[B]]: ValueOf<Blocks[B][K]> };
export type StoredOptions = Record<string, string | number | boolean | string[]>;
export type FilmFact = (typeof FILM_FACTS)[number];

export const MAX_CATEGORIES = 20;

/** The value when it fits the field, or undefined */
function accept(field: Field, value: unknown) {
  switch (field.kind) {
    case 'backdrop': return typeof value === 'string' && backdropKind(value) ? value : undefined;
    case 'switch': return typeof value === 'boolean' ? value : undefined;
    case 'range': return typeof value === 'number' && Number.isInteger(value) && value >= field.min && value <= field.max ? value : undefined;
    case 'pick': return typeof value === 'string' && field.values.includes(value) ? value : undefined;
    // Listed in the order of the field, whatever order they were ticked in
    case 'checks': return Array.isArray(value) ? field.values.filter((item) => value.includes(item)) : undefined;
    case 'text': return typeof value === 'string' ? value.trim().slice(0, field.max) : undefined;
    case 'categories': return Array.isArray(value)
      ? [...new Set(value.filter((id): id is string => typeof id === 'string' && /^[\w-]{1,64}$/.test(id)))].slice(0, MAX_CATEGORIES) : undefined;
  }
}

/**
 * What to store: known fields with a valid value that is not the default. An
 * option of another version is dropped, never a reason to lose the page.
 */
export function cleanOptions(block: keyof Blocks, raw: unknown): StoredOptions | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: StoredOptions = {};
  for (const [name, field] of Object.entries<Field>(BLOCK_OPTIONS[block])) {
    const value = Object.hasOwn(raw, name) ? accept(field, (raw as Record<string, unknown>)[name]) : undefined;
    if (value !== undefined && String(value) !== String(field.default)) out[name] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Every option of a block: the stored ones over the defaults */
export function blockOptions<B extends keyof Blocks>(block: B, stored?: StoredOptions): BlockOptions<B> {
  const defaults = Object.fromEntries(Object.entries<Field>(BLOCK_OPTIONS[block]).map(([name, field]) => [name, field.default]));
  return { ...defaults, ...cleanOptions(block, stored) } as BlockOptions<B>;
}
