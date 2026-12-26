import { previewQuests } from '../../../../app/utils/previewQuests';
import type { PluginBlocks, PluginConfig } from '../../../../shared/utils/sitePlugins';
import type { Quote } from '../../../../shared/utils/replies';
import type { PageBlock, PageRelease, PageView } from '../../../../shared/utils/sitePages';
import type { SponsorCard } from '../../../../shared/utils/sponsor';

type Api = (method: string, path: string, body?: unknown) => unknown;
type Translate = (key: string) => string;
export interface Example {
  note?: string;
  /** A page of the site, instead of one component */
  path?: string;
  page?: (now: number) => PageView;
  api?: (now: number, t: Translate) => Api;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();
const failure = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode, data: { message } });
const fail = (statusCode = 500, message = 'Sample failure'): Api => () => { throw failure(statusCode, message); };
const wait: Api = () => new Promise(() => {});

// ---- Polls, countdown and guides: one endpoint, a revision and a vote
function blocks(make: (now: number) => PluginBlocks, voteFails = false) {
  return (now: number): Api => {
    const data = make(now);
    return (method, path, body) => {
      if (path === '/api/plugins') return data;
      if (path !== '/api/plugins/vote' || method !== 'POST') return;
      if (voteFails) throw failure(500, 'Sample failure');
      const results = data.polls!.results!;
      const { choice } = body as { choice: number };
      results.counts[choice]!++;
      results.mine = choice;
      return data;
    };
  };
}
type Poll = Extract<PluginConfig, { id: 'polls' }>;
const poll = (question: string, choices: string[], mine: number | null = null): PluginBlocks => ({
  polls: { config: { id: 'polls', question, choices } satisfies Poll, revision: 1, results: { counts: choices.map((_, i) => 34 - i * 7), mine } },
});
const film = () => poll('What should Friday film night be about?', ['Silent films', 'Space', 'Restored classics', 'Short films']);
const longPoll = () => poll(
  'If the community could restore only one forgotten collection this winter, which one deserves the help of everyone who still has a seedbox running?',
  ['The complete regional newsreels, including the reels that were never digitised', 'Donaudampfschifffahrtsgesellschaft', 'Radio plays', 'Ein sehr langer Vorschlag, der auf einem Telefon umbrechen muss']);
const countdown = (title: string, left: number) => (now: number): PluginBlocks =>
  ({ countdown: { config: { id: 'countdown', title, endsAt: iso(now + left) }, revision: 1 } });
const guide = (body: string): PluginBlocks => ({
  guides: { revision: 1, config: { id: 'guides', home: { fallback: 'en', translations: {
    en: { title: 'Your first week', body },
    fr: { title: 'Ta première semaine', body: '<p>Laisse tes torrents <strong>en partage</strong> après le téléchargement.</p><ul><li>Choisis des torrents récents</li><li>Garde-les au moins trois jours</li></ul>' },
    ar: { title: 'أسبوعك الأول', body: '<p>اترك ملفاتك <strong>قيد المشاركة</strong> بعد التنزيل.</p><ul><li>اختر الإصدارات الحديثة</li><li>أبقها ثلاثة أيام على الأقل</li></ul>' },
  } } } },
});
// Sanitized HTML, as the server stores it
const GUIDE = '<p>Leave your torrents <strong>seeding</strong> after the download.</p><h3>Good habits</h3><ul><li>Pick recent releases</li><li>Keep them for three days</li></ul><p>More in the <a href="/rules">rules</a>.</p>';

