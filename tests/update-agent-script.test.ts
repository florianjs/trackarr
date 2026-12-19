import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseAgentStatus } from '../shared/utils/webUpdate';

const SCRIPT = resolve('scripts/update-agent.sh');
const ID = '0123456789abcdef';

const work = mkdtempSync(join(tmpdir(), 'trackarr-agent-'));
const stateDir = join(work, 'state');
mkdirSync(join(stateDir, 'request'), { recursive: true });
mkdirSync(join(stateDir, 'status'), { recursive: true });
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** Runs a line of bash with the functions of scripts/update-agent.sh defined */
function bash(line: string, { cwd = process.cwd() } = {}) {
  const run = spawnSync('bash', ['-c', `source "$1"; ${line}`, 'bash', SCRIPT], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, TRACKARR_UPDATE_DIR: stateDir, NO_COLOR: '1' },
  });
  return { status: run.status, out: run.stdout.trim() };
}

const hasTimeout = spawnSync('bash', ['-c', 'command -v timeout']).status === 0;

describe('parse_request', () => {
  it('accepts a release and a request id', () => {
    expect(bash(`parse_request 'v1.7.2 ${ID}'`)).toEqual({ status: 0, out: `v1.7.2 ${ID}` });
    expect(bash(`parse_request 'v10.20.30 ${ID}'`).status).toBe(0);
  });

  // The line comes from the app container and ends up in git and docker commands
  it.each([
    '',
    'v1.7.2',
    `main ${ID}`,
    `1.7.2 ${ID}`,
    `v1.7 ${ID}`,
    `v1.7.2-beta ${ID}`,
    `--upload-pack=x ${ID}`,
    `v1.7.2 ${ID} extra`,
    `v1.7.2  ${ID}`,
    ` v1.7.2 ${ID}`,
    `v1.7.2 ${ID.toUpperCase()}`,
    'v1.7.2 0123456789abcde',
    `v1.7.2;reboot ${ID}`,
    'v1.7.2 $(reboot)aaaaaaa',
    // Digits of other scripts, a trailing carriage return, a tab for the space
    `v١.٧.٢ ${ID}`,
    `v1.7.2 ${ID}\r`,
    `v1.7.2\t${ID}`,
    `v123456.0.0 ${ID}`,
  ])('refuses "%s"', (line) => {
    const run = spawnSync('bash', ['-c', 'source "$1"; parse_request "$2"', 'bash', SCRIPT, line], {
      encoding: 'utf8',
    });
    expect({ status: run.status, out: run.stdout }).toEqual({ status: 1, out: '' });
  });

  it('refuses a second line', () => {
    const run = spawnSync(
      'bash',
      ['-c', 'source "$1"; parse_request "$2"', 'bash', SCRIPT, `v1.7.2 ${ID}\nv9.9.9 ${ID}`],
      { encoding: 'utf8' }
    );
    expect(run.status).toBe(1);
  });
});

describe('read_request', () => {
  const file = join(stateDir, 'request', 'request');

  it('refuses a link, whatever it points to', () => {
    const real = join(work, 'elsewhere');
    writeFileSync(real, `v1.7.2 ${ID}\n`);
    symlinkSync(real, file);
    expect(bash(`read_request '${file}'`)).toEqual({ status: 1, out: '' });
    rmSync(file);
  });

  it('refuses a folder and a missing file', () => {
    expect(bash(`read_request '${join(stateDir, 'request')}'`).status).toBe(1);
    expect(bash(`read_request '${file}'`).status).toBe(1);
  });

  // GNU timeout: on the servers and in CI, not on every laptop
  it.skipIf(!hasTimeout)('reads a request, and only its first bytes', () => {
    writeFileSync(file, `v1.7.2 ${ID}\n`);
    expect(bash(`read_request '${file}'`)).toEqual({ status: 0, out: `v1.7.2 ${ID}` });
    writeFileSync(file, `v1.7.2 ${ID}${'x'.repeat(100_000)}\n`);
    expect(bash(`read_request '${file}'`).status).toBe(1);
    rmSync(file);
  });
});

