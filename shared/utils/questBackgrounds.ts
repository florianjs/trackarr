export const QUEST_IMAGE_BYTES = 8 * 1024 * 1024;
export const QUEST_IMAGE_RE = /^\/uploads\/quest-[a-f0-9]{16}\.webp$/;

/** Custom artwork is stored separately from the choice of background. */
export const questScenes: Record<string, string> = {
  beacon: '#191c3b', aurora: '#0a2835', fuji: '#371e39', orbit: '#151635',
  regatta: '#132d44', summit: '#182844', oasis: '#42233a', balloons: '#442338',
  neon: '#20143b', lagoon: '#391d3b', castle: '#302041', crater: '#301828',
};

const epicScenes: Record<string, string> = {
  leviathan: '#071e2a', citadel: '#101f1c', wyrm: '#2b1013',
  cosmos: '#19152d', shrine: '#211423', storm: '#111f2a',
};

const palettes: Record<string, string[]> = {
  tide: ['#092637', '#0d696d', '#36e0c3', '#477bff'],
  iris: ['#201644', '#633891', '#c07bff', '#509bff'],
  rose: ['#411734', '#962952', '#ff859a', '#b57aff'],
  amber: ['#361c2d', '#984223', '#ffba56', '#f34e75'],
  moss: ['#102e2c', '#396d3a', '#addf5f', '#3bc2ae'],
  blue: ['#111c42', '#284fa6', '#53d9ff', '#716bff'],
};

export const questChoices = {
  scene: Object.keys(questScenes),
  epic: Object.keys(epicScenes),
  solid: ['#191c3b', '#101114', '#303744', '#084a4a', '#254a35', '#512764', '#6c243f', '#924320',
    '#ebe6fc', '#e3f2ff', '#c6f6e5', '#ffe6d3'],
  gradient: Object.keys(palettes).map(key => 'gradient-' + key),
  glass: Object.keys(palettes).map(key => 'glass-' + key),
};

export function backdropKind(value: string) {
  if (value === 'custom') return 'custom';
  if (Object.hasOwn(epicScenes, value)) return 'epic';
  if (Object.hasOwn(questScenes, value)) return 'scene';
  if (/^#[0-9a-f]{6}$/i.test(value)) return 'solid';
  if (questChoices.gradient.includes(value)) return 'gradient';
  if (questChoices.glass.includes(value)) return 'glass';
}

export function questBackground(value: string) {
  const kind = backdropKind(value);
  if (!kind || kind === 'custom') return questScenes.beacon;
  if (kind === 'scene') return questScenes[value];
  if (kind === 'epic') return epicScenes[value];
  if (kind === 'solid') return value;
  const [base, mid, light, glow] = palettes[value.split('-')[1]!]!;
  if (kind === 'gradient') return `linear-gradient(115deg,${base},${mid} 48%,${base})`;
  return `radial-gradient(circle at 54% 124%,${light},transparent 42%),
    radial-gradient(ellipse at 42% -20%,${glow},transparent 55%),
    linear-gradient(120deg,${base},${mid},${base})`;
}

export function questImage(value: string, thumbnail = false) {
  const kind = backdropKind(value);
  if (kind === 'scene') return '/images/seed-' + value + '.svg';
  if (kind === 'epic') return '/images/quests/' + value + (thumbnail ? '-sm' : '') + '.webp';
}

export function darkInk(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => {
    const n = parseInt(hex.slice(i, i + 2), 16) / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! > 0.179;
}