// ---- Shoutbox: messages, reactions and replies kept in this tab
interface Shout { id: string; body: string | null; author: { id: string; username: string }; reactions: { emoji: string; count: number; mine: boolean }[]; quote?: Quote; [key: string]: unknown }
function chat(state: 'populated' | 'empty' | 'read-only' | 'muted') {
  return (now: number): Api => {
    let version = 1;
    const shout = (id: number, name: string, body: string | null, minutes: number, more: Partial<Shout> = {}): Shout => ({
      id: 'shout-' + id, body, createdAt: iso(now - minutes * 60_000), deleted: body === null ? 'moderation' : null, reactions: [], canDelete: name === 'nova',
      author: { id: name === 'nova' ? 'me' : name, username: name, avatarUrl: null, color: null, isStaff: false, staffRole: null }, ...more,
    });
    const staff = { id: 'iris', username: 'iris', avatarUrl: null, color: '#d97706', isStaff: true, staffRole: 'moderator' };
    let messages = state === 'empty' ? [] : [
      shout(1, 'iris', 'Welcome! Film night starts at nine.', 95, { author: staff, reactions: [{ emoji: '🎉', count: 4, mine: false }] }),
      shout(2, 'moss', 'Does anyone still seed the 1931 newsreels?', 60),
      shout(3, 'nova', 'I do, all twelve reels.', 58, { quote: { id: 'shout-2', author: { id: 'moss', username: 'moss' }, excerpt: 'Does anyone still seed the 1931 newsreels?' } }),
      shout(4, 'kelp', null, 40),
      shout(6, 'iris', 'New: Harbour Lights 1931 Restored', 25, { release: { name: 'Harbour Lights 1931 Restored', infoHash: '1'.repeat(40), uploader: { id: 'moss', username: 'moss' } } }),
      shout(5, 'a-member-with-a-long-name', 'https://example.org/' + 'a-very-long-address-'.repeat(6) + ' <b>stays text</b>', 12),
    ];
    const canWrite = state !== 'read-only';
    const channels = [
      { id: 'general', slug: 'general', name: 'General', description: 'Everything and nothing', canWrite, canReact: true },
      { id: 'news', slug: 'announcements', name: 'Announcements', description: null, canWrite: false, canReact: true },
    ];
    return (method, path, body) => {
      if (path === '/api/shoutbox/channels') return { channels, mutedUntil: state === 'muted' ? iso(now + HOUR) : null };
      if (path === '/api/shoutbox/channels/news/messages') return { version: '1', messages: [], hasMore: false, canWrite: false, canReact: true, canModerate: false };
      if (path === '/api/shoutbox/channels/general/messages') {
        if (method === 'POST') {
          const sent = body as { body: string; replyTo?: string };
          const original = messages.find((m) => m.id === sent.replyTo);
          messages.push(shout(++version + 100, 'nova', sent.body, (now - Date.now()) / 60_000, original
            ? { quote: { id: original.id, author: original.author, excerpt: original.body } } : {}));
          return { ok: true };
        }
        return { version: String(version), messages, hasMore: false, canWrite, canReact: true, canModerate: false };
      }
      const [, id, reaction] = path.match(/^\/api\/shoutbox\/messages\/([^/]+)(\/reactions)?$/) ?? [];
      if (!id) return;
      version++;
      messages = messages.map((m) => {
        if (m.id !== id) return m;
        if (!reaction) return { ...m, body: null, deleted: 'author', canDelete: false, reactions: [] };
        const { emoji } = body as { emoji: string };
        const old = m.reactions.find((r) => r.emoji === emoji);
        const count = (old?.count ?? 0) + (old?.mine ? -1 : 1);
        return { ...m, reactions: [...m.reactions.filter((r) => r !== old), ...(count ? [{ emoji, count, mine: !old?.mine }] : [])] };
      });
      return { ok: true };
    };
  };
}

// ---- Quests: a claim changes the board of this tab only
function quests(state: 'ready' | 'completed' | 'empty') {
  return (now: number, t: Translate): Api => {
    const board = previewQuests(now, t);
    let rows = state === 'empty' ? [] : board.quests.map((quest) => state === 'completed'
      ? { ...quest, progress: quest.target, complete: true, claimed: true, claimable: false } : quest);
    const answer = (more = {}) => ({ ...board, memberId: 'me', quests: rows, rewarded: false, autoClaimed: [], ...more });
    return (method, path, body) => {
      if (path === '/api/quests') return answer();
      if (path !== '/api/quests/claim' || method !== 'POST') return;
      const { questId } = body as { questId: string };
      rows = rows.map((quest) => quest.id === questId ? { ...quest, claimed: true, claimable: false } : quest);
      return answer({ claimed: true });
    };
  };
}

