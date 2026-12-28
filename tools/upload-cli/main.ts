/** Terminal counterpart of the upload assistant and cross-seed tools. */
import { UPLOAD_CLI_DOCS } from '../../shared/utils/integrationDocs';
import { CLI_IMPORT_SCOPES } from '../../shared/utils/mcp';
import { loginCli, logoutCli } from './oauth';
import { connectImport, importConfig, publishImport, requireImportCapabilities, sameTrackerOrigin, trackerOrigin } from './connection';
import { runSeeds } from './seed';
import { runMigration } from './migration';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, open, readFile, readdir, rename, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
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
       node trackarr-upload.mjs auth login --url <origin> [--profile <name>] [--read-only]
       node trackarr-upload.mjs auth logout --url <origin> [--profile <name>]

First login
  auth login             Print a browser URL and device code, then wait for approval
  auth logout            Revoke the saved OAuth connection for this profile
  --read-only            Omit publication permission (compare, metadata, download)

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

Connection
  --url <url>            Tracker origin, or TRACKARR_URL
  --profile <name>       Saved OAuth profile, or TRACKARR_PROFILE (default: default)
  --non-interactive      Require an existing connection and explicit publish confirmation
  --key <api key>        Legacy import key, or TRACKARR_API_KEY
  --save                 Remember legacy --url and --key in ${CONFIG_FILE}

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
  -h, --help             Show this help

Docs: ${UPLOAD_CLI_DOCS}`;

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

async function writePrivateFile(destination: string, value: string | Uint8Array) {
  const dir = await mkdtemp(join(dirname(destination), '.trackarr-'));
  const temp = join(dir, 'file');
  try {
    await writeFile(temp, value, { flag: 'wx', mode: 0o600 });
    await rename(temp, destination);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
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
      profile: { type: 'string' }, 'read-only': { type: 'boolean' }, 'non-interactive': { type: 'boolean' },
      name: { type: 'string' }, title: { type: 'string' }, category: { type: 'string' },
      tags: { type: 'string' }, imdb: { type: 'string' }, tmdb: { type: 'string' }, tvdb: { type: 'string' },
      notes: { type: 'string' }, lang: { type: 'string' }, screens: { type: 'string' },
      adult: { type: 'boolean' }, out: { type: 'string' }, 'dry-run': { type: 'boolean' },
      yes: { type: 'boolean', short: 'y' }, help: { type: 'boolean', short: 'h' },
    },
  });
  const auth = positionals[0] === 'auth';
  if (values.help || (auth ? positionals.length !== 2 : positionals.length !== 1)) {
    console.log(HELP);
    process.exit(values.help ? 0 : 1);
  }

  const saved = await loadSaved();
  const urlFromEnv = process.env.TRACKARR_URL?.trim() || undefined;
  const profileFromEnv = process.env.TRACKARR_PROFILE?.trim() || undefined;
  const base = trackerOrigin(values.url ?? urlFromEnv ?? saved.url ?? '');
  const profile = values.profile ?? profileFromEnv ?? 'default';

  if (auth) {
    const command = positionals[1];
    if (Object.keys(values).some(key => !['url', 'profile', 'read-only'].includes(key)) ||
        (command !== 'login' && command !== 'logout') || (command === 'logout' && values['read-only'])) {
      fail('Use auth login [--read-only] or auth logout with --url and optional --profile');
    }
    if (command === 'logout') {
      await logoutCli(base, profile);
      return;
    }
    const scopes = CLI_IMPORT_SCOPES.filter(scope => !values['read-only'] || scope !== 'uploads.create');
    await loginCli(base, profile, scopes);
    return;
  }
  if (values['read-only']) fail('Use --read-only with auth login');
  if (values.migrate || values.from !== undefined || values.confirm !== undefined) {
    if (!values.migrate || !values.from ||
        Object.keys(values).some(k => !['migrate', 'from', 'url', 'profile', 'key', 'confirm', 'non-interactive'].includes(k))) {
      fail('Use --migrate --from <old origin> --url <new origin> [--confirm <code>]');
    }
  }

  const seedMode = values.rescue || values['cross-seed'];
  if (!values.migrate && !seedMode && !values['dry-run'] && !values.yes &&
      (values['non-interactive'] || !process.stdin.isTTY || !process.stderr.isTTY)) {
    fail('Pass --yes to publish without a terminal, or use --dry-run');
  }

  const selectedKey = values.key ?? (process.env.TRACKARR_API_KEY?.trim() || undefined);
  const savedKey = !values.profile && !profileFromEnv && saved.url && saved.key &&
    sameTrackerOrigin(saved.url, base) ? saved.key : undefined;
  const connection = await connectImport(base, profile, selectedKey, savedKey);
  if (values.migrate) return runMigration(positionals[0]!, values.from!, connection, values.confirm);
  if (values.save) {
    if (!connection.key) fail('OAuth connections are already saved by auth login');
    await mkdir(dirname(CONFIG_FILE), { recursive: true, mode: 0o700 });
    await writePrivateFile(CONFIG_FILE, JSON.stringify({ url: base, key: connection.key } satisfies SavedConfig));
    step(`Saved the legacy connection in ${CONFIG_FILE}`);
  }
  const lang = values.lang ?? 'en';
  if (!isDescriptionLanguage(lang)) fail(`Unknown language "${lang}": ${DESCRIPTION_LANGUAGES.join(', ')}`);
  const count = values.screens === undefined ? 6 : Number(values.screens);
  if (!Number.isInteger(count) || count < 0 || count > 12) fail('--screens takes 0 to 12');

  const config = await importConfig(connection);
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
    requireImportCapabilities(config, [
      'match',
      ...(!values['dry-run'] && !values['matches-only'] ? ['publish' as const] : []),
      ...(!values['dry-run'] && !values['catalog-only'] ? ['download' as const] : []),
      ...(values['tmdb-search'] ? ['metadata' as const] : []),
    ]);
    return runSeeds({
      connection, lang, categories: config.categories, tmdb: !!values['tmdb-search'], qbittorrent: !!values.qbittorrent,
      source: config.source, budget: config.importPerMinute ?? 10,
      mode: values.rescue ? 'rescue' : 'cross-seed', path: positionals[0]!, out: values.out,
      catalogOnly: !!values['catalog-only'], categoryId, tags: tagIds, dryRun: !!values['dry-run'], yes: !!values.yes, onlyMatches: !!values['matches-only'],
    });
  }
  if (values['matches-only'] || values['catalog-only']) fail('Use this option with --cross-seed or --rescue');

  if (!values['dry-run']) requireImportCapabilities(config, ['publish']);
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
  await writePrivateFile(torrentPath, built.torrent);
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
  if (tagIds.length) form.append(connection.rest ? 'tagIds' : 'tags', JSON.stringify(tagIds));
  if (values.imdb) form.append('imdbId', values.imdb);
  if (values.tmdb) form.append('tmdbId', values.tmdb);
  if (values.tvdb) form.append('tvdbId', values.tvdb);
  const result = await publishImport(connection, form);
  const existing = result.created === false || result.message === 'Torrent already exists';
  console.log(`\n✓ ${existing ? 'Already on the tracker' : 'Published'}: ${base}/torrents/${result.data.infoHash}`);
  const seedPath = resolve(positionals[0]!, '..');
  if (connection.rest && !config.capabilities?.download) {
    console.log(`  Seed it: download your personalized .torrent from the release page and add it to your client, saving to ${seedPath}`);
  } else {
    console.log(`  Seed it: add ${torrentPath} to your client, saving to ${seedPath}`);
  }
}

main().catch((err: Error) => fail(err.message));
