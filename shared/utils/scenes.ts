/** Shared artwork. Use /scenes/thumbs for pickers and /scenes for the selected background. */
export const SCENES = ['beacon', 'atlas', 'eclipse', 'aurora', 'citadel', 'neon', 'abyss', 'ember'] as const;
export type Scene = typeof SCENES[number];