// ---- Launch page, then the real registration form
function launch(design: string, more: object = {}, left = 9 * DAY) {
  return (now: number): Api => {
    const endsAt = iso(now + left);
    const status = { needsSetup: false, registrationOpen: true, inviteEnabled: false, launch: { id: 'launch', title: 'The harbour opens soon', design, reservations: true, endsAt, ...more } };
    return (method, path) => {
      if (path === '/api/auth/status') return status;
      if (path === '/api/payment/info') return { enabled: false, options: [] };
      if (path === '/api/auth/pow') return { challenge: 'gallery', difficulty: 4 };
      if (path === '/api/auth/register' && method === 'POST') return { reservedUntil: endsAt };
    };
  };
}

// ---- Watchlist
function watchlist(filled: boolean) {
  return (now: number): Api => (_, path) => {
    if (path === '/api/watchlist/ids') return { torrent: {}, uploader: {} };
    if (path === '/api/watchlist') {
      const torrents = filled ? releases(now).map((row, i) => ({
        id: 'torrent-' + i, infoHash: row.hash, name: row.name, size: row.size, createdAt: row.created, isNew: i === 0,
        category: null, tags: [], uploader: { id: 'moss', username: 'moss' }, stats: { seeders: row.seeders, leechers: row.leechers, completed: 12 },
      })) : [];
      return {
        type: 'torrent', at: iso(now), torrents, uploaders: [],
        counts: { torrents: torrents.length, newTorrents: filled ? 1 : 0, uploaders: 0, newUploads: 0 },
        pagination: { page: 1, limit: 25, total: torrents.length, pages: 1 },
      };
    }
  };
}

// ---- A custom page that mixes blocks
const releases = (now: number): PageRelease[] => ['Harbour Lights 1931 Restored', 'The Long Tide 2160p', 'Newsreels, volume 12: a title long enough to wrap on a phone'].map((name, i) => ({
  hash: String(i + 1).repeat(40), name, size: (i + 1) * 2 ** 32, created: iso(now - i * DAY), category: 'Films', poster: null, banner: null, seeders: 40 - i * 13, leechers: i,
}));
const row = (n: number, type: PageBlock['type'], more: Partial<PageBlock> = {}): PageBlock =>
  ({ id: `00000000-0000-4000-8000-00000000000${n}`, type, half: false, screens: 'all', titles: {}, ...more });
const page = (now: number): PageView => {
  const rows = [
    row(1, 'releases', { titles: { en: 'Popular this week', fr: 'Populaires cette semaine' } }),
    row(2, 'countdown'),
    row(3, 'text', { half: true, titles: { en: 'About this page' }, text: { en: 'The block above this text is switched off, the next one failed.' } }),
    row(4, 'quests', { half: true }),
    row(5, 'releases', { titles: { en: 'A list with no result' } }),
    row(6, 'polls'),
  ];
  return {
    page: { slug: 'cinema', titles: { en: 'Cinema', ar: 'سينما' }, labels: {}, fallback: 'en', menu: true, audience: 'member', scene: 'neon', blocks: rows },
    lists: { [rows[0]!.id]: releases(now), [rows[4]!.id]: [] }, disabled: [rows[1]!.id], failed: [rows[3]!.id],
  };
};
const sponsor = (image: string) => (now: number): PageView => {
  const card: SponsorCard = { title: 'Harbour Film Club', alt: 'A lighthouse at night', host: 'example.org', destination: 'https://example.org/', image, endsAt: iso(now + 9 * DAY) };
  return {
    page: { slug: 'club', titles: { en: 'Film club' }, labels: {}, fallback: 'en', menu: true, audience: 'member', blocks: [row(1, 'sponsor'), row(2, 'text', { text: { en: 'The text after the sponsor.' } })] },
    lists: {}, disabled: [], failed: [], sponsor: card,
  };
};
const off = 'Switched off: the block takes no space.';

