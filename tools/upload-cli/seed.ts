import type { ImportConnection } from './connection';
import { connectQbit } from './qbittorrent';
import { createSeedDraft, type SeedCategory } from '../../shared/utils/release/seedDraft';
import type { DescriptionLanguage } from '../../shared/utils/release/labels';
import { lstat, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join, relative, resolve } from 'node:path';
import { MAX_TORRENT_BYTES, type SeedMode } from '../../shared/utils/release/crossSeed';
import { SeedClient, SeedRequestError, type SeedInput } from '../../shared/utils/release/seedClient';

export async function* files(path: string, out?: string): AsyncGenerator<SeedInput> {
  const file = (name: string) => ({
    name,
    async read() {
      if ((await stat(name)).size > MAX_TORRENT_BYTES) throw new Error('Too large');
      return readFile(name);
    },
  });
  if ((await stat(path)).isFile()) {
    if (/\.torrent$/i.test(path)) yield file(path);
    return;
  }
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const full = join(path, entry.name);
    if (entry.isDirectory() && full !== out) yield* files(full, out);
    if (entry.isFile() && /\.torrent$/i.test(full)) yield file(full);
  }
}

export async function runSeeds(options: {
  connection: ImportConnection; source: string; budget: number; mode: SeedMode;
  path: string; out?: string; categoryId?: string; tags: string[];
  categories: SeedCategory[]; lang: DescriptionLanguage; tmdb: boolean; qbittorrent: boolean;
  catalogOnly: boolean; dryRun: boolean; onlyMatches: boolean; yes: boolean;
}) {
  const root = resolve(options.path);
  const out = resolve(options.out ?? 'trackarr-seeds');
  if (root === out) throw new Error('Choose a separate output directory');
  if (!options.yes && !options.dryRun && !options.onlyMatches) {
    throw new Error('Preview with --dry-run first. Pass --yes to publish missing releases.');
  }
  const showThrottle = (seconds: number) => {
    if (seconds) console.error(`Rate limit, waiting ${seconds}s`);
  };
  const { base, key, rest } = options.connection;
  const client = new SeedClient(options.mode, options.source, options.budget, base, key, false, showThrottle, rest);
  const signal = new AbortController().signal;
  const qb = options.qbittorrent && !options.dryRun
    ? await connectQbit(process.env.QBITTORRENT_URL || 'http://127.0.0.1:8080',
      process.env.QBITTORRENT_USERNAME ?? '', process.env.QBITTORRENT_PASSWORD ?? '')
    : undefined;
  const counts: Record<string, number> = {};
  const batch: SeedInput[] = [];
  async function processBatch() {
    const rows = await client.scan(batch.splice(0), signal);
    for (const row of rows) {
      let reason = '';
      let injection: string | undefined;
      try {
        if (row.preview && row.status === 'missing' && !options.onlyMatches) {
          row.draft = createSeedDraft(row.preview, options.categories, options.lang);
          if (options.tmdb) await client.enrich(row.draft, signal);
        }
        if (!options.dryRun) {
          if (row.status === 'missing' && !options.onlyMatches) {
            await client.publish(row, options.categoryId ?? '', options.tags, signal, showThrottle);
          }
          if (row.hash && qb) {
            if (row.status === 'pending') {
              injection = 'pending-approval';
            } else if (await qb.hasTarget(row.hash)) {
              injection = 'already-present';
            } else {
              // Another run may add the target during download. add() checks again.
              const bytes = await client.download(row, signal);
              injection = await qb.add(row.preview!, row.hash, bytes);
            }
          } else if (row.hash && !options.catalogOnly) {
            const bytes = await client.download(row, signal);
            await mkdir(out, { recursive: true, mode: 0o700 });
            // Never overwrite an original, and never follow a pre-existing symlink.
            const dest = join(out, row.hash + '.torrent');
            try {
              await writeFile(dest, bytes, { flag: 'wx', mode: 0o600 });
            } catch (e) {
              if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || !(await lstat(dest)).isFile() ||
                  !(await readFile(dest)).equals(bytes)) {
                throw new Error('Output already exists or could not be written. Choose a fresh --out directory.');
              }
            }
          }
        }
      } catch (e) {
        if (e instanceof SeedRequestError && [401, 402, 403, 423, 429, 503].includes(e.status)) throw e;
        row.status = 'failed';
        reason = e instanceof Error ? e.message : 'Error';
      }
      counts[row.status] = (counts[row.status] ?? 0) + 1;
      console.log(JSON.stringify({ file: relative(root, row.input.name) || basename(root),
        status: row.status, injection, posterFailed: row.posterFailed,
        categoryId: options.categoryId || row.draft?.categoryId, tmdbId: row.draft?.title?.id,
        description: options.dryRun ? row.draft?.description : undefined, original: row.preview?.original, target: row.hash ?? row.preview?.hash, reason }));
    }
  }
  try {
    for await (const input of files(root, out)) {
      batch.push(input);
      if (batch.length === 200) await processBatch();
    }
    if (batch.length) await processBatch();
  } finally {
    await qb?.close().catch(() => {});
  }
  if (!Object.keys(counts).length) throw new Error('No .torrent files found');
  console.error(JSON.stringify(counts));
  if (counts.failed || counts.invalid || counts.unsafe) process.exitCode = 1;
}
