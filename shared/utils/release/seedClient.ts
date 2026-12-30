import type { TitleSource } from '../animation';
import { suggestSeedTitle, type SeedDraft, type SeedTitle } from './seedDraft';
import { findSeedMatch, prepareSeed, type SeedMatch, type SeedMode, type SeedPreview } from './crossSeed';

export interface SeedRestClient {
  request(path: string, init?: RequestInit): Promise<Response>;
}

export class SeedRequestError extends Error {
  constructor(public status: number, public retryAfter?: number, message = `HTTP ${status}`) { super(message); }
}

export interface SeedInput {
  name: string;
  read(): Promise<Uint8Array>;
}

export interface SeedRow {
  input: SeedInput;
  preview?: SeedPreview;
  draft?: SeedDraft;
  posterFailed?: boolean;
  status: 'same' | 'invalid' | 'unsafe' | 'duplicate' | 'missing' | 'matched' | 'pending' | 'published' | 'failed';
  hash?: string;
}

export class SeedClient {
  private uploads: number[] = [];
  private lastRequest = 0;
  private lastLookup = 0;
  private lastSearch = 0;
  private searches = new Map<string, SeedTitle[]>();
  constructor(
    readonly mode: SeedMode,
    readonly source: string,
    private budget: number,
    private base = '',
    private key = '',
    // Bulk upload: the file itself may be the listed release, or one to publish
    // as it is, not a source the member already seeds from
    private acceptOwn = false,
    private onThrottle?: (seconds: number) => void,
    private rest?: SeedRestClient,
  ) {}