/** Every example, by plugin then state. Each has its own address: /?plugin=polls&state=voted */
export const EXAMPLES: Record<string, Record<string, Example>> = {
  shoutbox: {
    populated: { api: chat('populated') }, empty: { api: chat('empty') }, 'read-only': { api: chat('read-only') }, muted: { api: chat('muted') },
    loading: { api: () => wait }, disabled: { api: () => fail(404) }, failed: { api: () => fail() },
  },
  quests: {
    ready: { api: quests('ready') }, completed: { api: quests('completed') }, empty: { api: quests('empty') },
    loading: { api: () => wait }, failed: { api: () => fail() },
  },
  polls: {
    open: { api: blocks(film) }, voted: { api: blocks(() => { const data = film(); data.polls!.results!.mine = 1; return data; }) },
    'long question': { api: blocks(longPoll) }, 'vote fails': { api: blocks(film, true) },
    loading: { api: () => wait }, disabled: { api: blocks(() => ({})), note: off }, failed: { api: blocks(() => ({ failed: ['polls'] })) },
  },
  countdown: {
    running: { api: blocks(countdown('Freeleech weekend', 2 * DAY + 5 * HOUR)) }, 'last seconds': { api: blocks(countdown('Freeleech weekend', 8000)) },
    'long title': { api: blocks(countdown('Zusammenarbeit der gesamten Gemeinschaft zur Wiederherstellung verlorener Sammlungen', 40 * DAY)) },
    disabled: { api: blocks(() => ({})), note: off }, failed: { api: blocks(() => ({ failed: ['countdown'] })) },
  },
  guides: {
    short: { api: blocks(() => guide(GUIDE)) }, long: { api: blocks(() => guide(GUIDE.repeat(8))) },
    disabled: { api: blocks(() => ({})), note: off }, failed: { api: blocks(() => ({ failed: ['guides'] })) },
  },
  sponsor: { shown: { page: sponsor('/scenes/beacon.webp') }, 'missing image': { page: sponsor('/api/missing.webp'), note: 'Without its image, the block takes no space.' } },
  launch: {
    ...Object.fromEntries(['abyss', 'atlas', 'aurora', 'beacon', 'citadel', 'eclipse', 'ember', 'neon'].map((design) => [design, { path: '/launch', api: launch(design) }])),
    solid: { path: '/launch', api: launch('solid', { color: '#f4e9d8' }) }, gradient: { path: '/launch', api: launch('gradient') },
    'long title': { path: '/launch', api: launch('ember', { glass: true, title: 'Eine außergewöhnlich lange Ankündigung für die Wiedereröffnung unserer Bibliothek' }) },
    'missing media': { path: '/launch', api: launch('atlas', { media: `launch-${'0'.repeat(32)}.webp` }) },
    reservation: { path: '/auth/register', api: launch('neon') },
  },
  watchlist: {
    populated: { path: '/watchlist', api: watchlist(true) }, empty: { path: '/watchlist', api: watchlist(false) },
    failed: { path: '/watchlist', api: () => fail() },
  },
  page: { mixed: { page, api: blocks(film) } },
};

export const exampleOf = (plugin: string, state: string): Example | undefined =>
  Object.hasOwn(EXAMPLES, plugin) && Object.hasOwn(EXAMPLES[plugin]!, state) ? EXAMPLES[plugin]![state] : undefined;

export function stageOptions(search: string) {
  const query = new URLSearchParams(search);
  const plugin = query.get('plugin') ?? 'shoutbox';
  return {
    plugin,
    state: query.get('state') ?? Object.keys(EXAMPLES[plugin] ?? {})[0] ?? '',
    lang: query.get('lang') ?? 'en',
    theme: query.get('theme') === 'dark' ? 'dark' as const : 'light' as const,
  };
}

/** Full pages of the site open at their own address */
export const stagePath = (plugin: string, state: string) => exampleOf(plugin, state)?.path ?? '/stage';

/** What every page asks for, whatever the example */
const COMMON: Record<string, unknown> = {
  '/api/_auth/session': { user: { id: 'me', username: 'nova', isAdmin: false, isModerator: false }, id: 'gallery' },
  '/api/branding': { siteName: 'Harbour', siteLogo: '', siteLogoImage: null, siteFavicon: null, authTitle: null, authSubtitle: null, shoutboxEnabled: true },
  '/api/categories': [],
};

/** The server of one example. An unknown request is an error, never a network call */
export function createMemoryApi(plugin: string, state: string, t: Translate): Api {
  let api: Api | undefined;
  return async (method, path, body) => {
    if (method === 'GET' && Object.hasOwn(COMMON, path)) return COMMON[path];
    // Made on the first request: translations are not ready before
    api ??= exampleOf(plugin, state)?.api?.(Date.now(), t);
    const result = await api?.(method, path, body);
    if (result === undefined) throw failure(404, `Not in the gallery: ${method} ${path}`);
    return result;
  };
}
