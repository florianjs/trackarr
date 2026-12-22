import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import bencode from 'bencode';
import { prepareSeed } from '../../shared/utils/release/crossSeed';
import { SeedClient, SeedRequestError, type SeedInput, type SeedRow } from '../../shared/utils/release/seedClient';
import { connectQbit } from './qbittorrent';
import { files } from './seed';

type Client = Awaited<ReturnType<typeof connectQbit>>;
type Inspection = Awaited<ReturnType<Client['inspect']>>;
type Plan = { row: SeedRow; check: Inspection | { action: SeedRow['status'] | 'duplicate-target' } };

function origin(value: string) {
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.href !== url.origin + '/') throw new Error();
  return url.origin;
}

function report(phase: string, row: SeedRow, action: string) {
  // The only strings from outside the tool allowed in this log are validated info hashes.
  console.log(JSON.stringify({ phase, original: row.preview?.original, target: row.hash, action }));
}

async function inspect(qb: Client, row: SeedRow, from: string, announce: string) {
  const source = prepareSeed(await row.input.read(), 'migrate', '');
  if (source.original !== row.preview!.original) throw new Error();
  return qb.inspect(source, row.hash!, source.torrent, from, announce);
}

async function execute(client: SeedClient, qb: Client, plan: Plan, from: string, announce: string, signal: AbortSignal) {
  const { row, check } = plan;
  if (!('previous' in check) || !check.previous || !check.savePath) throw new Error();
  const hash = row.hash!;
  // Recheck local state and access immediately before each mutation. Strip any
  // backup tiers or third-party metadata from the file handed to the client.
  let bytes: Uint8Array;
  try {
    bytes = await client.download(row, signal);
  } catch (error) {
    if (error instanceof SeedRequestError && [403, 404].includes(error.status)) {
      report('apply', row, 'unavailable');
      process.exitCode = 1;
      return;
    }
    throw error;
  }
  const data = bencode.decode(bytes);
  if (new TextDecoder().decode(data.announce) !== announce ||
      JSON.stringify(await inspect(qb, row, from, announce)) !== JSON.stringify(check)) {
    throw new Error();
  }
  if (check.action === 'add') {
    const clean = bencode.encode({ announce, info: data.info });
    const result = await qb.add(row.preview!, hash, clean, check.savePath);
    if (result !== 'recheck-requested') throw new Error();
  } else {
    await qb.replace(hash, check.previous, announce);
  }
  report('apply', row, 'recheck-requested');
}

export async function runMigration(path: string, oldSite: string, newSite: string, confirm?: string) {
  const key = process.env.TRACKARR_API_KEY ?? '';
  if (!/^tk_[a-f0-9]{40}$/i.test(key)) throw new Error('Set TRACKARR_API_KEY for the new site');
  const address = process.env.QBITTORRENT_URL || 'http://127.0.0.1:8080';
  const user = process.env.QBITTORRENT_USERNAME ?? '';
  const password = process.env.QBITTORRENT_PASSWORD ?? '';
  if (!user || !password) throw new Error('Set QBITTORRENT_USERNAME and QBITTORRENT_PASSWORD locally');
  let qb: Client | undefined;
  let stage = 'site selection';
  try {
    const base = origin(newSite);
    const from = origin(oldSite);
    const destination = origin(process.env.TRACKARR_ANNOUNCE_ORIGIN || base);
    if ([base, destination].some(site => site === from || (site.startsWith('http:') &&
        !['localhost', '127.0.0.1', '[::1]'].includes(new URL(site).hostname)))) throw new Error();
    stage = 'inventory (1–1000 exports)';
    const inputs: SeedInput[] = [];
    for await (const input of files(resolve(path))) {
      if (inputs.length >= 1000) throw new Error();
      inputs.push(input);
    }
    if (!inputs.length) throw new Error();
    stage = 'new site authentication or announce origin';
    const response = await fetch(base + '/api/upload-assistant/config', {
      headers: { Authorization: 'Bearer ' + key }, redirect: 'error', signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new SeedRequestError(response.status);
    const { announceUrl: announce } = await response.json();
    const url = new URL(announce);
    if (url.origin !== destination || !url.searchParams.get('passkey') || url.username || url.password || url.hash) throw new Error();
    const client = new SeedClient('migrate', url.hostname, 0, base, key);
    const signal = new AbortController().signal;
    stage = 'catalogue comparison';
    const rows = await client.scan(inputs, signal);
    stage = 'qBittorrent inspection';
    qb = await connectQbit(address, user, password);
    const plans: Plan[] = [];
    const reserved = new Set<string>();
    // Prefer the existing task when several source hashes map to one target.
    rows.sort((a, b) => Number(a.hash !== a.preview?.original) - Number(b.hash !== b.preview?.original));
    const digest = createHash('sha256').update(JSON.stringify([base, from, announce, address, user]));
    for (const row of rows) {
      const check: Plan['check'] = !row.hash ? { action: row.status }
        : reserved.has(row.hash) ? { action: 'duplicate-target' }
        : await inspect(qb, row, from, announce);
      if ('previous' in check) {
        reserved.add(row.hash!);
        plans.push({ row, check });
      }
      report('preview', row, check.action);
      digest.update(JSON.stringify([row.preview?.original, row.hash, check]));
    }
    if (!plans.length) {
      console.error('No eligible changes. Review skipped tasks in the local report.');
      return;
    }
    const code = digest.digest('hex').slice(0, 24);
    if (confirm === undefined) {
      console.error('replace/rotate = edit one tracker in place. add = new stopped task in the same folder.');
      console.error('All changes request a recheck. Keep tasks stopped until verified at 100%.');
      console.error('Review ' + plans.length + ' changes. To apply, repeat with --confirm ' + code);
      return;
    }
    stage = 'confirmation (preview again)';
    if (confirm !== code) throw new Error();
    stage = 'application (check qBittorrent before retrying)';
    for (const plan of plans) await execute(client, qb, plan, from, announce, signal);
  } catch (error) {
    // Network errors, paths, response bodies and WebUI messages can contain credentials.
    const status = error instanceof SeedRequestError ? ' HTTP ' + error.status
      : error instanceof Error && /^(Unconfirmed edit|qBittorrent HTTP \d{3}|Downloaded torrent differs from preview)$/.test(error.message)
        ? ' · ' + error.message : '';
    throw new Error('Migration stopped during ' + stage + status);
  } finally {
    await qb?.close().catch(() => console.error('Could not close the WebUI session'));
  }
}
