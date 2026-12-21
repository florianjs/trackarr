import appearance from '../api/appearance.get';
import branding from '../api/branding.get';
import categories from '../api/categories/index.get';
import notices from '../api/notices.get';
import stats from '../api/stats/public.get';
import { readDashboard } from '../api/dashboard.get';

// Only these read-only handlers can serve a render directly. Each protected
// handler still calls requireAuthSession on the page's authenticated event.
// Never put a member, a response or a promise in module-level state.
export default defineEventHandler(event => {
  if (event.method !== 'GET' || event.path.startsWith('/api/') || event.path.startsWith('/_nuxt/')) return;
  event.context.pageData = {
    '/api/appearance': () => appearance(event),
    '/api/branding': () => branding(event),
    '/api/categories': () => categories(event),
    '/api/notices': () => notices(event),
    '/api/stats/public': () => stats(event),
    '/api/dashboard?home=1': () => readDashboard(event, true),
  };
});
