import appearance from '../api/appearance.get';
import branding from '../api/branding.get';
import categories from '../api/categories/index.get';
import notices from '../api/notices.get';
import stats from '../api/stats/public.get';
import { readDashboard } from '../api/dashboard.get';
import { listTorrents } from '../api/torrents/index.get';
import { readTorrent } from '../api/torrents/[hash].get';
import { torrentQuerySchema } from '../utils/schemas';
import { requireAuthSession } from '../utils/adminAuth';
import { memberPluginBlocks } from '../utils/sitePlugins';
import { readPage } from '../utils/pageView';
import { pageMenu } from '../utils/sitePages';
import { pageRole } from '../../shared/utils/sitePages';

// Only these read-only handlers can serve a render directly. Each protected
// handler still calls requireAuthSession on the page's authenticated event.
// Never put a member, a response or a promise in module-level state.
export default defineEventHandler(event => {
  if (event.method !== 'GET' || event.path.startsWith('/api/') || event.path.startsWith('/_nuxt/')) return;
  const member = async () => (await requireAuthSession(event)).user;
  const slug = event.path.match(/^\/p\/([a-z0-9-]+)(?:\?|$)/)?.[1];
  const hash = event.path.match(/^\/torrents\/([0-9a-f]{40})(?:\?|$)/)?.[1];
  event.context.pageData = {
    '/api/appearance': () => appearance(event),
    '/api/branding': () => branding(event),
    '/api/categories': () => categories(event),
    '/api/notices': () => notices(event),
    '/api/stats/public': () => stats(event),
    '/api/dashboard?home=1': () => readDashboard(event, true),
    '/api/pages': async () => pageMenu(pageRole(await member())),
    '/api/plugins': async () => memberPluginBlocks((await member()).id),
    // The list as it first opens. Any filter, sort or page goes through the API
    '/api/torrents?page=1&limit=12&sortBy=uploaded&order=desc': () => listTorrents(event, () => torrentQuerySchema.parse({ limit: 12 })),
    ...(hash && { [`/api/torrents/${hash}?commentsPage=1`]: () => readTorrent(event, () => hash, 1) }),
    ...(slug && { ['/api/pages/' + slug]: () => readPage(event, slug) }),
  };
});
