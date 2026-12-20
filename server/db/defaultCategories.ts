import { randomUUID } from 'node:crypto';

type Child = [slug: string, name: string, newznabId: number];
interface Preset {
  slug: string;
  name: string;
  newznabId: number;
  aliases?: string[];
  children: Child[];
}

// Shared by initial setup and the explicit admin action. Names become editable
// data. Matching is independent of the administrator's interface language.
const presets: Preset[] = [
  {
    slug: 'movies', name: 'Movies', newznabId: 2000, aliases: ['films', 'cinema'],
    children: [
      ['sd', 'SD', 2030], ['hd', 'HD', 2040], ['uhd', 'UHD/4K', 2045],
      ['bluray', 'Blu-Ray', 2050], ['remux', 'Remux', 2050], ['3d', '3D', 2060],
      ['web-dl', 'WEB-DL', 2000], ['animation', 'Animation', 2000], ['shorts', 'Short films', 2000],
      ['foreign', 'Foreign', 2010], ['dvd', 'DVD', 2030],
    ],
  },
  {
    slug: 'tv', name: 'TV', newznabId: 5000, aliases: ['tv series', 'series', 'series tv', 'tv shows'],
    children: [
      ['sd', 'SD', 5030], ['hd', 'HD', 5040], ['uhd', 'UHD/4K', 5045], ['web-dl', 'WEB-DL', 5010],
      ['anime', 'Anime', 5070], ['documentary', 'Documentary', 5080], ['sport', 'Sport', 5060],
      ['seasons', 'Complete seasons', 5000], ['mini-series', 'Mini-series', 5000], ['foreign', 'Foreign', 5020],
    ],
  },
  {
    slug: 'audio', name: 'Audio', newznabId: 3000, aliases: ['music', 'musique'],
    children: [
      ['mp3', 'MP3', 3010], ['lossless', 'Lossless', 3040], ['flac', 'FLAC', 3040], ['vinyl', 'Vinyl', 3000],
      ['hi-res', 'Hi-Res', 3040], ['live', 'Live', 3000], ['videos', 'Music videos', 3020],
      ['soundtracks', 'Soundtracks', 3000], ['podcasts', 'Podcasts', 3000],
    ],
  },
  {
    slug: 'games', name: 'Games', newznabId: 4050, aliases: ['jeux', 'jeux video'],
    children: [
      ['pc', 'PC', 4050], ['console', 'Console', 1000], ['playstation', 'PlayStation', 1180],
      ['xbox', 'Xbox', 1040], ['switch', 'Nintendo Switch', 1000], ['retro', 'Retro', 1000],
      ['mac', 'Mac', 4030], ['linux', 'Linux', 4050], ['mobile', 'Mobile', 4040], ['dlc', 'DLC', 4050],
    ],
  },
  {
    slug: 'books', name: 'Books', newznabId: 7000, aliases: ['livres', 'ebooks'],
    children: [
      ['ebooks', 'Ebooks', 7020], ['comics', 'Comics', 7030], ['magazines', 'Magazines', 7010],
      ['manga', 'Manga', 7030], ['audiobooks', 'Audiobooks', 7000], ['epub', 'EPUB', 7020],
      ['pdf', 'PDF', 7020], ['textbooks', 'Textbooks', 7000],
    ],
  },
  {
    slug: 'documentaries', name: 'Documentaries', newznabId: 5080, aliases: ['documentaires', 'documentary'],
    children: [
      ['nature', 'Nature', 5080], ['history', 'History', 5080], ['science', 'Science', 5080],
      ['travel', 'Travel', 5080], ['arts', 'Arts', 5080], ['technology', 'Technology', 5080],
      ['biography', 'Biography', 5080], ['space', 'Space', 5080],
    ],
  },
  {
    slug: 'software', name: 'Software', newznabId: 4000, aliases: ['applications', 'logiciels', 'apps'],
    children: [
      ['windows', 'Windows', 4020], ['mac', 'Mac', 4030], ['linux', 'Linux', 4000],
      ['android', 'Android', 4040], ['ios', 'iOS', 4040], ['plugins', 'Plugins', 4000],
    ],
  },
  { slug: 'xxx', name: 'XXX', newznabId: 6000, children: [] },
  {
    slug: 'other', name: 'Other', newznabId: 8000, aliases: ['autres', 'divers'],
    children: [
      ['courses', 'Courses', 8000], ['photos', 'Photography', 8000], ['fonts', 'Fonts', 8000],
      ['graphics', 'Graphics', 8000], ['misc', 'Miscellaneous', 8010],
    ],
  },
];

interface Category {
  id: string;
  parentId: string | null;
  name: string;
  slug: string;
  newznabId: number | null;
}

function normalize(name: string) {
  return name.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[-_]+/g, ' ').trim();
}

export function missingCategories(existing: Category[]): Category[] {
  const result: Category[] = [];
  const slugs = new Set(existing.map(c => c.slug));
  const roots = existing.filter(c => !c.parentId);
  for (const preset of presets) {
    const names = [preset.slug, ...(preset.aliases ?? [])];
    let parent = roots.find(c => c.slug === preset.slug)
      ?? roots.find(c => names.includes(normalize(c.name)) || names.includes(normalize(c.slug)))
      ?? roots.find(c => c.newznabId === preset.newznabId);
    // On an existing site only fill in subcategories. Never resurrect a removed root.
    if (!parent) {
      if (existing.length) continue;
      const { name, slug, newznabId } = preset;
      parent = { id: randomUUID(), parentId: null, name, slug, newznabId };
      result.push(parent);
      slugs.add(slug);
    }
    const parentId = parent.id;
    const children = new Set(existing.filter(c => c.parentId === parentId).map(c => normalize(c.name)));
    for (const [suffix, name, newznabId] of preset.children) {
      const slug = parent.slug + '-' + suffix;
      if (slugs.has(slug) || children.has(normalize(name))) continue;
      result.push({ id: randomUUID(), name, slug, newznabId, parentId });
      slugs.add(slug);
    }
  }
  return result;
}