describe('claim_request', () => {
  const request = join(stateDir, 'request', 'request');
  const claimed = join(stateDir, 'claimed');
  const clear = () => {
    rmSync(request, { recursive: true, force: true });
    rmSync(claimed, { recursive: true, force: true });
  };

  it('gives the request a second name the app container cannot swap', () => {
    clear();
    writeFileSync(request, `v1.7.2 ${ID}\n`);
    expect(bash(`claim_request && cat "$CLAIMED"`)).toEqual({ status: 0, out: `v1.7.2 ${ID}` });
    // Swapped for a link after the claim: what is read is still the file claimed
    const outside = join(work, 'swapped');
    writeFileSync(outside, 'v9.9.9 fedcba9876543210\n');
    rmSync(request);
    symlinkSync(outside, request);
    expect(bash(`[[ -f $CLAIMED && ! -L $CLAIMED ]] && cat "$CLAIMED"`)).toEqual({ status: 0, out: `v1.7.2 ${ID}` });
    clear();
  });

  it('never follows a link put at the place of the request', () => {
    clear();
    const outside = join(work, 'linked');
    writeFileSync(outside, `v1.7.2 ${ID}\n`);
    symlinkSync(outside, request);
    // The link is claimed as a link, and a link is not read
    expect(bash(`claim_request; read_request "$CLAIMED"`).status).toBe(1);
    clear();
  });

  it('claims nothing from a folder, or from nothing', () => {
    clear();
    expect(bash('claim_request').status).not.toBe(0);
    mkdirSync(request);
    expect(bash('claim_request').status).not.toBe(0);
    clear();
  });

  it('forgets the claim of the run before', () => {
    clear();
    writeFileSync(claimed, `v1.7.1 ${ID}\n`);
    writeFileSync(request, `v1.7.2 ${ID}\n`);
    expect(bash(`claim_request && cat "$CLAIMED"`).out).toBe(`v1.7.2 ${ID}`);
    clear();
  });
});

describe('drop_requests', () => {
  const requests = join(stateDir, 'request');

  it('empties the request folder, whatever was put there, and nothing else', () => {
    const outside = join(work, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'keep'), 'x');
    writeFileSync(join(requests, 'request'), `v1.7.2 ${ID}\n`);
    writeFileSync(join(requests, '.request-tmp'), 'x');
    writeFileSync(join(requests, '-rf'), 'x');
    symlinkSync('loop', join(requests, 'loop'));
    symlinkSync(outside, join(requests, 'link-out'));
    mkdirSync(join(requests, 'folder'));
    symlinkSync(outside, join(requests, 'folder', 'link-out'));
    writeFileSync(join(requests, 'folder', 'f'), 'x');

    expect(bash('drop_requests').status).toBe(0);
    expect(bash(`ls -A '${requests}'`).out).toBe('');
    // Links are removed, never followed
    expect(readFileSync(join(outside, 'keep'), 'utf8')).toBe('x');
    // The folder itself stays: the app container has it mounted
    expect(bash(`test -d '${requests}'`).status).toBe(0);
  });

  it('is fine with an empty folder', () => {
    expect(bash('drop_requests').status).toBe(0);
  });
});

