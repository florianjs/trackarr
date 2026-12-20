import { rewards } from '../../i18n/locales/fr/app.json';
import type { Metric, Trophy } from '../../shared/utils/trophies';

const catalogue: [Metric, number, boolean?][] = [
  ['gib', 1], ['gib', 10], ['gib', 100],
  ['gib', 1024], ['gib', 10240],
  ['uploads', 1], ['uploads', 5], ['uploads', 20],
  ['uploads', 50], ['uploads', 100],
  ['ratio', 1], ['ratio', 3],
  ['posts', 1], ['posts', 50], ['topics', 10],
  ['days', 30], ['days', 365],
  ['bounties', 1], ['bounties', 10], ['days', 730],
  ['price', 50], ['price', 100], ['price', 150],
  ['price', 250], ['price', 500],
  ['avatar', 1, true], ['filters', 3, true],
  ['night', 1, true], ['bio', 42, true],
  ['posts', 25], ['comments', 5],
  ['purchases', 3, true], ['topics', 3],
  ['categories', 3, true],
];

// Keep the original database names stable so admin overrides survive language changes.
const names: Record<string, string> = rewards.names;
export const defaultTrophies: Trophy[] = catalogue.map(([metric, target, secret = false], index) => ({
  id: 'medal-' + (index + 1), name: names['medal-' + (index + 1)]!, icon: index + 1, metric, target, secret,
}));

export function withTrophyLabel<T extends { name: string; id: string }>(item: T) {
  return { ...item, nameKey: names[item.id] === item.name ? 'rewards.names.' + item.id : undefined };
}
