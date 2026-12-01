// Mixed load for one tier: announces, open browser tabs, logins, Torznab.
// Every scenario is optional (rate or VUs at 0 = off). Web traffic replays what
// a real browser sends (recorded with record-traffic.mjs, see recorded-traffic.txt).
import http from 'k6/http';
import exec from 'k6/execution';
import crypto from 'k6/crypto';
import { sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

const E = __ENV;
const USERS = Number(E.USERS);
const TORRENTS = Number(E.TORRENTS || USERS * 2);
const PPU = Number(E.PPU || 20);
const PEERS = USERS * PPU;
const WEB = E.WEB_URL || 'https://trackarr.localhost';
const TRACKER = E.TRACKER_URL || 'https://announce.trackarr.localhost';
const DURATION = E.DURATION || '300s';
const VERIFIER = E.VERIFIER;
const T0 = 1796000000;

const ANN_RATE = Number(E.ANN_RATE || 0);
const WEB_VUS = Number(E.WEB_VUS || 0);
const WEB_RAMP = E.WEB_RAMP || '60s';
// "200:60s,400:60s": capacity ramp instead of a plateau
const WEB_STAGES = E.WEB_STAGES || '';
const ANN_STAGES = E.ANN_STAGES || '';
const LOGIN_PER_MIN = Number(E.LOGIN_PER_MIN || 0);
const LOGIN_STAGES = E.LOGIN_STAGES || '';
const TORZNAB_PER_MIN = Number(E.TORZNAB_PER_MIN || 0);
const THINK_MIN = Number(E.THINK_MIN || 20);
const THINK_MAX = Number(E.THINK_MAX || 40);
// Share of the think time spent on a page that shows the shoutbox (polls every 4 s)
const SHOUT_SHARE = Number(E.SHOUT_SHARE || 0.4);
// SHOUT_PUSH=1: tabs keep an event stream instead of polling (what the page
// does since the shoutbox pushes its changes)
const SHOUT_PUSH = E.SHOUT_PUSH === '1';
// Messages posted in the first channel, per minute, by a few members
const SHOUT_POST_PER_MIN = Number(E.SHOUT_POST_PER_MIN || 0);
const POST_PERIOD_MS = SHOUT_POST_PER_MIN > 0 ? 60000 / SHOUT_POST_PER_MIN : 0;

// Nothing is measured during the warm-up (tabs opening, first logins)
const WARMUP_MS = Number(E.WARMUP || 0) * 1000;
const measuring = () => Date.now() - exec.scenario.startTime >= WARMUP_MS;
// A tab is closed and reopened (full page load) every N clicks
const SESSION_CLICKS = Number(E.SESSION_CLICKS || 10);

// Capacity ramps: one sub-metric per step of STEP_S seconds
const STEP_S = Number(E.STEP_S || 0);
const STEPS = Number(E.STEPS || 0);
const stepTag = () => (STEP_S ? { step: String(Math.floor((Date.now() - exec.scenario.startTime) / 1000 / STEP_S)) } : {});

const stages = (spec) =>
  spec.split(',').map((s) => {
    const [target, duration] = s.split(':');
    return { target: Number(target), duration };
  });

const scenarios = {};
if (ANN_RATE > 0 || ANN_STAGES) {
  scenarios.announce = ANN_STAGES
    ? { executor: 'ramping-arrival-rate', exec: 'announce', startRate: stages(ANN_STAGES)[0].target, timeUnit: '1s', preAllocatedVUs: 1000, maxVUs: 8000, stages: stages(ANN_STAGES) }
    : { executor: 'constant-arrival-rate', exec: 'announce', rate: Math.max(1, Math.round(ANN_RATE * 60)), timeUnit: '1m', duration: DURATION, preAllocatedVUs: Math.min(1500, Math.max(10, Math.ceil(ANN_RATE))), maxVUs: 6000 };
}
if (WEB_VUS > 0 || WEB_STAGES) {
  scenarios.web = {
    executor: 'ramping-vus',
    exec: 'web',
    startVUs: 0,
    gracefulRampDown: '5s',
    gracefulStop: '10s',
    // DURATION is the whole run for every scenario: the ramp is part of it
    stages: WEB_STAGES ? stages(WEB_STAGES) : [{ target: WEB_VUS, duration: WEB_RAMP }, { target: WEB_VUS, duration: `${Math.max(1, parseInt(DURATION, 10) - parseInt(WEB_RAMP, 10))}s` }],
  };
}
if (LOGIN_PER_MIN > 0 || LOGIN_STAGES) {
  scenarios.login = LOGIN_STAGES
    ? { executor: 'ramping-arrival-rate', exec: 'login', startRate: stages(LOGIN_STAGES)[0].target, timeUnit: '1s', preAllocatedVUs: 200, maxVUs: 3000, stages: stages(LOGIN_STAGES) }
    : { executor: 'constant-arrival-rate', exec: 'login', rate: Math.max(1, Math.round(LOGIN_PER_MIN)), timeUnit: '1m', duration: DURATION, preAllocatedVUs: 20, maxVUs: 2000 };
}
if (SHOUT_POST_PER_MIN > 0) {
  scenarios.shout_post = { executor: 'constant-arrival-rate', exec: 'shoutPost', rate: Math.max(1, Math.round(SHOUT_POST_PER_MIN)), timeUnit: '1m', duration: DURATION, preAllocatedVUs: 3, maxVUs: 20 };
}
if (TORZNAB_PER_MIN > 0) {
  scenarios.torznab = { executor: 'constant-arrival-rate', exec: 'torznab', rate: Math.max(1, Math.round(TORZNAB_PER_MIN)), timeUnit: '1m', duration: DURATION, preAllocatedVUs: 20, maxVUs: 1000 };
}

// EP_STATS=1: latency of every endpoint, to find the expensive ones
const ENDPOINTS = ['ssr_home', 'api_session', 'api_auth_status', 'api_shout_channels', 'api_shout_messages', 'api_branding', 'api_dashboard', 'api_stats_public', 'api_categories', 'api_freeleech', 'api_description_policy', 'api_bonus_me', 'api_unread', 'api_torrents_list', 'api_torrents_list_deep', 'api_torrent_detail', 'api_torrent_download', 'api_torrents_search', 'api_forum_categories', 'api_forum_category', 'api_forum_topic', 'api_messages', 'api_bounties', 'api_user', 'api_user_uploads', 'poll_shoutbox', 'poll_unread', 'auth_challenge', 'auth_login'];
const thresholds = {};
if (E.EP_STATS) for (const name of ENDPOINTS) thresholds[`http_req_duration{name:${name}}`] = ['max>=0'];
for (let i = 0; i < STEPS; i++) {
  for (const m of ['web_req_ms', 'announce_ms', 'login_total']) thresholds[`${m}{step:${i}}`] = ['max>=0'];
  for (const m of ['web_ok', 'announce_ok', 'login_ok']) thresholds[`${m}{step:${i}}`] = ['rate>=0'];
}

export const options = {
  scenarios,
  thresholds,
  insecureSkipTLSVerify: true,
  // A tab keeps its session cookie from one click to the next
  noCookiesReset: true,
  hosts: E.CADDY_IP ? { 'announce.trackarr.localhost': E.CADDY_IP, 'trackarr.localhost': E.CADDY_IP } : {},
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max', 'count'],
  // Responses are parsed only where a page needs them
  discardResponseBodies: false,
};

// ---------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------
const JOURNEYS = ['home_full_load', 'nav_torrents', 'torrents_page_2', 'torrent_detail', 'torrent_download', 'search', 'forum', 'shoutbox', 'messages', 'bounties', 'profile', 'nav_home'];
const journeyMs = {};
for (const j of JOURNEYS) journeyMs[j] = new Trend(`page_${j}`, true);
const ssrMs = new Trend('ssr_home_document', true);
const pollMs = new Trend('poll_shoutbox', true);
const streamsOpened = new Counter('shout_streams_opened');
const streamsRefused = new Counter('shout_streams_refused');
const shoutsPosted = new Counter('shout_messages_posted');
const webMs = new Trend('web_req_ms', true);
const unreadMs = new Trend('poll_unread', true);
const loginMs = new Trend('login_total', true);
const announceMs = new Trend('announce_ms', true);
const torznabMs = new Trend('torznab_ms', true);
const webOk = new Rate('web_ok');
const announceOk = new Rate('announce_ok');
const loginOk = new Rate('login_ok');
const torznabOk = new Rate('torznab_ok');
const errors = new Counter('errors_by_status');
const webRequests = new Counter('web_requests');

// ---------------------------------------------------------------------------
// Deterministic data (same formulas as seed.sql)
// ---------------------------------------------------------------------------
const md5 = (s) => crypto.md5(s, 'hex');
const hex8 = (s) => parseInt(md5(s).slice(0, 8), 16) / 4294967296;
const luuid = (s) => {
  const h = md5(s);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const ipOf = (user) => `10.${(user >> 16) & 255}.${(user >> 8) & 255}.${user & 255}`;
const infoHash = (torrent) => md5(`t${torrent}`) + md5(`x${torrent}`).slice(0, 8);
const binary = (hex) => hex.replace(/../g, '%$&');
const rand = (n) => Math.floor(Math.random() * n);
const WORDS = ['dark', 'river', 'silent', 'empire', 'winter', 'shadow', 'signal', 'garden', 'iron', 'echo', 'storm', 'legacy'];

// ---------------------------------------------------------------------------
// Announces
// ---------------------------------------------------------------------------
export function announce() {
  const index = exec.scenario.iterationInTest % PEERS;
  const user = Math.floor(index / PPU) + 1;
  const r = hex8(`s:${user}:${index % PPU}`);
  const torrent = ((Math.floor(TORRENTS * r * r * r) + (index % PPU)) % TORRENTS) + 1;
  const seeder = hex8(`r:${index}`) < 0.9;
  const moved = Math.max(0, Math.floor(Date.now() / 1000) - T0) * 20000;
  const res = http.get(
    `${TRACKER}/announce?passkey=${md5(`pk${user}`)}&info_hash=${binary(infoHash(torrent))}` +
      `&peer_id=-LT0001-${String(index).padStart(12, '0')}&port=${20000 + (index % 40000)}` +
      `&uploaded=${seeder ? moved : 0}&downloaded=${seeder ? 0 : moved}&left=${seeder ? 0 : 500000000}&compact=1&numwant=50`,
    { headers: { 'X-Test-Client': ipOf(user), 'User-Agent': 'qBittorrent/5.0.2' }, tags: { name: 'announce' } }
  );
  const ok = res.status === 200 && !(res.body && res.body.indexOf('failure reason') !== -1);
  if (!measuring()) return;
  announceOk.add(ok, stepTag());
  announceMs.add(res.timings.duration, stepTag());
  if (!ok) {
    errors.add(1, { where: 'announce', status: String(res.status) });
    if (E.DEBUG && Math.random() < Number(E.DEBUG)) console.log(`ERR announce ${res.status} :: ${String(res.body).slice(0, 80)}`);
  }
}

// ---------------------------------------------------------------------------
// Web
// ---------------------------------------------------------------------------
const headersFor = (user) => ({
  'X-Test-Client': ipOf(user),
  'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36',
  Accept: 'application/json',
});

function record(res, where) {
  if (!measuring()) return;
  const list = Array.isArray(res) ? res : [res];
  for (const r of list) {
    webRequests.add(1);
    const ok = r.status >= 200 && r.status < 400;
    webOk.add(ok, stepTag());
    webMs.add(r.timings.duration, stepTag());
    if (!ok) {
      errors.add(1, { where, status: String(r.status) });
      if (E.DEBUG && Math.random() < Number(E.DEBUG)) console.log(`ERR ${r.status} ${r.request.method} ${r.url.replace(WEB, '').slice(0, 70)} :: ${String(r.body).slice(0, 90)}`);
    }
  }
}

function signIn(user, headers) {
  const start = Date.now();
  const username = `load_u${user}`;
  const challenge = http.get(`${WEB}/api/auth/challenge?username=${username}`, { headers, tags: { name: 'auth_challenge' } });
  if (challenge.status !== 200) {
    loginOk.add(false);
    errors.add(1, { where: 'challenge', status: String(challenge.status) });
    return false;
  }
  const res = http.post(
    `${WEB}/api/auth/login`,
    JSON.stringify({ username, challenge: challenge.json('challenge'), verifier: VERIFIER }),
    { headers: { ...headers, 'Content-Type': 'application/json', Origin: WEB }, tags: { name: 'auth_login' } }
  );
  const ok = res.status === 200;
  if (measuring()) {
    loginOk.add(ok, stepTag());
    loginMs.add(Date.now() - start, stepTag());
    if (!ok) errors.add(1, { where: 'login', status: String(res.status) });
  }
  return ok;
}

// Per VU (each VU has its own JS runtime)
let me = 0;
let signedIn = false;
let firstLoad = true;
let channel = null;
let channelVersion = null;
let lastUnread = 0;
let clicks = 0;

const get = (path, headers, name) => ({ method: 'GET', url: `${WEB}${path}`, params: { headers, tags: { name } } });

function page(name, requests, headers) {
  const start = Date.now();
  const responses = http.batch(requests);
  if (measuring()) journeyMs[name].add(Date.now() - start);
  record(responses, name);
  return responses;
}

function loadShoutbox(headers, responses, channelsIndex, messagesIndex) {
  try {
    if (channelsIndex >= 0 && responses[channelsIndex].status === 200) {
      channel = responses[channelsIndex].json('channels.0.id') || channel;
    }
    if (messagesIndex >= 0 && responses[messagesIndex].status === 200) {
      channelVersion = responses[messagesIndex].json('version');
    }
  } catch (_) {
    /* body not JSON: counted as an error by record() */
  }
}

const common = (h) => [get('/api/messages/unread', h, 'api_unread')];

// What the browser keeps for a minute instead of asking again: the auth status
// (and the session refreshed with it), and the data shared by the components
// (categories, description policy)
let statusAt = 0;
let sharedAt = 0;
function minuteCalls(h) {
  const calls = [];
  const now = Date.now();
  if (now - statusAt > 60000) {
    statusAt = now;
    calls.push(get('/api/auth/status', h, 'api_auth_status'), get('/api/_auth/session', h, 'api_session'));
  }
  if (now - sharedAt > 60000) {
    sharedAt = now;
    calls.push(get('/api/categories', h, 'api_categories'), get('/api/description-policy', h, 'api_description_policy'));
  }
  return calls;
}

const journeys = {
  // New tab or reload: the page is rendered by the server, then the browser
  // asks for what only it shows
  home_full_load(h) {
    const doc = http.get(`${WEB}/`, { headers: { ...h, Accept: 'text/html' }, tags: { name: 'ssr_home' } });
    if (measuring()) ssrMs.add(doc.timings.duration);
    record(doc, 'ssr_home');
    // The server read the auth status while rendering
    statusAt = Date.now();
    const r = page('home_full_load', [
      get('/api/shoutbox/channels', h, 'api_shout_channels'),
      get('/api/description-policy', h, 'api_description_policy'),
      get('/api/bonus/me', h, 'api_bonus_me'),
      get('/api/freeleech', h, 'api_freeleech'),
      get('/api/messages/unread', h, 'api_unread'),
    ], h);
    loadShoutbox(h, r, 0, -1);
    if (channel) {
      const m = http.get(`${WEB}/api/shoutbox/channels/${channel}/messages`, { headers: h, tags: { name: 'api_shout_messages' } });
      record(m, 'shout_messages');
      if (m.status === 200) channelVersion = m.json('version');
    }
    return true;
  },
  nav_home(h) {
    const r = page('nav_home', [
      get('/api/shoutbox/channels', h, 'api_shout_channels'),
      get('/api/dashboard', h, 'api_dashboard'),
      get('/api/stats/public', h, 'api_stats_public'),
      ...common(h),
      ...minuteCalls(h),
    ], h);
    loadShoutbox(h, r, 0, -1);
    return true;
  },
  nav_torrents(h) {
    page('nav_torrents', [
      get('/api/torrents?page=1&limit=25&sortBy=uploaded&order=desc', h, 'api_torrents_list'),
      ...common(h),
      ...minuteCalls(h),
    ], h);
    return false;
  },
  torrents_page_2(h) {
    const pages = Math.max(1, Math.min(200, Math.ceil(TORRENTS / 25)));
    page('torrents_page_2', [get(`/api/torrents?page=${2 + rand(pages)}&limit=25&sortBy=uploaded&order=desc`, h, 'api_torrents_list_deep')], h);
    return false;
  },
  torrent_detail(h) {
    page('torrent_detail', [
      get(`/api/torrents/${infoHash(1 + rand(TORRENTS))}`, h, 'api_torrent_detail'),
      ...common(h),
      ...minuteCalls(h),
    ], h);
    return false;
  },
  torrent_download(h) {
    page('torrent_download', [get(`/api/torrents/${infoHash(1 + rand(TORRENTS))}/download`, h, 'api_torrent_download')], h);
    return false;
  },
  search(h) {
    const q = `${WORDS[rand(WORDS.length)]}+${WORDS[rand(WORDS.length)]}`;
    page('search', [
      get(`/api/torrents?page=1&limit=25&sortBy=uploaded&order=desc&search=${q}`, h, 'api_torrents_search'),
      ...common(h),
      ...minuteCalls(h),
    ], h);
    return false;
  },
  forum(h) {
    page('forum', [get('/api/forum/categories', h, 'api_forum_categories'), ...common(h), ...minuteCalls(h)], h);
    sleep(1 + Math.random() * 2);
    page('forum', [get(`/api/forum/categories/${luuid(`fc${1 + rand(5)}`)}?page=1`, h, 'api_forum_category'), ...common(h)], h);
    sleep(1 + Math.random() * 2);
    const topic = 5 * (1 + rand(Math.max(1, Math.floor(USERS / 5))));
    page('forum', [get(`/api/forum/topics/${luuid(`ft${topic}`)}?page=1`, h, 'api_forum_topic'), ...common(h)], h);
    return false;
  },
  shoutbox(h) {
    const r = page('shoutbox', [get('/api/shoutbox/channels', h, 'api_shout_channels'), ...common(h), ...minuteCalls(h)], h);
    loadShoutbox(h, r, 0, -1);
    return true;
  },
  messages(h) {
    page('messages', [get('/api/messages', h, 'api_messages'), ...common(h), ...minuteCalls(h)], h);
    return false;
  },
  bounties(h) {
    page('bounties', [get('/api/bounties?status=open&q', h, 'api_bounties'), get('/api/bonus/me', h, 'api_bonus_me'), get('/api/categories', h, 'api_categories'), ...common(h), ...minuteCalls(h)], h);
    return false;
  },
  profile(h) {
    const id = luuid(`u${1 + rand(USERS)}`);
    page('profile', [get(`/api/users/${id}`, h, 'api_user'), get(`/api/users/${id}/uploads?page=1&limit=10`, h, 'api_user_uploads'), ...common(h), ...minuteCalls(h)], h);
    return false;
  },
};

// Weighted in-app navigation after the first full load
const MIX = [
  ['nav_torrents', 26], ['torrent_detail', 20], ['nav_home', 12], ['torrents_page_2', 8], ['search', 10],
  ['forum', 8], ['shoutbox', 4], ['profile', 4], ['torrent_download', 4], ['messages', 2], ['bounties', 2],
];
const MIX_TOTAL = MIX.reduce((sum, [, weight]) => sum + weight, 0);
function pick() {
  let n = Math.random() * MIX_TOTAL;
  for (const [name, weight] of MIX) {
    n -= weight;
    if (n < 0) return name;
  }
  return MIX[0][0];
}

// One refresh of the feed, as the page does after an event or on a poll
function refreshFeed(h) {
  const v = channelVersion === null || channelVersion === undefined ? '' : `?v=${channelVersion}`;
  const res = http.get(`${WEB}/api/shoutbox/channels/${channel}/messages${v}`, { headers: h, tags: { name: 'poll_shoutbox' } });
  if (measuring()) pollMs.add(res.timings.duration);
  record(res, 'poll_shoutbox');
  if (res.status === 200) {
    try {
      channelVersion = res.json('version');
    } catch (_) {
      /* ignore */
    }
  }
}

function pollUnread(h) {
  if (Date.now() - lastUnread <= 60000) return;
  lastUnread = Date.now();
  const res = http.get(`${WEB}/api/messages/unread`, { headers: h, tags: { name: 'poll_unread' } });
  if (measuring()) unreadMs.add(res.timings.duration);
  record(res, 'poll_unread');
}

// The tab keeps its event stream open and refreshes the feed after each
// message posted. k6 cannot read a stream as it comes: the request is held
// until the next message is due, then given up (a new stream each time, more
// often than a browser, which keeps the same one for minutes)
function thinkWithStream(h, until) {
  let lastFeed = Date.now();
  while (Date.now() < until) {
    const now = Date.now();
    // The page waits up to 2 s at random after an event before it refreshes
    const nextPost = POST_PERIOD_MS ? (Math.floor(now / POST_PERIOD_MS) + 1) * POST_PERIOD_MS + 400 + Math.random() * 2000 : Infinity;
    const wake = Math.min(until, nextPost, lastFeed + 60000, lastUnread + 60000);
    const res = http.get(`${WEB}/api/shoutbox/stream`, {
      headers: { ...h, Accept: 'text/event-stream' },
      timeout: `${Math.max(250, wake - now)}ms`,
      tags: { name: 'shout_stream' },
    });
    if (measuring()) streamsOpened.add(1);
    if (res.status !== 0 && res.status !== 200) {
      // Refused (too many streams for this member): the page falls back to polling
      if (measuring()) streamsRefused.add(1);
      sleep(4);
      refreshFeed(h);
      lastFeed = Date.now();
    } else if (Date.now() >= nextPost || Date.now() - lastFeed >= 60000) {
      refreshFeed(h);
      lastFeed = Date.now();
    }
    pollUnread(h);
  }
}

// The tab stays on the page: shoutbox poll every 4 s where it is shown, unread every 60 s
function think(h, shoutboxVisible) {
  const until = Date.now() + (THINK_MIN + Math.random() * (THINK_MAX - THINK_MIN)) * 1000;
  // Where the tab rests is independent of the last click: SHOUT_SHARE of the
  // open tabs sit on a page that shows the shoutbox (home is the landing page)
  // SHOUT_POLL=0: what the load would be without the shoutbox polling
  const polling = E.SHOUT_POLL !== '0' && Boolean(channel) && (shoutboxVisible || Math.random() < SHOUT_SHARE);
  if (polling && SHOUT_PUSH) {
    thinkWithStream(h, until);
    return;
  }
  while (Date.now() < until) {
    sleep(polling ? 4 : Math.min(10, Math.max(0.5, (until - Date.now()) / 1000)));
    if (polling) refreshFeed(h);
    pollUnread(h);
  }
}

export function web() {
  if (!me) me = 1 + ((exec.vu.idInTest * 7919) % USERS);
  const h = headersFor(me);
  if (!signedIn) {
    // Tabs open over the ramp, not all at the same instant
    sleep(Math.random() * 3);
    clicks = rand(SESSION_CLICKS);
    signedIn = signIn(me, h);
    if (!signedIn) {
      sleep(10);
      return;
    }
  }
  let name = pick();
  clicks += 1;
  if (firstLoad || clicks % SESSION_CLICKS === 0) {
    name = 'home_full_load';
    firstLoad = false;
  }
  const shoutboxVisible = journeys[name](h);
  think(h, shoutboxVisible);
}

// ---------------------------------------------------------------------------
// Logins (burst after an update that signs everyone out) and Torznab
// ---------------------------------------------------------------------------
export function login() {
  const user = 1 + (exec.scenario.iterationInTest * 31 + 17) % USERS;
  const jar = http.cookieJar();
  signIn(user, headersFor(user));
  jar.clear(WEB);
}

// A few members chatting: their messages are what the other tabs must see
let poster = 0;
let posterChannel = null;
export function shoutPost() {
  if (!poster) {
    poster = 1 + ((exec.vu.idInTest * 104729) % USERS);
    if (!signIn(poster, headersFor(poster))) {
      poster = 0;
      return;
    }
    const channels = http.get(`${WEB}/api/shoutbox/channels`, { headers: headersFor(poster), tags: { name: 'api_shout_channels' } });
    posterChannel = channels.status === 200 ? channels.json('channels.0.id') : null;
  }
  if (!posterChannel) return;
  const res = http.post(
    `${WEB}/api/shoutbox/channels/${posterChannel}/messages`,
    JSON.stringify({ body: `load ${exec.scenario.iterationInTest}` }),
    { headers: { ...headersFor(poster), 'Content-Type': 'application/json', Origin: WEB }, tags: { name: 'shout_post' } }
  );
  if (measuring() && res.status >= 200 && res.status < 300) shoutsPosted.add(1);
  else if (measuring()) errors.add(1, { where: 'shout_post', status: String(res.status) });
}

export function torznab() {
  const user = 1 + rand(USERS);
  const key = `tk_${md5(`ak${user}`)}${md5(`ak2${user}`).slice(0, 8)}`;
  // *arr: mostly the RSS sync (latest releases), sometimes a search
  const query = Math.random() < 0.8 ? 't=search&limit=100' : `t=tvsearch&q=${WORDS[rand(WORDS.length)]}&season=${1 + rand(9)}&ep=${1 + rand(20)}`;
  const res = http.get(`${WEB}/api/torznab/api?${query}&apikey=${key}`, {
    headers: { 'X-Test-Client': ipOf(user), 'User-Agent': 'Prowlarr/2.0.5 (alpine 3.22)' },
    tags: { name: 'torznab' },
  });
  const ok = res.status === 200 && res.body && res.body.indexOf('<error') === -1;
  if (!measuring()) return;
  torznabOk.add(ok);
  torznabMs.add(res.timings.duration);
  if (!ok) errors.add(1, { where: 'torznab', status: String(res.status) });
}

// ---------------------------------------------------------------------------
// Compact summary (one JSON per run)
// ---------------------------------------------------------------------------
export function handleSummary(data) {
  const out = {};
  for (const [name, metric] of Object.entries(data.metrics)) {
    if (/^(page_|poll_|ssr_|shout_|login_|announce_|torznab_|web_|errors_|http_reqs$|http_req_duration$|http_req_failed$|iterations$|vus_max$|dropped_iterations$|data_received$)/.test(name)) {
      out[name] = metric.values;
    }
  }
  const lines = Object.entries(out)
    .filter(([, v]) => v['p(95)'] !== undefined)
    .map(([k, v]) => `${k.padEnd(26)} n=${String(v.count ?? '').padStart(8)} med=${v.med.toFixed(1).padStart(8)} p95=${v['p(95)'].toFixed(1).padStart(8)} p99=${v['p(99)'].toFixed(1).padStart(8)} max=${v.max.toFixed(0).padStart(7)}`);
  const rates = Object.entries(out)
    .filter(([, v]) => v.rate !== undefined && v.passes !== undefined)
    .map(([k, v]) => `${k.padEnd(26)} ok=${(v.rate * 100).toFixed(2)}% (${v.fails} failed of ${v.passes + v.fails})`);
  const steps = [];
  for (let i = 0; i < STEPS; i++) {
    const parts = [`step ${i}`];
    for (const m of ['web_req_ms', 'announce_ms', 'login_total']) {
      const v = data.metrics[`${m}{step:${i}}`];
      if (v && v.values.count) parts.push(`${m} n=${v.values.count} med=${v.values.med.toFixed(1)} p95=${v.values['p(95)'].toFixed(1)} p99=${v.values['p(99)'].toFixed(1)}`);
    }
    for (const m of ['web_ok', 'announce_ok', 'login_ok']) {
      const v = data.metrics[`${m}{step:${i}}`];
      if (v && v.values.passes + v.values.fails) parts.push(`${m}=${(v.values.rate * 100).toFixed(2)}%`);
    }
    steps.push(parts.join(' | '));
  }
  const endpoints = [];
  if (E.EP_STATS) {
    for (const name of ENDPOINTS) {
      const v = data.metrics[`http_req_duration{name:${name}}`];
      if (v && v.values.count) endpoints.push([name, v.values]);
    }
    endpoints.sort((a, b) => b[1].count * b[1].avg - a[1].count * a[1].avg);
  }
  const endpointLines = endpoints.map(([name, v]) => `EP ${name.padEnd(24)} n=${String(v.count).padStart(6)} avg=${v.avg.toFixed(1).padStart(8)} med=${v.med.toFixed(1).padStart(7)} p95=${v['p(95)'].toFixed(1).padStart(8)} share=${(v.count * v.avg / 1000).toFixed(0)}s`);
  for (const name of ['shout_streams_opened', 'shout_streams_refused', 'shout_messages_posted']) {
    if (out[name]) rates.push(`${name.padEnd(26)} ${out[name].count}`);
  }
  const extra = [`http_reqs ${out.http_reqs ? out.http_reqs.count : 0} (${out.http_reqs ? out.http_reqs.rate.toFixed(1) : 0}/s)`, `dropped_iterations ${out.dropped_iterations ? out.dropped_iterations.count : 0}`, `errors ${out.errors_by_status ? out.errors_by_status.count : 0}`];
  const result = { stdout: `${[...lines, ...rates, ...extra, ...steps, ...endpointLines].join('\n')}\n` };
  if (E.OUT) result[E.OUT] = JSON.stringify(out, null, 1);
  return result;
}
