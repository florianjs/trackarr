import { z } from 'zod';
import { appearanceSchema, homeSchema, homeSections, type Appearance, type HomeBlock } from './appearance';
import { BLOCK_OPTIONS, type OptionField, type StoredOptions } from './homeOptions';
import { accountEntries, barEntries, isMenuLink, MAX_NAV_GROUPS, menuGroups, siteLayoutSchema, type NavEntry, type NavGroup, type SiteLayout } from './siteLayout';

/**
 * A look made in the visual editor, as a file another site can open. It holds
 * the design only: links, menu labels, block titles, categories, featured
 * torrents, texts and images belong to a site. They are left out of the file,
 * ignored if someone adds them, and kept as they are on the site that opens it.
 * Only the names of the menu groups an admin added are part of the look.
 */
const FORMAT = 'trackarr-theme';
export const MAX_THEME_FILE_SIZE = 256 * 1024;

const HOME_LOOK = { header: true, rotate: true, showPoster: true, blur: true, fan: true, imageLeft: true, compactPosters: true } as const;
const themeSchema = appearanceSchema.pick({ preset: true, colors: true, fonts: true, radius: true }).extend({
  login: appearanceSchema.shape.login.pick({ layout: true }),
  home: homeSchema.pick({ ...HOME_LOOK, sections: true }).required({ sections: true }),
  layout: siteLayoutSchema,
});
const fileSchema = z.object({ format: z.literal(FORMAT), version: z.literal(1), theme: themeSchema });
type Theme = z.infer<typeof themeSchema>;

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** The options of a block that say what it shows on this site (true), or how it looks (false) */
function optionsOf(block: HomeBlock, options: StoredOptions | undefined, own: boolean): StoredOptions {
  const fields: Record<string, OptionField> = BLOCK_OPTIONS[block];
  return Object.fromEntries(Object.entries(options ?? {}).filter(([name]) =>
    (fields[name]?.kind === 'text' || fields[name]?.kind === 'categories') === own));
}

/** Every menu entry, in no more groups than a site can save: what is over goes to the last one */
function allGroups(layout: SiteLayout): NavGroup[] {
  const groups = menuGroups(layout);
  const kept = groups.slice(0, MAX_NAV_GROUPS);
  kept.at(-1)?.items.push(...groups.slice(MAX_NAV_GROUPS).flatMap((group) => group.items));
  return kept;
}

/** Only the design of an appearance, every list written in full */
function designOf(source: Theme): Theme {
  const { preset, colors, fonts, radius, login, home, layout } = source;
  return plain({
    preset, colors, fonts, radius,
    login: { layout: login.layout },
    home: {
      ...Object.fromEntries(Object.keys(HOME_LOOK).map((key) => [key, home[key as keyof typeof HOME_LOOK]])) as Pick<Theme['home'], keyof typeof HOME_LOOK>,
      sections: home.sections.map((row) => {
        const options = optionsOf(row.id, row.options, false);
        return { ...row, options: Object.keys(options).length ? options : undefined };
      }),
    },
    layout: {
      nav: {
        ...layout.nav,
        groups: allGroups(layout).map((group) => ({
          id: group.id,
          // A group the admin added has no other name
          label: group.id.startsWith('group-') ? group.label : undefined,
          items: group.items.filter((item) => !isMenuLink(item)).map((item) => ({ ...item, label: undefined }) as NavEntry),
        })),
      },
      bar: barEntries(layout).filter((entry) => !isMenuLink(entry)),
      account: accountEntries(layout).filter((entry) => !isMenuLink(entry)),
    },
  });
}

export function themeFile(appearance: Appearance): string {
  const theme = designOf({ ...appearance, home: { ...appearance.home, sections: homeSections(appearance.home) } });
  return JSON.stringify({ format: FORMAT, version: 1, theme }, null, 2) + '\n';
}

function parseTheme(text: string): Theme | undefined {
  if (new TextEncoder().encode(text).length > MAX_THEME_FILE_SIZE) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = fileSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  return designOf(parsed.data.theme);
}

/** Strip site data even when a file comes from a hand-crafted request. */
export function normalizeThemeFile(text: string): string | undefined {
  const theme = parseTheme(text);
  if (theme) return JSON.stringify({ format: FORMAT, version: 1, theme }, null, 2) + '\n';
}

/** The site with the design of a file, or undefined when the file is not a theme this version can read */
export function applyThemeFile(appearance: Appearance, text: string): Appearance | undefined {
  const theme = parseTheme(text);
  if (!theme) return undefined;

  const rows = homeSections(appearance.home);
  const sections = homeSections({ ...appearance.home, sections: theme.home.sections }).map((row) => {
    const options = { ...row.options, ...optionsOf(row.id, rows.find((old) => old.id === row.id)?.options, true) };
    // A personal upload never travels in the file. Keep the receiving site's
    // backdrop if it has no local image for the custom slot.
    if (row.id === 'quests' && options.questBackdrop === 'custom' && !appearance.home.questImage) {
      const current = rows.find(old => old.id === 'quests')?.options?.questBackdrop;
      if (current && current !== 'custom') options.questBackdrop = current;
      else delete options.questBackdrop;
    }
    return { ...row, options: Object.keys(options).length ? options : undefined };
  });

  const before = menuGroups(appearance.layout);
  const labels = new Map(before.flatMap((group) => group.items).map((item) => [item.id, item.label]));
  const { groups } = theme.layout.nav;
  // Links stay in their group, or go to the first one when the theme has no such group
  const home = (id: string) => groups.some((group) => group.id === id) ? id : groups[0]?.id;
  const next = groups.map((group) => ({
    ...group,
    label: group.label ?? before.find((old) => old.id === group.id)?.label,
    items: [
      ...group.items.map((item) => ({ ...item, label: labels.get(item.id) }) as NavEntry),
      ...before.filter((old) => home(old.id) === group.id).flatMap((old) => old.items.filter(isMenuLink)),
    ],
  }));

  return plain({
    ...appearance,
    ...theme,
    login: { ...appearance.login, ...theme.login },
    home: {
      ...appearance.home,
      ...Object.fromEntries(Object.keys(HOME_LOOK).map((key) => [key, undefined])),
      ...theme.home,
      sections,
    },
    layout: {
      ...appearance.layout, // Keep the local currency name and balance visibility.
      nav: { ...theme.layout.nav, groups: next },
      bar: [...theme.layout.bar, ...appearance.layout.bar.filter(isMenuLink)],
      account: [...theme.layout.account, ...appearance.layout.account.filter(isMenuLink)],
    },
  });
}
