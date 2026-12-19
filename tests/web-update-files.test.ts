import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { getWebUpdateStatus, writeUpdateRequest } from '../server/utils/webUpdate';
import { PICKUP_MS, REQUEST_MAX_AGE_MS, parseUpdateRequest } from '../shared/utils/webUpdate';

const root = mkdtempSync(join(tmpdir(), 'trackarr-web-update-'));
const requestDir = join(root, 'request');
const statusDir = join(root, 'status');
const requestFile = join(requestDir, 'request');
const statusFile = join(statusDir, 'status.json');
afterAll(() => rmSync(root, { recursive: true, force: true }));

const idle = {
  agent: 1,
  state: 'idle',
  requestId: null,
  from: null,
  target: null,
  step: null,
  failure: null,
  startedAt: null,
  finishedAt: null,
};

beforeEach(() => {
  rmSync(requestDir, { recursive: true, force: true });
  rmSync(statusDir, { recursive: true, force: true });
  mkdirSync(requestDir);
  mkdirSync(statusDir);
  process.env.UPDATE_AGENT_DIR = root;
});

describe('agent status, read by the app', () => {
  it('has no agent when the folders are not there', async () => {
    process.env.UPDATE_AGENT_DIR = join(root, 'missing');
    expect((await getWebUpdateStatus()).state).toBe('unavailable');
  });

  it('has no agent without a status file, or with one it cannot trust', async () => {
    expect((await getWebUpdateStatus()).state).toBe('unavailable');
    writeFileSync(statusFile, '{"agent":1,"state":"idle"');
    expect((await getWebUpdateStatus()).state).toBe('unavailable');
    writeFileSync(statusFile, JSON.stringify({ ...idle, padding: 'x'.repeat(10_000) }));
    expect((await getWebUpdateStatus()).state).toBe('unavailable');
  });

  it('reads the status of the agent', async () => {
    writeFileSync(statusFile, JSON.stringify(idle));
    expect((await getWebUpdateStatus()).state).toBe('idle');
  });

  it('does not follow a link', async () => {
    const elsewhere = join(root, 'elsewhere.json');
    writeFileSync(elsewhere, JSON.stringify(idle));
    symlinkSync(elsewhere, statusFile);
    expect((await getWebUpdateStatus()).state).toBe('unavailable');
  });
});

describe('request, written by the app', () => {
  beforeEach(() => writeFileSync(statusFile, JSON.stringify(idle)));

  it('is one line the agent accepts, in a file of its own', async () => {
    await writeUpdateRequest('v1.7.2');
    const request = parseUpdateRequest(readFileSync(requestFile, 'utf8'));
    expect(request?.version).toBe('v1.7.2');
    expect(request?.id).toMatch(/^[a-f0-9]{16}$/);
    // Nothing left next to it, and nobody else reads it
    expect(readdirSync(requestDir)).toEqual(['request']);
    expect(statSync(requestFile).mode & 0o777).toBe(0o600);
  });

  it('gets a new id every time', async () => {
    await writeUpdateRequest('v1.7.2');
    const first = readFileSync(requestFile, 'utf8');
    await writeUpdateRequest('v1.7.2');
    expect(readFileSync(requestFile, 'utf8')).not.toBe(first);
  });

  it.each(['main', 'v1.7.2 && reboot', '../../etc/passwd', ''])('never writes "%s"', async (version) => {
    await expect(writeUpdateRequest(version)).rejects.toThrow();
    expect(readdirSync(requestDir)).toEqual([]);
  });

  it('fails without a folder to write in', async () => {
    process.env.UPDATE_AGENT_DIR = join(root, 'missing');
    await expect(writeUpdateRequest('v1.7.2')).rejects.toThrow();
  });

  it('shows as requested until the agent answers', async () => {
    await writeUpdateRequest('v1.7.2');
    expect(await getWebUpdateStatus()).toMatchObject({ state: 'requested', target: 'v1.7.2' });
    expect((await getWebUpdateStatus(Date.now() + PICKUP_MS + 5000)).state).toBe('unanswered');
  });

  it('shows the answer once the agent took it', async () => {
    await writeUpdateRequest('v1.7.2');
    const { id } = parseUpdateRequest(readFileSync(requestFile, 'utf8'))!;
    rmSync(requestFile);
    writeFileSync(
      statusFile,
      JSON.stringify({
        ...idle,
        state: 'running',
        requestId: id,
        from: 'v1.7.1',
        target: 'v1.7.2',
        step: 'installing',
        startedAt: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
      })
    );
    expect(await getWebUpdateStatus()).toMatchObject({ state: 'running', step: 'installing', from: 'v1.7.1' });
  });

  it('counts a request nobody took as nothing, and the next request replaces it', async () => {
    await writeUpdateRequest('v1.7.2');
    const old = (Date.now() - REQUEST_MAX_AGE_MS - 60_000) / 1000;
    utimesSync(requestFile, old, old);
    expect((await getWebUpdateStatus()).state).toBe('idle');
    // Reading the status deletes nothing: a delete decided on an earlier
    // read could remove a request written since
    expect(readdirSync(requestDir)).toEqual(['request']);

    await writeUpdateRequest('v1.7.3');
    expect(readdirSync(requestDir)).toEqual(['request']);
    expect(readFileSync(requestFile, 'utf8')).toMatch(/^v1\.7\.3 [a-f0-9]{16}\n$/);
    expect((await getWebUpdateStatus()).state).toBe('requested');
    rmSync(requestFile);
  });

  it('counts a request file that is not one as nothing', async () => {
    writeFileSync(requestFile, 'garbage\n');
    expect((await getWebUpdateStatus()).state).toBe('idle');
    expect(readdirSync(requestDir)).toEqual(['request']);
    rmSync(requestFile);
  });
});
