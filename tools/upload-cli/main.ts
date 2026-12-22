import type { SeedCategory } from '../../shared/utils/release/seedDraft';
/**
 * trackarr-upload: the upload assistant from a terminal.
 *   node trackarr-upload.mjs <file-or-folder> --url https://tracker.example --key tk_...
 * Builds the private .torrent, reads MediaInfo, takes screenshots with ffmpeg,
 * stores them on the tracker, writes the BBCode description and publishes, using
 * the API key of the Integrations page. Bundled into a single file served by
 * the tracker at /tools/trackarr-upload.mjs (scripts/build-cli.mjs).
 * Needs Node.js 20+, ffmpeg and mediainfo in the PATH.
 */

import { runSeeds } from './seed';
import { runMigration } from './migration';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, open, readFile, readdir, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs, promisify } from 'node:util';
import { buildTorrent, isJunkFile } from '../../shared/utils/release/torrent';
import { cleanMediaInfoText, summarizeMediaInfo, type MediaSummary } from '../../shared/utils/release/mediainfo';
import { parseReleaseName, stripVideoExtension } from '../../shared/utils/release/releaseName';
import { buildDescription, formatSize } from '../../shared/utils/release/description';
import { DESCRIPTION_LANGUAGES, isDescriptionLanguage } from '../../shared/utils/release/labels';

const run = promisify(execFile);
const CONFIG_FILE = join(homedir(), '.config', 'trackarr-upload.json');
const VIDEO = /\.(mkv|mp4|m4v|avi|mov|wmv|ts|m2ts|webm|mpg|mpeg)$/i;

const HELP = `Usage: node trackarr-upload.mjs <file-or-folder> [options]

Existing .torrent file or directory (recursive, no media tools needed)
  --cross-seed           Match or create an independent private torrent
  --rescue               Keep the existing private info hash
  --migrate --from <origin> --url <origin>
                         Preview a move to one trusted site with qBittorrent 5
  --confirm <code>       Apply only the reviewed migration. Never starts transfers
  --tmdb-search          Send movie and series titles for TMDB enrichment
  --qbittorrent          Add approved cross-seeds stopped and request a recheck
                         (QBITTORRENT_URL, QBITTORRENT_USERNAME, QBITTORRENT_PASSWORD)
  --catalog-only         Publish without downloading personal .torrent files
  --matches-only         Download matches without publishing missing releases
  --dry-run              Compare only. --yes publishes missing releases
  --out <dir>            Personal .torrent files (default: ./trackarr-seeds)

Connection (or TRACKARR_URL / TRACKARR_API_KEY, or saved with --save)
  --url <url>            Tracker address, e.g. https://tracker.example
  --key <api key>        API key from the Integrations page (tk_...)
  --save                 Remember --url and --key in ${CONFIG_FILE}

Release
  --name <name>          Torrent name (default: the file or folder name)
  --title <title>        Title shown in the description
  --category <name|id>   Category, by name ("Movies", "Movies/HD") or id
  --tags <a,b>           Tags, by name
  --imdb <id> --tmdb <id> --tvdb <id>
  --notes <text>         Notes added to the description
  --lang <code>          Description language: ${DESCRIPTION_LANGUAGES.join(' ')} (default: en)
  --screens <n>          Screenshots (default: 6, 0 for none)

Output
  --out <dir>            Where to write the .torrent and the description (default: .)
  --dry-run              Build everything, publish nothing
  -y, --yes              Publish without asking
  -h, --help             Show this help`;

function fail(message: string): never {
  console.error(`\n✗ ${message}`);
  process.exit(1);
}

const step = (message: string) => console.error(`• ${message}`);

interface SavedConfig {
  url?: string;
  key?: string;
}

async function loadSaved(): Promise<SavedConfig> {
  try {
    return JSON.parse(await readFile(CONFIG_FILE, 'utf8')) as SavedConfig;
  } catch {
    return {};
  }
}

