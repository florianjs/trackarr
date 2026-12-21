import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = resolve('scripts/diagnose.sh');
let cwd: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const file = (name: string, value: string) => writeFileSync(join(cwd, name), value);
function mock(name: string, body: string) {
  writeFileSync(join(cwd, 'bin', name), '#!/bin/sh\necho PRIVATE-error >&2\n' + body, { mode: 0o755 });
}

function report(...args: string[]) {
  const result = spawnSync('bash', [script, ...args], {
    cwd, encoding: 'utf8',
    env: { ...process.env, PATH: join(cwd, 'bin') + ':' + process.env.PATH, DOCKER_CONTEXT: 'PRIVATE' },
  });
  expect(result.status).toBe(0);
  expect(result.stderr).toBe('');
  expect(result.stdout).not.toMatch(/PRIVATE|192\.0\.2\.1|https?:|@example|[a-f0-9]{40}/i);
  return result.stdout;
}

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'PRIVATE-checkout-'));
  mkdirSync(join(cwd, 'bin'));
  file('docker-compose.prod.yml', 'PRIVATE');
  file('package.json', '{\n  "version": "1.6.2",\n  "other": "PRIVATE"\n}');
  file('.env', 'PASSWORD=PRIVATE\nDOMAIN=192.0.2.1\ntouch executed');
  mock('docker', 'exit 1');
  mock('systemctl', 'echo PRIVATE; exit 1');
  mock('curl', 'touch contacted; echo \'  "version": "2.0.0"\'');
});
afterEach(() => rmSync(cwd, { force: true, recursive: true }));

describe('support report', () => {
  it('detects an overlapping edit without disclosing files, origin, branch or commit messages', () => {
    git('init', '-q', '-b', 'PRIVATE-branch');
    git('config', 'user.name', 'test');
    git('config', 'user.email', 'test@example.org');
    git('config', 'commit.gpgsign', 'false');
    git('remote', 'add', 'origin', 'https://PRIVATE@example.org/PRIVATE.git');
    file('PRIVATE\nconfig', 'old');
    git('add', 'PRIVATE\nconfig', 'package.json');
    git('commit', '-qm', 'PRIVATE-base');
    git('switch', '-qc', 'upstream');
    file('PRIVATE\nconfig', 'new');
    git('commit', '-qam', 'PRIVATE-update');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    git('switch', '-q', 'PRIVATE-branch');
    file('PRIVATE\nconfig', 'local');
    file('package.json', '  "version": "1.6.2"');
    git('add', 'package.json');
    const before = git('status', '--porcelain');
    const log = report();
    expect(log).toContain('Modified tracked files 2');
    expect(log).toContain('behind 1');
    expect(log).toContain('1 modified file(s) also changed upstream');
    expect(git('status', '--porcelain')).toBe(before);
    expect(readFileSync(join(cwd, 'PRIVATE\nconfig'), 'utf8')).toBe('local');
  });

  it('reports absent Git and Docker, does not source .env or contact GitHub by default', () => {
    const log = report();
    expect(log).toContain('Git metadata missing');
    expect(log).toContain('Local Docker unavailable');
    expect(log).toContain('Checkout version 1.6.2');
    for (const name of ['executed', 'contacted']) {
      expect(() => readFileSync(join(cwd, name))).toThrow();
    }
    expect(report('--check-main')).toContain('Official main package version 2.0.0');
  });

  it('reports mismatched builds and validates service fields before printing', () => {
    mock('docker', `
[ "$1" = --host ] && [ "$2" = unix:///var/run/docker.sock ] || exit 1
shift 2
case "$*" in
  version*) echo '29.1.0-PRIVATE' ;;
  compose*) echo 'v2.39.0' ;;
  "exec trackarr-app cat /app/package.json") echo '  "version": "1.5.0"' ;;
  "inspect "*"{{.Image}}"*) echo PRIVATE-old ;;
  "image inspect"*) echo PRIVATE-new ;;
  "inspect "*"trackarr-db") echo 'restarting unhealthy 5 true' ;;
  "inspect "*) echo 'PRIVATE PRIVATE PRIVATE PRIVATE' ;;
  *) exit 1 ;;
esac`);
    const log = report();
    expect(log).toContain('Docker Engine 29.1.0');
    expect(log).toContain('db — restarting, health unhealthy, restarts 5, OOM killed true');
    expect(log).toContain('Running app version 1.5.0');
    expect(log).toContain('Checkout and running app differ');
    expect(log).toContain('different image');
  });
});
