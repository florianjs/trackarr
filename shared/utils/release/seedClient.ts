import { findSeedMatch, prepareSeed, type SeedMatch, type SeedMode, type SeedPreview } from './crossSeed';

export class SeedRequestError extends Error {
  constructor(public status: number) { super(`HTTP ${status}`); }
}

export interface SeedInput {
  name: string;
  read(): Promise<Uint8Array>;
}

export interface SeedRow {
  input: SeedInput;
  preview?: SeedPreview;
  status: 'same' | 'invalid' | 'unsafe' | 'duplicate' | 'missing' | 'matched' | 'pending' | 'published' | 'failed';
  hash?: string;
}

export class SeedClient {
  private uploads: number[] = [];
  private lastRequest = 0;
  private lastLookup = 0;
  constructor(
    readonly mode: SeedMode,
    readonly source: string,
    private budget: number,
    private base = '',
    private key = '',
  ) {}

  private async request(path: string, init: RequestInit, signal: AbortSignal) {
    // Stay below the site's IP-wide burst limit, including batch downloads.
    await waitUntil(this.lastRequest + 160, signal);
    this.lastRequest = Date.now();
    const headers = new Headers(init.headers);
    if (this.key) headers.set('Authorization', 'Bearer ' + this.key);
    const res = await fetch(this.base + path, {
      ...init, headers, signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]), redirect: 'error',
    });
    if (!res.ok) throw new SeedRequestError(res.status);
    return res;
  }

  // Keep file handles, not hundreds of decoded piece lists, in the queue.
  async scan(inputs: SeedInput[], signal: AbortSignal): Promise<SeedRow[]> {
    const rows: SeedRow[] = [];
    const seen = new Set<string>();
    for (const input of inputs) {
      signal.throwIfAborted();
      try {
        const { torrent: _, ...preview } = prepareSeed(await input.read(), this.mode, this.source);
        rows.push({ input, preview, status: seen.has(preview.hash) ? 'duplicate' : 'missing' });
        seen.add(preview.hash);
      } catch (e) {
        rows.push({ input, status: e instanceof Error && e.message === 'Cannot preserve private info' ? 'unsafe' : 'invalid' });
      }
    }
    const unique = rows.filter(r => r.status === 'missing');
    for (let i = 0; i < unique.length; i += 200) {
      const batch = unique.slice(i, i + 200);
      await waitUntil(this.lastLookup + 1050, signal);
      this.lastLookup = Date.now();
      const response = await this.request('/api/torrents/matches', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hashes: batch.map(r => r.preview!.hash),
          fingerprints: this.mode === 'rescue' ? [] : batch.map(r => r.preview!.fingerprint),
        }),
      }, signal);
      const matches: SeedMatch[] = await response.json();
      for (const row of batch) {
        const match = findSeedMatch(row.preview!, this.mode, matches);
        if (match) {
          row.hash = match.hash;
          row.status = match.approved ? 'matched' : 'pending';
        } else if (this.mode === 'cross-seed' && row.preview!.original === row.preview!.hash) {
          row.status = 'same';
        }
      }
    }
    return rows;
  }

  async publish(row: SeedRow, categoryId: string, tags: string[], signal: AbortSignal, waiting: (seconds: number) => void) {
    if (!row.preview || !['missing', 'failed'].includes(row.status)) throw new Error('Invalid selection');
    for (let attempt = 0; ; attempt++) {
      if (this.uploads.length >= this.budget) {
        const ready = this.uploads.shift()! + 61_000;
        if (ready > Date.now()) waiting(Math.ceil((ready - Date.now()) / 1000));
        await waitUntil(ready, signal);
      }
      waiting(0);
      const item = prepareSeed(await row.input.read(), this.mode, this.source);
      if (item.hash !== row.preview.hash) throw new Error('Source changed');
      const body = new FormData();
      body.append('torrent', new Blob([item.torrent as Uint8Array<ArrayBuffer>]), 'release.torrent');
      if (categoryId) body.append('categoryId', categoryId);
      if (tags.length) body.append('tags', JSON.stringify(tags));
      this.uploads.push(Date.now());
      try {
        const response = await this.request('/api/torrents', {
          method: 'POST', body, headers: { 'X-Trackarr-Import': '1' },
        }, signal);
        const { data } = await response.json();
        if (data.infoHash !== item.hash) throw new Error('Unexpected info hash');
        // An upload by another user may have finished during the preview.
        if (data.isApproved === undefined) {
          const [current] = await this.scan([row.input], signal);
          if (!current?.hash) throw new Error('Unavailable release');
          row.hash = current.hash;
          row.status = current.status;
        } else {
          row.hash = item.hash;
          row.status = data.isApproved ? 'published' : 'pending';
        }
        return;
      } catch (error) {
        if (attempt || !(error instanceof SeedRequestError) || error.status !== 429) throw error;
        waiting(61);
        await waitUntil(Date.now() + 61_000, signal);
      }
    }
  }

  async download(row: SeedRow, signal: AbortSignal) {
    if (!row.hash || !row.preview) throw new Error('No match');
    const res = await this.request('/api/torrents/' + row.hash + '/download', {
      headers: { 'X-Trackarr-Import': '1' },
    }, signal);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const check = prepareSeed(bytes, 'cross-seed', this.source);
    if (check.original !== row.hash || check.fingerprint !== row.preview.fingerprint) {
      throw new Error('Downloaded torrent differs from preview');
    }
    return bytes;
  }
}

function waitUntil(time: number, signal: AbortSignal) {
  signal.throwIfAborted();
  if (time <= Date.now()) return;
  return new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, time - Date.now());
    signal.addEventListener('abort', abort, { once: true });
  });
}