async function has(command: string): Promise<boolean> {
  try {
    await run(command, ['-version'], { timeout: 10_000 });
    return true;
  } catch (err) {
    // mediainfo answers --version, ffmpeg -version
    if (command === 'mediainfo') {
      try {
        await run(command, ['--version'], { timeout: 10_000 });
        return true;
      } catch {
        return false;
      }
    }
    return (err as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

interface LocalFile {
  absolute: string;
  path: string[];
  size: number;
}

async function scan(root: string): Promise<{ name: string; folder: boolean; files: LocalFile[] }> {
  const info = await stat(root).catch(() => fail(`Not found: ${root}`));
  if (info.isFile()) {
    return { name: basename(root), folder: false, files: [{ absolute: root, path: [basename(root)], size: info.size }] };
  }
  const files: LocalFile[] = [];
  const walk = async (dir: string) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (isJunkFile(entry.name)) continue;
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) {
        const size = (await stat(full)).size;
        if (size > 0) files.push({ absolute: full, path: relative(root, full).split(sep), size });
      }
    }
  };
  await walk(root);
  files.sort((a, b) => a.path.join('/').localeCompare(b.path.join('/')));
  if (files.length === 0) fail('The folder holds no file to share');
  return { name: basename(resolve(root)), folder: true, files };
}

async function api<T>(base: string, key: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(120_000),
  }).catch((err: Error) => fail(`Cannot reach ${base}: ${err.message}`));
  const body = (await res.json().catch(() => null)) as { message?: string } | null;
  if (!res.ok) fail(`${path}: ${body?.message ?? `HTTP ${res.status}`}`);
  return body as T;
}

async function screenshot(file: string, time: number, out: string, hdr: boolean): Promise<void> {
  const scale = "scale='min(1440,iw)':-2";
  // HDR to SDR, when ffmpeg has zimg; otherwise plain (washed-out colors)
  const tonemap =
    'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p';
  const args = (vf: string) => ['-v', 'error', '-y', '-ss', time.toFixed(2), '-i', file, '-frames:v', '1', '-vf', vf, '-c:v', 'libwebp', '-quality', '78', out];
  if (hdr) {
    try {
      await run('ffmpeg', args(`${tonemap},${scale}`), { timeout: 120_000 });
      return;
    } catch {
      // No zimg in this build
    }
  }
  await run('ffmpeg', args(scale), { timeout: 120_000 });
}

