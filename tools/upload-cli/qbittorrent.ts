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

  return {
    async close() { await request('auth/logout', new URLSearchParams()); },
    // The caller has already checked the target hash and content fingerprint.
    async add(original: SeedPreview, hash: string, torrent: Uint8Array) {
      if (hash === original.original) throw new Error('Expected an independent swarm');
      const current = await list(original.original + '|' + hash);
      if (current.some(t => t.hash === hash)) return 'already-present';
      const source = current.find(t => t.hash === original.original);
      if (!source?.save_path || source.progress !== 1 || /error|missing|checking|moving/i.test(source.state)) {
        throw new Error('Original torrent missing, incomplete or busy in qBittorrent');
      }
      // A client may report 100% with skipped files, or have renamed files.
      const files: ClientFile[] = await (await request('torrents/files?hash=' + original.original)).json();
      const { info } = bencode.decode(torrent);
      if (info.private !== 1) throw new Error('Expected a private torrent');
      const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
      const expected = new Map<string, number>();
      if (info.files) {
        for (const file of info.files) {
          const path = file.path.map((part: Uint8Array) => decoder.decode(part)).join('/');
          expected.set(original.name + '/' + path, file.length);
        }
      } else expected.set(original.name, original.size);
      for (const file of files) {
        const path = file.name.replaceAll('\\', '/');
        if (file.progress !== 1 || expected.get(path) !== file.size) {
          throw new Error('Incomplete file or different folder layout in qBittorrent');
        }
        expected.delete(path);
      }
      if (expected.size) throw new Error('Missing files in qBittorrent');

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