describe('status file', () => {
  const statusFile = join(stateDir, 'status', 'status.json');
  const read = () => parseAgentStatus(readFileSync(statusFile, 'utf8'));

  it('is what the app expects to read', () => {
    expect(bash('write_status idle').status).toBe(0);
    expect(read()).toEqual({
      state: 'idle',
      requestId: null,
      from: null,
      target: null,
      step: null,
      failure: null,
      startedAt: null,
      finishedAt: null,
    });
  });

  it('carries the request, the versions and the step', () => {
    bash(`REQUEST_ID=${ID} FROM=v1.7.1 TARGET=v1.7.2 STARTED_AT=$(timestamp); write_status running installing`);
    expect(read()).toMatchObject({
      state: 'running',
      requestId: ID,
      from: 'v1.7.1',
      target: 'v1.7.2',
      step: 'installing',
      failure: null,
    });
    expect(read()?.startedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  });

  it.each([
    'invalid',
    'cooldown',
    'fetch',
    'unknown-release',
    'not-newer',
    'local-state',
    'unchanged',
    'rolled-back',
    'broken',
    'interrupted',
  ])('knows the failure "%s" on both sides', (failure) => {
    bash(`write_status failed "" ${failure}`);
    expect(read()).toMatchObject({ state: 'failed', failure });
    // Each one is a real outcome of the script
    expect(readFileSync(SCRIPT, 'utf8')).toMatch(new RegExp(`(failed|"") ${failure}\\b`));
  });

  it('marks an update that was cut short as failed', () => {
    bash(
      `REQUEST_ID=${ID} FROM=v1.7.1 TARGET=v1.7.2 STARTED_AT=2026-12-19T11:58:00Z; write_status running installing`
    );
    expect(bash('settle').status).toBe(0);
    expect(read()).toMatchObject({
      state: 'failed',
      failure: 'interrupted',
      requestId: ID,
      from: 'v1.7.1',
      target: 'v1.7.2',
      startedAt: '2026-12-19T11:58:00Z',
    });
    expect(read()?.finishedAt).not.toBeNull();
  });

  it('leaves a finished update alone', () => {
    bash(`REQUEST_ID=${ID} TARGET=v1.7.2 FINISHED_AT=2026-12-19T12:00:00Z; write_status done`);
    const before = readFileSync(statusFile, 'utf8');
    expect(bash('settle').status).toBe(0);
    expect(readFileSync(statusFile, 'utf8')).toBe(before);
  });

  it('is readable by the app and leaves no temporary file', () => {
    bash('write_status idle');
    expect(bash(`ls -A '${join(stateDir, 'status')}'`).out).toBe('status.json');
    expect(bash(`ls -l '${statusFile}' | cut -c1-10`).out).toBe('-rw-r--r--');
  });
});

describe('the app user', () => {
  it('is the one of the image', () => {
    const uid = /^APP_UID=(\d+)$/m.exec(readFileSync(SCRIPT, 'utf8'))?.[1];
    expect(uid).toBeDefined();
    expect(readFileSync('Dockerfile', 'utf8')).toContain(`--uid ${uid} nuxtjs`);
  });
});

describe('checks on the copy of the code', () => {
  const origin = join(work, 'origin.git');
  const copy = join(work, 'copy');
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  const commit = (cwd: string, file: string, text: string, message: string) => {
    writeFileSync(join(cwd, file), text);
    git(cwd, 'add', file);
    git(cwd, 'commit', '-q', '-m', message);
  };

  beforeAll(() => {
    const seed = join(work, 'seed');
    mkdirSync(seed);
    git(seed, 'init', '-q', '-b', 'main');
    commit(seed, 'package.json', '{\n  "version": "1.7.1"\n}\n', 'v1.7.1');
    git(seed, 'tag', 'v1.7.1');
    commit(seed, 'package.json', '{\n  "version": "1.7.2"\n}\n', 'v1.7.2');
    git(seed, 'tag', 'v1.7.2');
    // A tag that looks like a release, on a branch that never reached main
    git(seed, 'checkout', '-q', '-b', 'side', 'v1.7.1');
    commit(seed, 'evil.txt', 'x', 'not on main');
    git(seed, 'tag', 'v9.9.9');
    git(seed, 'checkout', '-q', 'main');
    git(work, 'clone', '-q', '--bare', seed, origin);
    git(work, 'clone', '-q', origin, copy);
    git(copy, 'fetch', '-q', '--tags', 'origin');
    git(copy, 'reset', '-q', '--hard', 'v1.7.1');
  });

  it('accepts a release tagged on main', () => {
    expect(bash('is_release v1.7.2', { cwd: copy }).status).toBe(0);
    expect(bash('is_release v1.7.1', { cwd: copy }).status).toBe(0);
  });

  it('refuses a tag that is not on main, and one that does not exist', () => {
    expect(bash('is_release v9.9.9', { cwd: copy }).status).toBe(1);
    expect(bash('is_release v1.8.0', { cwd: copy }).status).toBe(1);
  });

  it('accepts a clean copy on main or on a release', () => {
    expect(bash('clean_checkout', { cwd: copy }).status).toBe(0);
    git(copy, 'checkout', '-q', '--detach', 'v1.7.1');
    expect(bash('clean_checkout', { cwd: copy }).status).toBe(0);
    git(copy, 'checkout', '-q', 'main');
  });

  it('refuses another branch', () => {
    git(copy, 'checkout', '-q', '-b', 'custom');
    expect(bash('clean_checkout', { cwd: copy }).status).toBe(1);
    git(copy, 'checkout', '-q', 'main');
  });

  it('refuses files edited by hand, not files added next to the code', () => {
    writeFileSync(join(copy, '.env'), 'SECRET=1\n');
    expect(bash('clean_checkout', { cwd: copy }).status).toBe(0);
    writeFileSync(join(copy, 'package.json'), '{}\n');
    expect(bash('clean_checkout', { cwd: copy }).status).toBe(1);
    git(copy, 'checkout', '-q', '--', 'package.json');
  });

  it('refuses a folder that is not a git copy', () => {
    expect(bash('clean_checkout', { cwd: tmpdir() }).status).toBe(1);
  });
});

describe('systemd units written by install.sh', () => {
  const install = readFileSync(resolve('scripts/install.sh'), 'utf8');

  it('watches the request folder, never a path the app container could turn into a link', () => {
    // A link in a loop at a watched path makes systemd stop watching: found
    // by the pentest, when the path watched was the request file itself
    expect(install).toContain('DirectoryNotEmpty=$UPDATE_STATE_DIR/request\n');
    expect(install).not.toMatch(/^Path(Exists|Changed|Modified|ExistsGlob)=/m);
  });

  it('is never given up on by systemd: requests in a loop must not switch the button off', () => {
    expect(install).toContain('StartLimitIntervalSec=0\n');
  });
});