let lastPct = -1;
function progressBar(done: number, total: number) {
  const pct = Math.floor((done / total) * 100);
  // Redraw once per percent, and only on a terminal (logs get one line)
  if (pct === lastPct || !process.stderr.isTTY) return;
  lastPct = pct;
  const width = 30;
  const filled = Math.round((pct / 100) * width);
  process.stderr.write(`\r  [${'#'.repeat(filled)}${'.'.repeat(width - filled)}] ${pct}%`);
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'tmdb-search': { type: 'boolean' }, qbittorrent: { type: 'boolean' },
      migrate: { type: 'boolean' }, from: { type: 'string' }, confirm: { type: 'string' },
      'catalog-only': { type: 'boolean' }, 'cross-seed': { type: 'boolean' }, rescue: { type: 'boolean' }, 'matches-only': { type: 'boolean' },
      url: { type: 'string' }, key: { type: 'string' }, save: { type: 'boolean' },
      name: { type: 'string' }, title: { type: 'string' }, category: { type: 'string' },
      tags: { type: 'string' }, imdb: { type: 'string' }, tmdb: { type: 'string' }, tvdb: { type: 'string' },
      notes: { type: 'string' }, lang: { type: 'string' }, screens: { type: 'string' },
      adult: { type: 'boolean' }, out: { type: 'string' }, 'dry-run': { type: 'boolean' },
      yes: { type: 'boolean', short: 'y' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help || positionals.length !== 1) {
    console.log(HELP);
    process.exit(values.help ? 0 : 1);
  }

  if (values.migrate || values.from !== undefined || values.confirm !== undefined) {
    if (!values.migrate || !values.from || !values.url ||
        Object.keys(values).some(k => !['migrate', 'from', 'url', 'confirm'].includes(k))) {
      fail('Use --migrate --from <old origin> --url <new origin> [--confirm <code>] alone');
    }
    return runMigration(positionals[0]!, values.from, values.url, values.confirm);
  }
  const saved = await loadSaved();
  const base = (values.url ?? process.env.TRACKARR_URL ?? saved.url ?? '').replace(/\/+$/, '');
  const key = values.key ?? process.env.TRACKARR_API_KEY ?? saved.key ?? '';
  if (!/^https?:\/\//.test(base)) fail('Tracker address missing: --url https://tracker.example');
  if (!/^tk_[a-f0-9]{40}$/i.test(key)) fail('API key missing or malformed: --key tk_... (Integrations page)');
  if (values.save) {
    await mkdir(join(homedir(), '.config'), { recursive: true });
    await writeFile(CONFIG_FILE, JSON.stringify({ url: base, key }, null, 2), { mode: 0o600 });
    step(`Saved the address and key in ${CONFIG_FILE}`);
  }
  const lang = values.lang ?? 'en';
  if (!isDescriptionLanguage(lang)) fail(`Unknown language "${lang}": ${DESCRIPTION_LANGUAGES.join(', ')}`);
  const count = values.screens === undefined ? 6 : Number(values.screens);
  if (!Number.isInteger(count) || count < 0 || count > 12) fail('--screens takes 0 to 12');

  const config = await api<{
    siteName: string;
    announceUrl: string;
    source: string;
    importPerMinute: number;
    categories: SeedCategory[];
    tmdbEnabled: boolean;
    tags: { id: string; name: string }[];
  }>(base, key, '/api/upload-assistant/config');
  step(`Connected to ${config.siteName}`);

  // Category and tags by name
  let categoryId: string | undefined;
  if (values.category) {
    const wanted = values.category.toLowerCase();
    const byId = new Map(config.categories.map((c) => [c.id, c]));
    const full = (c: typeof config.categories[number]) => {
      const parts = [c.name];
      let parent = c.parentId && byId.get(c.parentId);
      while (parent && parts.length <= byId.size) {
        parts.unshift(parent.name);
        parent = parent.parentId && byId.get(parent.parentId);
      }
      return parts.join('/').toLowerCase();
    };
    const match = config.categories.find((c) => c.id === values.category || full(c) === wanted || c.name.toLowerCase() === wanted);
    if (!match) fail(`Unknown category "${values.category}". Known: ${config.categories.map((c) => full(c)).join(', ')}`);
    categoryId = match.id;
  }
  const tagIds = (values.tags ?? '')
    .split(',')
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean)
    .map((name) => config.tags.find((t) => t.name.toLowerCase() === name)?.id ?? fail(`Unknown tag "${name}"`));

  if (values.qbittorrent && (!values['cross-seed'] || values['catalog-only'])) {
    fail('--qbittorrent requires --cross-seed and cannot be used with --catalog-only');
  }
  if (values['tmdb-search'] && (!config.tmdbEnabled || !(values.rescue || values['cross-seed']))) {
    fail('--tmdb-search requires a configured TMDB integration and a torrent import mode');
  }
  if (values['catalog-only'] && values['matches-only']) fail('Choose either --catalog-only or --matches-only');
  if (values.rescue && values['cross-seed']) fail('Choose either --rescue or --cross-seed');
  if (values.rescue || values['cross-seed']) {
    return runSeeds({
      base, key, lang, categories: config.categories, tmdb: !!values['tmdb-search'], qbittorrent: !!values.qbittorrent,
      source: config.source, budget: config.importPerMinute ?? 10,
      mode: values.rescue ? 'rescue' : 'cross-seed', path: positionals[0]!, out: values.out,
      catalogOnly: !!values['catalog-only'], categoryId, tags: tagIds, dryRun: !!values['dry-run'], yes: !!values.yes, onlyMatches: !!values['matches-only'],
    });
  }
  if (values['matches-only'] || values['catalog-only']) fail('Use this option with --cross-seed or --rescue');

  const release = await scan(resolve(positionals[0]!));
  const totalSize = release.files.reduce((s, f) => s + f.size, 0);
  step(`${release.name}: ${release.files.length} file(s), ${formatSize(totalSize, lang)}`);

  // MediaInfo and screenshots of the largest video
  const video = release.files.filter((f) => VIDEO.test(f.absolute)).sort((a, b) => b.size - a.size)[0];
  let summary: MediaSummary | null = null;
  let mediaInfoText: string | null = null;
  const screenshots: Buffer[] = [];
  if (video) {
    if (await has('mediainfo')) {
      step('Reading MediaInfo');
      const [json, text] = await Promise.all([
        run('mediainfo', ['--Output=JSON', video.absolute], { maxBuffer: 64 * 1024 * 1024 }),
        run('mediainfo', [video.absolute], { maxBuffer: 64 * 1024 * 1024 }),
      ]);
      summary = summarizeMediaInfo(json.stdout);
      mediaInfoText = cleanMediaInfoText(text.stdout);
    } else {
      step('mediainfo not found: no MediaInfo report (install it for a full description)');
    }

    // Without mediainfo, ffprobe (shipped with ffmpeg) still gives the duration
    let duration = summary?.duration ?? null;
    if (!duration && count > 0) {
      try {
        const probe = await run('ffprobe', [
          '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', video.absolute,
        ]);
        duration = Number(probe.stdout.trim()) || null;
      } catch {
        duration = null;
      }
    }

    if (count > 0 && duration) {
      if (!(await has('ffmpeg'))) {
        step('ffmpeg not found: no screenshots');
      } else {
        const dir = await mkdtemp(join(tmpdir(), 'trackarr-'));
        try {
          const hdr = Boolean(summary?.video[0]?.hdr);
          for (let i = 0; i < count; i++) {
            const time = duration * 0.08 + (duration * 0.84 * (i + 0.5)) / count;
            const out = join(dir, `shot${i}.webp`);
            process.stderr.write(
              process.stderr.isTTY ? `\r• Screenshot ${i + 1}/${count}` : `• Screenshot ${i + 1}/${count}\n`
            );
            await screenshot(video.absolute, time, out, hdr);
            screenshots.push(await readFile(out));
          }
          process.stderr.write('\n');
        } catch (err) {
          process.stderr.write('\n');
          step(`Screenshots stopped: ${(err as Error).message}`);
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      }
    }
  }

  step('Building the .torrent');
  let built;
  try {
    built = await buildTorrent({
      name: release.name,
      folder: release.folder,
      announce: config.announceUrl,
      source: config.source,
      sha1: async (data) => new Uint8Array(createHash('sha1').update(data).digest()),
      onProgress: progressBar,
      // Opened per read: a pack of thousands of files stays under the
      // descriptor limit (4 reads at once at most)
      files: release.files.map((f) => ({
        path: f.path,
        length: f.size,
        read: async (offset, length) => {
          const handle = await open(f.absolute, 'r');
          try {
            const buffer = new Uint8Array(length);
            let read = 0;
            while (read < length) {
              const { bytesRead } = await handle.read(buffer, read, length - read, offset + read);
              if (bytesRead === 0) break;
              read += bytesRead;
            }
            return buffer.subarray(0, read);
          } finally {
            await handle.close();
          }
        },
      })),
    });
  } finally {
    process.stderr.write('\n');
  }

  const name = values.name ?? (release.folder ? release.name : stripVideoExtension(release.name));
  const parsed = parseReleaseName(release.name);
  const description = buildDescription({
    lang,
    title: values.title ?? parsed.title,
    release: parsed,
    summary,
    mediaInfoText,
    files: release.folder ? release.files.map((f) => ({ path: f.path.join('/'), size: f.size })) : [],
    notes: values.notes,
  });

  const outDir = resolve(values.out ?? '.');
  await mkdir(outDir, { recursive: true });
  const safe = name.replace(/[\\/:*?"<>|]+/g, '_');
  const torrentPath = join(outDir, `${safe}.torrent`);
  await writeFile(torrentPath, built.torrent);
  await writeFile(join(outDir, `${safe}.bbcode.txt`), description);
  step(`Written: ${torrentPath} (+ .bbcode.txt), info hash ${built.infoHash}`);

  if (values['dry-run']) {
    step('Dry run: nothing published');
    return;
  }
  if (!values.yes) {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    const answer = await rl.question(`Publish "${name}" on ${config.siteName}? [Y/n] `);
    rl.close();
    if (/^n/i.test(answer.trim())) return step('Not published');
  }

  const form = new FormData();
  for (const shot of screenshots) {
    form.append('screenshot', new Blob([shot as Uint8Array<ArrayBuffer>], { type: 'image/webp' }), 'shot.webp');
  }
  form.append('torrent', new Blob([built.torrent as Uint8Array<ArrayBuffer>]), `${safe}.torrent`);
  form.append('name', name);
  form.append('description', description);
  if (categoryId) form.append('categoryId', categoryId);
  if (tagIds.length) form.append('tags', JSON.stringify(tagIds));
  if (values.imdb) form.append('imdbId', values.imdb);
  if (values.tmdb) form.append('tmdbId', values.tmdb);
  if (values.tvdb) form.append('tvdbId', values.tvdb);
  const result = await api<{ message?: string; data: { infoHash: string } }>(base, key, '/api/torrents', {
    method: 'POST',
    body: form,
  });
  console.log(`\n✓ ${result.message === 'Torrent already exists' ? 'Already on the tracker' : 'Published'}: ${base}/torrents/${result.data.infoHash}`);
  console.log(`  Seed it: add ${torrentPath} to your client, saving to ${resolve(positionals[0]!, '..')}`);
}

main().catch((err: Error) => fail(err.message));