  private async request(path: string, init: RequestInit, signal: AbortSignal) {
    const headers = new Headers(init.headers);
    if (this.key) headers.set('Authorization', 'Bearer ' + this.key);
    const send = async () => {
      // Stay below the site's IP-wide burst limit, including batch downloads.
      await waitUntil(this.lastRequest + 160, signal);
      this.lastRequest = Date.now();
      const options: RequestInit = {
        ...init, headers, signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]), redirect: 'error',
      };
      if (!this.rest) return fetch(this.base + path, options);
      try {
        return await this.rest.request(path, options);
      } catch (error) {
        signal.throwIfAborted();
        throw new SeedRequestError(503, undefined, error instanceof Error ? error.message : 'REST API is unavailable');
      }
    };
    let res = await send();
    // A throttled request has not entered the upload handler. Repeat only a
    // definite 429 with a bounded delay, never an ambiguous network failure.
    const raw = res.headers.get('Retry-After') ?? '';
    const seconds = /^\d{1,4}$/.test(raw) ? Number(raw) : 0;
    const retryAfter = (this.key || this.rest) && res.status === 429 && seconds >= 1 && seconds <= 3600 ? seconds : undefined;
    if (retryAfter !== undefined) {
      this.onThrottle?.(retryAfter);
      await res.body?.cancel();
      await waitUntil(Date.now() + retryAfter * 1000, signal);
      res = await send();
    }
    if (!res.ok) throw new SeedRequestError(res.status, retryAfter);
    return res;
  }

  private async json<T>(response: Response): Promise<T> {
    const value = await response.json();
    return this.rest ? value.data : value;
  }

  // Keep file handles, not hundreds of decoded piece lists, in the queue.
  async scan(inputs: SeedInput[], signal: AbortSignal, progress?: (done: number) => void,
    attempt = (lookup: () => Promise<void>) => lookup()): Promise<SeedRow[]> {
    const rows: SeedRow[] = [];
    const seen = new Set<string>();
    const originals = new Map<string, string[]>();
    for (const [done, input] of inputs.entries()) {
      progress?.(done + 1);
      signal.throwIfAborted();
      try {
        const { torrent: _, ...preview } = prepareSeed(await input.read(), this.mode, this.source);
        rows.push({ input, preview, status: seen.has(preview.hash) ? 'duplicate' : 'missing' });
        seen.add(preview.hash);
        if (this.acceptOwn) originals.set(preview.hash, [...originals.get(preview.hash) ?? [], preview.original]);
      } catch (e) {
        rows.push({ input, status: e instanceof Error && e.message === 'Cannot preserve private info' ? 'unsafe' : 'invalid' });
      }
    }
    const unique = rows.filter(r => r.status === 'missing');
    // Bulk upload also asks for the original hashes, those of duplicate files
    // included: the content index may be empty on an upgraded site.
    const hashesOf = (row: SeedRow) => [...new Set([row.preview!.hash, ...originals.get(row.preview!.hash) ?? []])].slice(0, 200);
    // The site takes 200 hashes per lookup
    const batches: SeedRow[][] = [];
    let room = 0;
    for (const row of unique) {
      const { length } = hashesOf(row);
      if (length > room) { batches.push([]); room = 200; }
      batches.at(-1)!.push(row);
      room -= length;
    }
    for (const batch of batches) await attempt(async () => {
      await waitUntil(this.lastLookup + 1050, signal);
      this.lastLookup = Date.now();
      const response = await this.request(this.rest ? '/api/v1/import/matches' : '/api/torrents/matches', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hashes: [...new Set(batch.flatMap(hashesOf))],
          fingerprints: this.mode === 'rescue' ? [] : batch.map(r => r.preview!.fingerprint),
        }),
      }, signal);
      const matches = await this.json<SeedMatch[]>(response);
      for (const row of batch) {
        const own = this.acceptOwn
          ? hashesOf(row).map(hash => matches.find(m => m.hash === hash)).find(m => m) : undefined;
        const match = own ?? findSeedMatch(row.preview!, this.mode, matches);
        if (match && this.mode === 'migrate' && match.approved !== true) {
          row.status = 'pending';
        } else if (match) {
          if (!/^[a-f0-9]{40}$/.test(match.hash)) throw new Error('Invalid match');
          row.hash = match.hash;
          row.status = match.approved ? 'matched' : 'pending';
        } else if (!this.acceptOwn && this.mode === 'cross-seed' && row.preview!.original === row.preview!.hash) {
          row.status = 'same';
        }
      }
    });
    return rows;
  }

  // Explicit opt-in only. A season pack often has many episodes of one show.
  async enrich(draft: SeedDraft, signal: AbortSignal, source: TitleSource = 'tmdb') {
    const q = draft.query.trim();
    if (!draft.kind || !q) return;
    if (source !== 'tmdb' && (this.rest || this.key)) throw new Error('Animation searches require a browser session');
    const query = new URLSearchParams({ q, language: draft.lang }).toString();
    const cacheKey = source + '/' + query;
    let results = this.searches.get(cacheKey);
    if (!results) {
      // The session-only animation endpoint allows 30 searches per minute.
      await waitUntil(this.lastSearch + (source === 'tmdb' ? 700 : 2100), signal);
      this.lastSearch = Date.now();
      const response = source === 'tmdb'
        ? await this.request((this.rest ? '/api/v1/import/tmdb/search?' : '/api/tmdb/search?') + query, {}, signal)
        : await this.request('/api/animation/search', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ source, q }),
          }, signal);
      results = await this.json<SeedTitle[]>(response);
      if (this.searches.size >= 1000) this.searches.clear();
      this.searches.set(cacheKey, results);
    }
    suggestSeedTitle(draft, results, source);
  }

  async publish(row: SeedRow, categoryId: string, tags: string[], signal: AbortSignal, waiting: (seconds: number) => void) {
    if (this.mode === 'migrate' || !row.preview || !['missing', 'failed'].includes(row.status)) throw new Error('Invalid selection');
    for (let attempt = 0; ; attempt++) {
      if (this.uploads.length >= this.budget) {
        const ready = this.uploads.shift()! + 61_000;
        if (ready > Date.now()) waiting(Math.ceil((ready - Date.now()) / 1000));
        await waitUntil(ready, signal);
      }
      waiting(0);
      const snapshot = await row.input.read();
      let item: ReturnType<typeof prepareSeed>;
      try {
        item = prepareSeed(snapshot, this.mode, this.source);
      } catch (error) {
        // The decoder throws a TypeError, as fetch() does when the network fails
        throw new Error('Source changed', { cause: error });
      }
      if (item.hash !== row.preview.hash) throw new Error('Source changed');
      const body = new FormData();
      body.append('torrent', new Blob([item.torrent as Uint8Array<ArrayBuffer>]), 'release.torrent');
      const draft = row.draft;
      const category = categoryId || draft?.categoryId;
      if (category) body.append('categoryId', category);
      if (draft) {
        body.append('name', draft.name.trim());
        body.append('description', draft.description);
        if (draft.title && draft.resultSource && draft.resultSource !== 'tmdb') {
          if (draft.poster) body.append('animationPoster', draft.resultSource + ':' + draft.title.id);
        } else if (draft.title) {
          body.append('tmdbId', String(draft.title.id));
          if (draft.poster) body.append('tmdbPosterKind', draft.title.kind);
        }
      }
      if (tags.length) body.append(this.rest ? 'tagIds' : 'tags', JSON.stringify(tags));
      if (this.rest) body.append('seedImport', 'true');
      this.uploads.push(Date.now());
      try {
        const response = await this.request(this.rest ? '/api/v1/uploads' : '/api/torrents', {
          method: 'POST', body, headers: { 'X-Trackarr-Import': '1' },
        }, signal);
        const { data } = await this.json<{ data: { infoHash: string; isApproved?: boolean; posterFailed?: boolean } }>(response);
        if (data.infoHash !== item.hash) throw new Error('Unexpected info hash');
        // An upload by another user may have finished during the preview.
        if (data.isApproved === undefined) {
          const [current] = await this.scan([{ name: row.input.name, read: async () => snapshot }], signal);
          if (!current?.hash) throw new Error('Unavailable release');
          row.hash = current.hash;
          row.status = current.status;
        } else {
          row.hash = item.hash;
          row.posterFailed = !!data.posterFailed;
          row.status = data.isApproved ? 'published' : 'pending';
        }
        return;
      } catch (error) {
        if (attempt || !(error instanceof SeedRequestError) || error.status !== 429 || error.retryAfter !== undefined) throw error;
        waiting(61);
        await waitUntil(Date.now() + 61_000, signal);
      }
    }
  }

  async download(row: SeedRow, signal: AbortSignal) {
    if (!row.hash || !row.preview) throw new Error('No match');
    const path = this.rest ? '/api/v1/import/torrents/' + row.hash : '/api/torrents/' + row.hash + '/download';
    const res = await this.request(path, {
      headers: { 'X-Trackarr-Import': '1' },
    }, signal);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const check = prepareSeed(bytes, this.mode === 'migrate' ? 'rescue' : 'cross-seed', this.source);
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
