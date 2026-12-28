import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SCRIPT = resolve('scripts/rollback.sh');

/** Runs a line of bash with the functions of scripts/rollback.sh defined */
function bash(line: string, { cwd = process.cwd(), input = '' } = {}) {
  const run = spawnSync('bash', ['-c', `source "$1"; ${line}`, 'bash', SCRIPT], {
    cwd,
    input,
    encoding: 'utf8',
  });
  return { status: run.status, out: run.stdout.trim() };
}

describe('normalize_version', () => {
  it.each([
    ['1.6.0', 'v1.6.0'],
    ['v1.6.0', 'v1.6.0'],
    ['v10.20.30', 'v10.20.30'],
  ])('%s is %s', (given, expected) => {
    expect(bash(`normalize_version '${given}'`)).toEqual({ status: 0, out: expected });
  });

  // It ends up in git and docker commands
  it.each(['main', 'v1.6', '1.6.0-beta', '--force', 'v1.6.0 x', ''])('refuses "%s"', (given) => {
    expect(bash(`normalize_version '${given}'`)).toEqual({ status: 1, out: '' });
  });
});

describe('version_lt', () => {
  it.each([
    ['v1.6.0', 'v1.6.1', true],
    ['v1.9.0', 'v1.10.0', true],
    ['v1.6.1', 'v1.6.0', false],
    ['v1.6.1', 'v1.6.1', false],
  ])('%s older than %s: %s', (a, b, expected) => {
    expect(bash(`version_lt ${a} ${b}`).status === 0).toBe(expected);
  });
});

describe('package_version', () => {
  it('reads the version of the package, not of a dependency', () => {
    const input = JSON.stringify({ name: 'trackarr', version: '1.6.2', x: { version: '9.9.9' } }, null, 2);
    expect(bash('package_version', { input }).out).toBe('v1.6.2');
  });

  it('reads the real package.json', () => {
    expect(bash('package_version < package.json').out).toMatch(/^v\d+\.\d+\.\d+$/);
  });
});

describe('versions_to_prune', () => {
  const input = 'v1.9.0\nv1.10.0\nv1.8.0\nv1.7.0\n';

  it('keeps the two newest', () => {
    expect(bash('versions_to_prune', { input }).out.split('\n')).toEqual(['v1.8.0', 'v1.7.0']);
  });

  it('never removes the version running now', () => {
    expect(bash('versions_to_prune v1.7.0', { input }).out).toBe('v1.8.0');
  });
});

