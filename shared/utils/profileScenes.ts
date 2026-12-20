import type { Outfit } from './cosmetics';

// These effects are available to everyone. Only cosmetics come from the shop.
export const profileScenes = ['embers','aurora','sakura','orbit','tempest','tide',
  'synthwave','fireflies','meteor','snow','runes','digital'] as const;
export type ProfileScene = typeof profileScenes[number];
export const sceneChoices = ['auto','none', ...profileScenes] as const;
export type SceneChoice = typeof sceneChoices[number];

const frameScenes: ProfileScene[] = [
  'fireflies','snow','embers','runes','synthwave','meteor','sakura','tide',
  'runes','sakura','embers','aurora','digital','orbit','embers','runes',
  'runes','fireflies','tempest','sakura','embers','tide','tempest','tide',
  'sakura','fireflies','synthwave','aurora','tide','meteor','fireflies','aurora',
  'fireflies','snow','embers','runes','synthwave','meteor','sakura','tide',
  'orbit','synthwave','tide','aurora','digital','orbit','embers','runes',
];
const bannerScenes: ProfileScene[] = [
  'aurora','synthwave','digital','orbit','runes','fireflies',
  'synthwave','fireflies','embers','aurora','sakura','orbit','tide','embers',
  'synthwave','fireflies','meteor','aurora','sakura','orbit','tide','embers',
  'tide','orbit','tempest','snow','sakura','synthwave','aurora','runes',
  'synthwave','fireflies','runes','tempest','sakura','meteor','digital','fireflies',
];
export function resolveScene(choice: SceneChoice, outfit: Outfit): ProfileScene | undefined {
  if (choice === 'none') return;
  if (choice !== 'auto') return choice;
  return bannerScenes[(outfit.profile_banner ?? 0)-1] ?? frameScenes[(outfit.avatar_frame ?? 0)-1] ?? 'meteor';
}
