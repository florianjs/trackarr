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
/** One backdrop at a time: an equipped banner replaces the scene. */
export function resolveScene(choice: SceneChoice, outfit: Outfit): ProfileScene | undefined {
  if (choice === 'none' || outfit.profile_banner) return;
  if (choice !== 'auto') return choice;
  return frameScenes[(outfit.avatar_frame ?? 0)-1] ?? 'meteor';
}
