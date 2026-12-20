// Stable variant numbers are persisted in inventories, independently of shop listings.
export const cosmeticTypes = ['avatar_frame', 'profile_banner', 'name_color'] as const;
export type CosmeticType = typeof cosmeticTypes[number];
export type Outfit = Partial<Record<CosmeticType, number>>;
export function isCosmetic(type: string): type is CosmeticType {
  return cosmeticTypes.some(key => key === type);
}

const colors = ['#56e7bc','#71baff','#f6af44','#fd7b9f','#ba8aff','#e9de66','#ff8259','#68dcec'];
const gradients = [
  ['#ff94cd','#ffe6f4','#c34ffe'], ['#b9ceff','#80b3ff','#e1fffc'],
  ['#c4f951','#efffc8','#35d181'], ['#ffa37f','#fff2ab','#ef647f'],
  ['#ae99ef','#f6caff','#7572f8'], ['#93f8fd','#6ebfff','#efffff'],
  ['#f9d783','#fff9da','#c67a59'], ['#bfdbcf','#76cf91','#ddeebb'],
  ['#fb509e','#ffdb71','#bd68fb'], ['#40edff','#894afa','#fd7df9'],
  ['#ff4e28','#ffe373','#ff953a'], ['#277aff','#49ffb6','#affbff'],
  ['#ff75cf','#ffffff','#b29dfe'], ['#f69d14','#fffaaf','#ffe14f'],
  ['#d545ff','#ff6390','#53b4ff'], ['#5b61fe','#e0faff','#30acff'],
  ['#6be84e','#f7ff26','#22cf96'], ['#aee7f7','#e08aff','#f8c667'],
  ['#eb404c','#ffade7','#e52f82'], ['#4cc0f8','#60e984','#fc78f8'],
  ['#ff6a42','#f9de8d','#ff4da6'], ['#53f1d0','#566dff','#ac47ed'],
  ['#be6fff','#fff6fb','#6f77ff'], ['#e54751','#ff9965','#ffeedb'],
  ['#42daf7','#78f7c4','#dfff9b'], ['#ffd294','#d37bff','#ff8b67'],
  ['#feeb7d','#85b7f9','#eb78fc'], ['#fb63e2','#66e4ff','#abff86'],
];
const banners = [
  'radial-gradient(ellipse at 70% 140%,#62e3bf 0%,transparent 55%),linear-gradient(115deg,#161947,#144758,#203167)',
  'repeating-radial-gradient(circle at 75% 180%,#ffd69244 0 2px,transparent 3px 20px),linear-gradient(115deg,#491044,#e85461,#ffb646)',
  'repeating-linear-gradient(130deg,#ffffff10 0 12px,transparent 12px 26px),linear-gradient(135deg,#141348,#397aeb,#2fe2dd)',
  'radial-gradient(ellipse at 30% 110%,#ff95bd 0%,transparent 50%),linear-gradient(120deg,#302860,#863bc2,#181337)',
  'repeating-linear-gradient(45deg,#ffdf8540 0 1px,transparent 1px 14px),linear-gradient(100deg,#181614,#88622e,#24170a)',
  'repeating-radial-gradient(ellipse at 90% 130%,#ffffff22 0 1px,transparent 2px 17px),linear-gradient(115deg,#11352e,#28a06e,#082927)',
];

export const variants = {
  avatar_frame: ['Sylva','Frost','Inferno','Amethyst','Sol','Luna','Sakura','Oceana','Chronos','Neko','Draco','Seraph','Cyber','Galaxia','Diablo','Regalia',
    'Scarab','Bamboo','Obsidian','Rosalia','Phoenix','Corsair','Volt','Corallia',
    'Kitsune','Naga','Pulse','Morpho','Kraken','Raven','Honey','Opal',
    'Eden','Blizzard','Supernova','Arcana','Helios','Eclipse','Hanami','Tsunami',
    'Singularity','Bass Drop','Leviathan','Celestia','Overdrive','Pulsar','Hellfire','Imperium'],
  profile_banner: ['Aurora','Sunset','Circuit','Nebula','Midas','Jade',
    'Kyoto','Evergreen','Mirage','Fjord','Momiji','Andromeda','Paradise','Citadel',
    'Night Drive','Fireflies','Stardust','Borealis','Red Moon','Cosmos','Trade Winds','Ashfall',
    'Kanagawa','Event Horizon','Tempest','Ice Dragon','Sakura Drift','Nitro','Elysium','Grimoire',
    'Miami','Provence','Kintsugi','Armada','Ronin','Sky Palace','Digital Rain','Moonflowers'],
  name_color: ['Mint','Azur','Ambre','Coral','Iris','Citron','Magma','Lagoon',
    'Peony','Polar','Lime','Peach','Lilac','Arctic','Sand','Sage',
    'Solar Flare','Retrowave','Lava','Atlantis','Pearl','Gold Rush','Nova','Glacier','Acid','Hologram','Crimson','Spectra',
    'Mai Tai','Rift','Moonstone','Dragon Breath','Viridian','Solstice','Dreamscape','Chromatic'],
};
export function validVariant(type: CosmeticType, value: number) {
  return Number.isInteger(value) && value >= 1 && value <= variants[type].length;
}
export function nameColor(id?: number) {
  const color = colors[(id ?? 0) - 1];
  return color ? 'color-mix(in srgb,' + color + ' 67%,rgb(var(--ink)))' : undefined;
}
export function bannerStyle(id?: number) {
  if (id && id > 6 && validVariant('profile_banner',id)) return 'url(/profile-banners/'+(id > 14 ? id-14 : id-6)+'.webp)';
  return banners[(id ?? 0) - 1];
}
export function nameGradient(id?: number) {
  const palette = gradients[(id ?? 0)-colors.length-1];
  return palette && [...palette,...palette].map(c=>'color-mix(in srgb,'+c+' 60%,rgb(var(--ink)))').join(',');
}
export function animatedCosmetic(type: string, value: number) {
  return isCosmetic(type) && validVariant(type,value) && value >= {avatar_frame:33, profile_banner:15, name_color:9}[type];
}
