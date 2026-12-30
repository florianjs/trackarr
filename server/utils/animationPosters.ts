import sanitizeHtml from 'sanitize-html';
import { z } from 'zod';
import { animationProviders, myAnimeListId, type AnimationProvider, type PosterSearchResult } from '../../shared/utils/animation';
import { cachedBatchPoster, POSTER_MAX_INPUT_BYTES } from './poster';
import { getArtworkEnrichmentSettings } from './settings';

const id = z.number().int().positive().max(2_147_483_647);
const anime = z.object({
  id, idMal: id.nullish(),
  title: z.object({ romaji: z.string().nullish(), english: z.string().nullish(), native: z.string().nullish() }),
  description: z.string().nullish(),
  format: z.string().nullish(),
  startDate: z.object({ year: z.number().int().nullish() }).nullish(),
  coverImage: z.object({ extraLarge: z.string().nullish(), large: z.string().nullish() }).nullish(),
});
const cartoon = z.object({
  id, name: z.string().trim().min(1), type: z.literal('Animation'),
  summary: z.string().nullish(),
  premiered: z.string().nullish(),
  image: z.object({ original: z.string().nullish(), medium: z.string().nullish() }).nullish(),
});

type Entry = Omit<PosterSearchResult, 'hasPoster'> & { image: string | null };
const covers = {
  anilist: /^https:\/\/s4\.anilist\.co\/file\/anilistcdn\/media\/anime\/cover\/(?:large|medium)\/[\w-]+\.(?:png|jpe?g|webp)$/,
  tvmaze: /^https:\/\/static\.tvmaze\.com\/uploads\/images\/(?:original_untouched|medium_portrait)\/\d+\/\d+\.(?:png|jpe?g|webp)$/,
};

function cover(source: AnimationProvider, ...urls: (string | null | undefined)[]) {
  return urls.find(url => url && covers[source].test(url)) ?? null;
}

function overview(html: string | null | undefined) {
  if (!html) return undefined;
  const text = sanitizeHtml(html.replace(/<br\s*\/?>|<\/p>/gi, '\n'), { allowedTags: [], allowedAttributes: {} })
    .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').trim();
  return text.slice(0, 4000) || undefined;
}

function unavailable() {
  return createError({ statusCode: 502, message: 'Animation provider unavailable' });
}

// Check a fresh admin setting before each outbound request, including the CDN.
// Bound streamed responses even if Content-Length is missing or compressed.
async function request(source: AnimationProvider, url: string, init?: RequestInit, maxBytes = 1024 * 1024) {
  if (!(await getArtworkEnrichmentSettings())[source]) {
    throw createError({ statusCode: 404, message: 'Animation provider disabled' });
  }
  const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!response?.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
    await response?.body?.cancel().catch(() => {});
    if (response?.status === 429) throw createError({ statusCode: 429, message: 'Animation provider rate limited' });
    throw unavailable();
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, length);
      length += value.length;
      if (length > maxBytes) throw unavailable();
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => {});
    throw unavailable();
  }
}

function json(bytes: Buffer): unknown {
  try { return JSON.parse(bytes.toString('utf8')); }
  catch { throw unavailable(); }
}

const query = `query ($search: String, $id: Int, $idMal: Int) {
  Page(perPage: 10) {
    media(type: ANIME, isAdult: false, search: $search, id: $id, idMal: $idMal) {
      id idMal title { romaji english native } description format startDate { year } coverImage { extraLarge large }
    }
  }
}`;

function animeSearch(text: string) {
  // Extract only the numeric identifier. Never fetch a pasted URL or forward its query string.
  const mal = myAnimeListId(text);
  if (mal !== null) {
    const parsed = id.safeParse(mal);
    if (parsed.success) return { idMal: parsed.data };
  } else if (!/^(?:mal:|https?:\/\/)/i.test(text)) {
    return { search: text };
  }
  throw createError({ statusCode: 400, message: 'Invalid MyAnimeList reference' });
}

