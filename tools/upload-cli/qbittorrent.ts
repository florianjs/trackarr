import bencode from 'bencode';
import { setTimeout as sleep } from 'node:timers/promises';
import type { SeedPreview } from '../../shared/utils/release/crossSeed';

interface ClientTorrent {
  hash: string;
  progress: number;
  save_path: string;
  state: string;
}
interface ClientFile { name: string; size: number; progress: number }

// Only the local CLI talks to the user's WebUI. No paths, cookies or WebUI
// credentials are included in Trackarr requests, reports or saved config.
export async function connectQbit(address: string, username: string, password: string) {
  const url = new URL(address);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash ||
      !(url.protocol === 'https:' || (local && url.protocol === 'http:'))) {
    throw new Error('Use HTTPS or a loopback HTTP address for QBITTORRENT_URL');
  }
  if (!username || !password) throw new Error('Set QBITTORRENT_USERNAME and QBITTORRENT_PASSWORD');
  const base = url.href.replace(/\/+$/, '') + '/api/v2/';
  const headers: Record<string, string> = { Referer: url.href, Origin: url.origin };
  async function request(path: string, body?: FormData | URLSearchParams) {
    const response = await fetch(base + path, {
      method: body ? 'POST' : 'GET', body, headers, redirect: 'error', signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error('qBittorrent HTTP ' + response.status);
    return response;
  }
  const login = await request('auth/login', new URLSearchParams({ username, password }));
  const cookie = login.headers.get('set-cookie')?.split(';')[0];
  if (!cookie || (await login.text()).trim() === 'Fails.') throw new Error('qBittorrent login failed');
  headers.Cookie = cookie;
  const version = await (await request('app/version')).text();
  if (!/^v?5\./.test(version.trim())) throw new Error('This importer requires qBittorrent 5');
  const list = async (hashes: string): Promise<ClientTorrent[]> =>
    (await request('torrents/info?hashes=' + encodeURIComponent(hashes))).json();

  async function checkFiles(hash: string, original: SeedPreview, torrent: Uint8Array) {
    // A client may report 100% with skipped files, or have renamed files.
    const files: ClientFile[] = await (await request('torrents/files?hash=' + hash)).json();
    const { info } = bencode.decode(torrent);
    if (info.private !== 1) throw new Error('Expected a private torrent');
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    const expected = new Map<string, number>();
    // Alignment padding (BEP 47) has no real file. Most client versions hide it.
    const padding = new Set<string>();
    if (info.files) {
      for (const file of info.files) {
        const path = file.path.map((part: Uint8Array) => decoder.decode(part)).join('/');
        if (file.attr && decoder.decode(file.attr).includes('p')) padding.add(original.name + '/' + path);
        else expected.set(original.name + '/' + path, file.length);
      }
    } else expected.set(original.name, original.size);
    for (const file of files) {
      const path = file.name.replaceAll('\\', '/');
      if (padding.has(path)) continue;
      if (file.progress !== 1 || expected.get(path) !== file.size) {
        throw new Error('Incomplete file or different folder layout in qBittorrent');
      }
      expected.delete(path);
    }
    if (expected.size) throw new Error('Missing files in qBittorrent');
  }

  async function singleTracker(hash: string) {
    const entries: { tier: number; url: string }[] = await (await request('torrents/trackers?hash=' + hash)).json();
    // Negative tiers are the client's DHT, PeX and LSD pseudo-trackers.
    const real = entries.filter(t => !(t.tier < 0 && t.url.startsWith('**')));
    return real.length === 1 ? real[0]!.url : undefined;
  }

  return {
    async hasTarget(hash: string) {
      return (await list(hash)).some(task => task.hash === hash);
    },
    // Read-only intake for the optional local preservation agent. Never
    // follow a path supplied by the WebUI outside the approved library.
    async completed(original: SeedPreview, torrent: Uint8Array, library: string) {
      const tasks = await list(original.original);
      const task = tasks[0];
      if (tasks.length !== 1 || task?.hash !== original.original || task.progress !== 1 ||
          task.save_path.replace(/\/+$/, '') !== library) throw new Error('No matching complete task');
      await checkFiles(task.hash, original, torrent);
    },
    async inspect(original: SeedPreview, hash: string, torrent: Uint8Array, from: string, announce: string) {
      const current = await list(hash === original.original ? hash : original.original + '|' + hash);
      const target = current.find(t => t.hash === hash);
      const task = target ?? current.find(t => t.hash === original.original);
      if (!task?.save_path) return { action: 'no-task' } as const;
      if (task.progress !== 1) return { action: 'incomplete' } as const;
      const previous = await singleTracker(task.hash);
      if (!previous || !URL.canParse(previous)) return { action: 'manual' } as const;
      if (target && previous === announce) return { action: 'already-present' } as const;
      if (!['stoppedUP', 'pausedUP'].includes(task.state)) return { action: 'stop-first' } as const;
      const old = new URL(previous);
      const next = new URL(announce);
      const rotate = target && old.origin === next.origin && old.pathname === next.pathname && old.searchParams.has('passkey');
      if (!rotate && (old.origin !== from || (target && hash !== original.original))) {
        return { action: 'manual' } as const;
      }
      try { await checkFiles(task.hash, original, torrent); }
      catch { return { action: 'check-files' } as const; }
      return { action: rotate ? 'rotate' : target ? 'replace' : 'add', previous, savePath: task.save_path } as const;
    },
    async replace(hash: string, previous: string, announce: string) {
      // Ask for the check first. If this run stops after the edit, the next
      // preview reports the task as done and would never request it.
      await request('torrents/recheck', new URLSearchParams({ hashes: hash }));
      // 5.1.0 requires origUrl, newer WebUI versions use url. One request,
      // no blind retry of a mutation if the response gets lost.
      await request('torrents/editTracker', new URLSearchParams({ hash, origUrl: previous, url: previous, newUrl: announce }));
      // libtorrent can expose the previous tracker briefly after a successful edit.
      for (let attempt = 0; attempt < 10; attempt++) {
        if (await singleTracker(hash) === announce) return;
        await sleep(250);
      }
      throw new Error('Unconfirmed edit');
    },
    async close() { await request('auth/logout', new URLSearchParams()); },
    // The caller has already checked the target hash and content fingerprint.
    async add(original: SeedPreview, hash: string, torrent: Uint8Array, expectedPath?: string) {
      if (hash === original.original) throw new Error('Expected an independent swarm');
      const current = await list(original.original + '|' + hash);
      if (current.some(t => t.hash === hash)) return 'already-present';
      const source = current.find(t => t.hash === original.original);
      if (!source?.save_path || source.progress !== 1 || /error|missing|checking|moving/i.test(source.state)) {
        throw new Error('Original torrent missing, incomplete or busy in qBittorrent');
      }
      if (expectedPath && (source.save_path !== expectedPath || !['stoppedUP', 'pausedUP'].includes(source.state))) {
        throw new Error('Source changed');
      }
      await checkFiles(original.original, original, torrent);

      const form = new FormData();
      form.append('torrents', new Blob([torrent as Uint8Array<ArrayBuffer>], { type: 'application/x-bittorrent' }), hash + '.torrent');
      for (const [k, v] of Object.entries({
        savepath: source.save_path, autoTMM: 'false', useDownloadPath: 'false', contentLayout: 'Original',
        stopped: 'true', stopCondition: 'FilesChecked', skip_checking: 'false', seedMode: 'false',
      })) form.append(k, v);
      const added = await request('torrents/add', form);
      if ((await added.text()).trim() === 'Fails.') throw new Error('qBittorrent refused this torrent');
      for (let i = 0; i < 10; i++) {
        await sleep(250);
        const target = (await list(hash)).find(t => t.hash === hash);
        if (!target) continue;
        if (target.save_path !== source.save_path) throw new Error('Unexpected save folder. Check qBittorrent.');
        await request('torrents/recheck', new URLSearchParams({ hashes: hash }));
        return 'recheck-requested';
      }
      throw new Error('Addition unconfirmed. Check qBittorrent.');
    },
  };
}