describe('fetch_releases', () => {
  it('brings the tags that "git pull origin main" leaves behind', () => {
    const root = mkdtempSync(join(tmpdir(), 'trackarr-releases-'));
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    try {
      git(root, 'init', '-b', 'main', 'origin');
      const origin = join(root, 'origin');
      git(origin, 'commit', '--allow-empty', '-m', 'one');
      git(root, 'clone', 'origin', 'server');
      const server = join(root, 'server');
      git(origin, 'commit', '--allow-empty', '-m', 'two');
      git(origin, 'tag', 'v1.0.1');
      git(server, 'pull', 'origin', 'main');
      git(server, 'tag', '-l').split('\n').filter(Boolean).forEach((tag) => git(server, 'tag', '-d', tag));

      expect(bash('fetch_releases', { cwd: server }).status).toBe(0);
      expect(git(server, 'tag')).toBe('v1.0.1');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// The app applies its schema on start: an older one drops what it does not know
describe('schema_changed', () => {
  let repo: string;

  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), 'trackarr-rollback-'));
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], {
        cwd: repo,
        stdio: 'ignore',
      });
    const release = (tag: string, file: string) => {
      mkdirSync(dirname(join(repo, file)), { recursive: true });
      writeFileSync(join(repo, file), tag);
      git('add', '-A');
      git('commit', '-m', tag);
      git('tag', tag);
    };
    git('init');
    release('v1.0.0', 'server/db/schema.ts');
    release('v1.1.0', 'server/db/migrations/0040_x.sql');
    release('v1.1.1', 'app/app.vue');
    release('v1.2.0', 'server/db/migrations/0041_federation.sql');
    release('v1.2.1', 'app/app.vue');
    release('v1.3.0', 'server/db/migrations/federation-hooks.sql');
    release('v1.3.1', 'server/db/migrations/federation-hooks.sql');
    release('v1.3.2', 'server/db/migrations/0041_federation.sql');
    git('checkout','-q','v1.1.1');
  });
  afterAll(() => rmSync(repo, { recursive: true, force: true }));

  it('is false when only the code moved', () => {
    expect(bash('schema_changed v1.1.0 v1.1.1', { cwd: repo }).status).toBe(1);
  });

  it('checks for missing federation migrations on disk and in the running tag', () => {
    expect(bash('loses_federation_schema v1.1.1 v1.2.0', {cwd:repo}).status).toBe(0);
    expect(bash('loses_federation_schema v1.2.0 v1.2.1', {cwd:repo}).status).toBe(1);
    expect(bash('git checkout -q v1.2.1 && loses_federation_schema v1.1.1 v1.1.1', {cwd:repo}).status).toBe(0);
    execFileSync('git',['checkout','-q','v1.1.1'],{cwd:repo});
  });

  it('blocks replacing installed federation hooks or migrations under the same name', () => {
    expect(bash('loses_federation_schema v1.3.0 v1.3.1', {cwd:repo}).status).toBe(0);
    expect(bash('loses_federation_schema v1.3.1 v1.3.2', {cwd:repo}).status).toBe(0);
    expect(bash('loses_federation_schema v1.3.1 v1.3.1', {cwd:repo}).status).toBe(1);
  });

  it('is true when a migration was added', () => {
    expect(bash('schema_changed v1.0.0 v1.1.1', { cwd: repo }).status).toBe(0);
  });

  it('looks at the running version too, when the code here is already older', () => {
    execFileSync('git', ['checkout', '-q', 'v1.0.0'], { cwd: repo });
    expect(bash('schema_changed v1.0.0 v1.1.1', { cwd: repo }).status).toBe(0);
    expect(bash('schema_changed v1.0.0 v1.0.0', { cwd: repo }).status).toBe(1);
  });
});

describe('rollback --backup', () => {
  let dir: string;
  const run = (status: number) => {
    dir = mkdtempSync(join(tmpdir(), 'trackarr-hold-'));
    try {
      writeFileSync(join(dir, 'restore.sh'), `[[ $1 == --verify ]] || exit ${status}\n`);
      return bash(`
        for name in fetch_releases git supports_legacy_import_policy keep_images hold_images prepare_images release_images; do eval "$name() { :; }"; done
        running_version() { echo v1.2.0; }
        schema_changed() { return 1; }
        wait_until_healthy() { echo waited; }
        SCRIPT_DIR='${dir}' TARGET=v1.1.0 MIN_VERSION=v1.0.0 BACKUP=dump IDENTITY= KEEP_DATABASE=false REBUILD=false ASSUME_YES=true
        COMPOSE=(false)
        rollback`);
    } finally {
      rmSync(dir, { recursive: true });
    }
  };
  it('starts waiting for the services only after a complete restore', () => {
    const { status, out } = run(0);
    expect(status).toBe(0);
    expect(out).toContain('waited');
  });
  it.each([3, 1])('stops with status %i when the services were left stopped', (code) => {
    const { status, out } = run(code);
    expect(status).toBe(code);
    expect(out).not.toContain('waited');
  });
});