async function aniList(input: string | number): Promise<Entry[]> {
  const variables = typeof input === 'number' ? { id: input } : animeSearch(input);
  const bytes = await request('anilist', 'https://graphql.anilist.co', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const result = z.object({
    errors: z.array(z.unknown()).optional(),
    data: z.object({ Page: z.object({ media: z.array(z.unknown()) }) }),
  }).safeParse(json(bytes));
  if (!result.success || result.data.errors?.length) throw unavailable();
  return result.data.data.Page.media.slice(0, 10).flatMap(raw => {
    const parsed = anime.safeParse(raw);
    if (!parsed.success) return [];
    const item = parsed.data;
    const title = item.title.romaji?.trim() || item.title.english?.trim() || item.title.native?.trim();
    if (!title) return [];
    const original = item.title.native || item.title.english;
    return [{
      id: item.id, malId: item.idMal ?? undefined, kind: item.format === 'MOVIE' ? 'movie' : 'tv',
      englishTitle: item.title.english ?? undefined, overview: overview(item.description),
      title, originalTitle: original && original !== title ? original : null,
      year: item.startDate?.year ?? null,
      image: cover('anilist', item.coverImage?.extraLarge, item.coverImage?.large),
    }];
  });
}

function tvmazeEntry(raw: unknown): Entry[] {
  const parsed = cartoon.safeParse(raw);
  if (!parsed.success) return [];
  const show = parsed.data;
  return [{
    id: show.id, kind: 'tv', overview: overview(show.summary), title: show.name, originalTitle: null,
    year: show.premiered && /^\d{4}-/.test(show.premiered) ? Number(show.premiered.slice(0, 4)) : null,
    image: cover('tvmaze', show.image?.original, show.image?.medium),
  }];
}

async function tvmaze(input: string | number): Promise<Entry[]> {
  if (typeof input === 'number') {
    return tvmazeEntry(json(await request('tvmaze', `https://api.tvmaze.com/shows/${input}`)));
  }
  if (/^https?:\/\//i.test(input)) throw createError({ statusCode: 400, message: 'Enter a show title' });
  const bytes = await request('tvmaze', 'https://api.tvmaze.com/search/shows?q=' + encodeURIComponent(input));
  const result = z.array(z.object({ show: z.unknown() })).safeParse(json(bytes));
  if (!result.success) throw unavailable();
  return result.data.flatMap(({ show }) => tvmazeEntry(show)).slice(0, 10);
}

const providers = { anilist: aniList, tvmaze };

export async function searchAnimation(source: AnimationProvider, text: string): Promise<PosterSearchResult[]> {
  const entries = await providers[source](text);
  return entries.map(({ image, ...entry }) => ({ ...entry, hasPoster: Boolean(image) }));
}

export async function downloadAnimationPoster(source: AnimationProvider, providerId: number) {
  const entries = await providers[source](providerId);
  const image = entries.find(entry => entry.id === providerId)?.image;
  if (!image) throw createError({ statusCode: 404, message: 'No animation poster found' });
  return request(source, image, undefined, POSTER_MAX_INPUT_BYTES);
}

export function parseAnimationPoster(value: string) {
  const [source, rawId, ...extra] = value.split(':');
  const provider = animationProviders.find(name => name === source);
  const number = id.safeParse(Number(rawId));
  if (!provider || extra.length || !number.success || String(number.data) !== rawId) {
    throw createError({ statusCode: 400, message: 'Invalid animation poster selection' });
  }
  return { provider, providerId: number.data };
}

export async function batchAnimationPoster({ provider, providerId }: ReturnType<typeof parseAnimationPoster>) {
  if (!(await getArtworkEnrichmentSettings())[provider]) return null;
  return cachedBatchPoster(provider + '/' + providerId, () => downloadAnimationPoster(provider, providerId));
}
