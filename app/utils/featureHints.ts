// Use a new version only if the action or its effect changes.
export const featureHints = {
  federation: { version: 1, admin: true },
  succession: { version: 1, admin: true },
  protection: { version: 1, admin: true },
  peerScopes: { version: 1, admin: true },
  peerChoice: { version: 1, admin: false },
  coverage: { version: 1, admin: true },
  capacity: { version: 1, admin: true },
  importedDownload: { version: 1, admin: false },
  migrate: { version: 1, admin: false },
  rarity: { version: 1, admin: true },
  preservation: { version: 1, admin: true },
  reseed: { version: 1, admin: false },
} as const;

export type FeatureHintId = keyof typeof featureHints;

export function hintKey(feature: FeatureHintId, user: { id: string; isAdmin?: boolean } | null | undefined, demo?: boolean) {
  const hint = featureHints[feature];
  if (!user || demo !== false || (hint.admin && !user.isAdmin)) return null;
  return `trackarr:hint:${user.id}:${feature}:v${hint.version}`;
}