describe('rollback legacy import policy', () => {
  function run(
    live: 't' | 'f',
    stopped: 't' | 'f',
    backup?: 't' | 'f',
    { running = ['app', 'tracker'], dumpExit = 0, restoreExit = 0 }: {
      running?: string[];
      dumpExit?: number;
      restoreExit?: number;
    } = {},
  ) {
    const root = mkdtempSync(join(tmpdir(), 'trackarr-rollback-legacy-'));
    const trace = join(root, 'trace');
    try {
      writeFileSync(trace, '');
      copyFileSync(resolve('scripts/db-legacy-import-policy.sql'), join(root, 'db-legacy-import-policy.sql'));
      writeFileSync(join(root, 'restore.sh'), `
        if [[ "$1" == --verify ]]; then
          [[ "$*" == *--require-legacy-imports* ]] || exit 91
          printf 'verify\\n' >> '${trace}'
          [[ '${backup ?? ''}' == t ]]
        else
          [[ " $* " == *' --no-safety-backup '* ]] || exit 92
          printf 'restore\\n' >> '${trace}'
          exit '${restoreExit}'
        fi
      `);
      writeFileSync(join(root, 'backup.sh'), `
        printf 'backup:%s\\n' "$BACKUP_UPLOADS" >> '${trace}'
        [[ "$BACKUP_UPLOADS" == false && "$BACKUP_RETENTION_DAYS" == 0 ]] || exit 93
        exit '${dumpExit}'
      `);
      const { status } = bash(`
        for name in fetch_releases git keep_images hold_images prepare_images release_images; do eval "$name() { :; }"; done
        supports_legacy_import_policy() { return 1; }
        running_version() { echo v2.6.1; }
        schema_changed() { return 1; }
        image_id() { return 1; }
        wait_until_healthy() { return 0; }
        mock_compose() {
          case "$1" in
            exec)
              cat > /dev/null
              printf 'policy\\n' >> '${trace}'
              if [[ -e '${root}/stopped' ]]; then echo '${stopped}'; else echo '${live}'; fi ;;
            ps) printf '%s\\n' ${running.map(service => `'${service}'`).join(' ')} ;;
            stop) printf 'stop\\n' >> '${trace}'; touch '${root}/stopped' ;;
            start) printf 'restart:%s\\n' "$*" >> '${trace}' ;;
            up) printf 'start\\n' >> '${trace}' ;;
            *) return 90 ;;
          esac
        }
        SCRIPT_DIR='${root}' TARGET=v2.6.0 BACKUP='${backup ? 'archive' : ''}' IDENTITY= KEEP_DATABASE=false REBUILD=false ASSUME_YES=true
        COMPOSE=(mock_compose) LOG_FILE='${root}/rollback.log'
        export BACKUP_UPLOADS=true
        rollback`);
      return { status, steps: readFileSync(trace, 'utf8').trim().split('\n') };
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  it('refuses an older target before stopping services when legacy keys are disabled', () => {
    expect(run('f', 'f')).toEqual({ status: 1, steps: ['policy'] });
  });

  it('rechecks after stopping writers and never starts a target that cannot enforce the policy', () => {
    expect(run('t', 'f')).toEqual({ status: 1, steps: ['policy', 'stop', 'policy', 'restart:start app tracker'] });
  });

  it('only restarts containers that were already running when preparation is cancelled', () => {
    expect(run('t', 'f', undefined, { running: ['app'] })).toEqual({ status: 1, steps: ['policy', 'stop', 'policy', 'restart:start app'] });
    expect(run('t', 'f', undefined, { running: [] })).toEqual({ status: 1, steps: ['policy', 'stop', 'policy'] });
  });

  it('starts the older target after both checks pass', () => {
    expect(run('t', 't')).toEqual({ status: 0, steps: ['policy', 'stop', 'policy', 'start'] });
  });

  it('requires an older-target policy check on a backup before stopping services', () => {
    expect(run('t', 't', 'f')).toEqual({ status: 1, steps: ['policy', 'verify'] });
  });

  it('takes a database-only safety backup after stopping the app for an older target', () => {
    expect(run('t', 't', 't')).toEqual({
      status: 0, steps: ['policy', 'verify', 'stop', 'policy', 'backup:false', 'restore'],
    });
  });

  it('restarts previous services if the safety backup fails before a restore', () => {
    expect(run('t', 't', 't', { running: ['app'], dumpExit: 1 })).toEqual({
      status: 1, steps: ['policy', 'verify', 'stop', 'policy', 'backup:false', 'restart:start app'],
    });
  });

  it('leaves services stopped if restoration fails after the safety backup', () => {
    expect(run('t', 't', 't', { restoreExit: 1 })).toEqual({
      status: 1, steps: ['policy', 'verify', 'stop', 'policy', 'backup:false', 'restore'],
    });
  });
});

describe('runs_on_newer_schema', () => {
  it.each([
    ['v1.6.2', false],
    ['v2.5.4', false],
    ['v2.5.5', true],
    ['v3.0.0', true],
    ['v10.0.0', true],
  ])('%s keeps a newer database whole: %s', (version, expected) => {
    expect(bash(`runs_on_newer_schema ${version}`).status === 0).toBe(expected);
  });
});
