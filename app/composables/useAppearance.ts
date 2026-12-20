import { DEFAULT_APPEARANCE, type Appearance } from '../../shared/utils/appearance';

/**
 * Site appearance (theme, fonts, login design, images, texts), loaded once by
 * app/plugins/appearance.ts. The admin page writes to it to preview changes.
 */
export function useAppearance() {
  return useState<Appearance>('appearance', () => copyAppearance(DEFAULT_APPEARANCE));
}

// A tab can spread a reactive object and retain nested Vue proxies. toRaw
// only unwraps the root. The appearance API stores plain JSON at every level.
export function copyAppearance(value: Appearance): Appearance {
  return JSON.parse(JSON.stringify(value));
}
