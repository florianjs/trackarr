import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = resolve('scripts/install.sh');

let work: string;
let origin: string;
let install: string;

function git(cwd: string, ...args: string[]) {
  return execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  ).trim();
}

function commit(name: string, tag?: string) {
  writeFileSync(join(origin, 'version'), name);
  git(origin, 'add', '.');
  git(origin, 'commit', '-qm', name);
  if (tag) git(origin, 'tag', tag);
}

/** Runs setup_repository, as the downloaded installer does */
function setup(branch = '') {
  const run = spawnSync('bash', ['-c', 'source "$1"; RUNNING_FROM_REPO=""; setup_repository', 'bash', SCRIPT], {
    cwd: work,
    encoding: 'utf8',
    env: {
      ...process.env,
      INSTALL_DIR: install,
      REPO_URL: origin,
      BRANCH: branch,
      LOG_FILE: join(work, 'log'),
      NO_COLOR: '1',
    },
  });
  return { status: run.status, out: run.stdout + run.stderr };
}

const installed = () => git(install, 'log', '-1', '--format=%s');
const branch = () => git(install, 'rev-parse', '--abbrev-ref', 'HEAD');

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'trackarr-install-'));
  origin = join(work, 'origin');
  install = join(work, 'install');
  git(work, 'init', '-q', '-b', 'main', origin);
  commit('one', 'v1.9.0');
  commit('two', 'v1.10.0');
  commit('unreleased');
});
afterEach(() => rmSync(work, { recursive: true, force: true }));

describe('OAuth clients read back from .env', () => {
  const read = (env: string) => {
    writeFileSync(join(work, '.env'), env);
    return execFileSync('bash', ['-c', 'source "$1"; existing_quoted_value MCP_OAUTH_CLIENTS', 'bash', SCRIPT], {
      encoding: 'utf8',
      env: { ...process.env, INSTALL_DIR: work },
    });
  };

  it.each([
    ['one line', `'[{"id":"a"}]'`],
    ['several lines', `'[\n  {\n    "id": "a"\n  }\n]'`],
    ['an escaped apostrophe', `'[\n  {"id":"a","name":"Alice\\'s client",\n  "redirectUris":["https://example.org/cb"]}\n]'`],
    ['double quotes', '"[\n  {\\"id\\":\\"a\\"}\n]"'],
    ['no quotes', '[{"id":"a"}]'],
  ])('keeps the whole value: %s', (_case, value) => {
    expect(read(`A=1\nMCP_OAUTH_CLIENTS=${value}\nB='2'\n`)).toBe(value + '\n');
  });

  it('reads the last assignment, as Compose does', () => {
    expect(read("MCP_OAUTH_CLIENTS='[\n{\"id\":\"removed\"}\n]'\nMCP_OAUTH_CLIENTS='[]'\n")).toBe("'[]'\n");
  });

  it('ignores spaces before the opening quote', () => {
    expect(read("MCP_OAUTH_CLIENTS= '[\n{\"id\":\"a\"}\n]'\nB=2\n")).toBe("'[\n{\"id\":\"a\"}\n]'\n");
  });

  it('is empty when unset or commented out', () => {
    expect(read("# MCP_OAUTH_CLIENTS='[]'\nB=2\n")).toBe('');
  });
});

describe('.env rewritten by create_env_file', () => {
  it('keeps the last value of each optional setting', () => {
    const clients = `'[\n  {"id":"a"}\n]'`;
    const names = ['MCP_ORIGIN', 'MCP_OAUTH_COOKIE_KEY', 'STAFF_VPN_EXITS', 'TRUSTED_PROXIES', 'HONEYPOT_BAN'];
    writeFileSync(join(work, '.env'), [
      ...names.map(name => `${name}=old`), "MCP_OAUTH_CLIENTS='[]'",
      ...names.map(name => `${name}=new-${name}`), `MCP_OAUTH_CLIENTS= ${clients}`, '',
    ].join('\n'));
    // Settings asked by the installer are not under test: left empty
    const run = spawnSync('bash', ['-c', 'source "$1"; set +u; docker() { :; }; create_env_file', 'bash', SCRIPT], {
      encoding: 'utf8',
      env: { ...process.env, INSTALL_DIR: work, NO_COLOR: '1' },
    });
    expect(run.status, run.stderr).toBe(0);
    const env = readFileSync(join(work, '.env'), 'utf8');
    for (const name of names) expect(env).toContain(`\n${name}=new-${name}\n`);
    expect(env).toContain(`\nMCP_OAUTH_CLIENTS=${clients}\n`);
    expect(env).not.toContain('=old');
  });

  it('generates secrets that fit on one line', () => {
    // openssl wraps its output every 64 characters. A stripped "/" on the
    // first line used to bring that line break into the secret.
    const wrapped = `/${'a'.repeat(63)}\\n${'b'.repeat(22)}==\\n`;
    const run = spawnSync('bash', ['-c', `source "$1"; set +u; docker() { :; }
      openssl() { [[ "$2" == -base64 ]] && printf '${wrapped}' || echo ${'c'.repeat(64)}; }
      generate_secrets >/dev/null; printf '%s|%s' "$IP_HASH_SECRET" "$NUXT_SESSION_SECRET"`, 'bash', SCRIPT], {
      encoding: 'utf8',
      env: { ...process.env, INSTALL_DIR: work, NO_COLOR: '1' },
    });
    expect(run.status, run.stderr).toBe(0);
    const secret = 'a'.repeat(63) + 'b';
    expect(run.stdout).toBe(`${secret}|${secret}`);
  });
});

describe('.env that Compose cannot read', () => {
  const check = (composeStatus: number, previous: string) => {
    writeFileSync(join(work, '.env'), 'NEW=1\n');
    const run = spawnSync('bash', ['-c', 'source "$1"; mkdir -p "$INSTALL_DIR/secrets"; docker() { echo "bad line SECRET"; return "$STATUS"; }; check_env_file "$PREVIOUS"', 'bash', SCRIPT], {
      encoding: 'utf8',
      env: { ...process.env, INSTALL_DIR: work, STATUS: String(composeStatus), PREVIOUS: previous, NO_COLOR: '1' },
    });
    return { status: run.status, out: run.stdout + run.stderr, env: readFileSync(join(work, '.env'), 'utf8') };
  };

  it('keeps the new file when it is valid', () => {
    expect(check(0, 'OLD=1\nx')).toMatchObject({ status: 0, env: 'NEW=1\n' });
  });

  it('puts the previous file back, whole, and prints no secret', () => {
    const run = check(1, 'OLD=1\nx');
    expect(run).toMatchObject({ status: 1, env: 'OLD=1\n' });
    expect(run.out).toContain('previous .env was put back');
    expect(run.out).not.toContain('SECRET');
  });
});

describe('version set up by install.sh', () => {
  it('installs the latest release, on the main branch', () => {
    expect(setup().status).toBe(0);
    expect(installed()).toBe('two');
    expect(branch()).toBe('main');
  });

  it('installs the development version with BRANCH=main', () => {
    expect(setup('main').status).toBe(0);
    expect(installed()).toBe('unreleased');
  });

  it('installs a given release with BRANCH=<tag>', () => {
    expect(setup('v1.9.0').status).toBe(0);
    expect(installed()).toBe('one');
  });

  it('updates to the new release, not past it', () => {
    setup();
    commit('three', 'v1.11.0');
    commit('unreleased again');
    expect(setup().status).toBe(0);
    expect(installed()).toBe('three');
    expect(branch()).toBe('main');
  });

  it('leaves a copy ahead of the latest release where it is', () => {
    setup('main');
    const run = setup();
    expect(run.status).toBe(0);
    expect(run.out).toContain('already ahead of v1.10.0');
    expect(installed()).toBe('unreleased');
  });

  it('goes forward again after a rollback', () => {
    setup();
    git(install, 'checkout', '-q', '--detach', 'v1.9.0');
    expect(setup().status).toBe(0);
    expect(installed()).toBe('two');
    expect(branch()).toBe('main');
  });

  it('goes from a given release to the latest one, not past it', () => {
    setup('v1.9.0');
    expect(branch()).toBe('main');
    expect(setup().status).toBe(0);
    expect(installed()).toBe('two');
  });

  it('starts main from the code here when the copy has no main branch', () => {
    setup('v1.9.0');
    git(install, 'checkout', '-q', '--detach');
    git(install, 'branch', '-qD', 'main');
    expect(setup().status).toBe(0);
    expect(installed()).toBe('two');
    expect(branch()).toBe('main');
  });

  it('keeps commits made by hand on a detached copy without main', () => {
    setup('v1.9.0');
    git(install, 'checkout', '-q', '--detach');
    git(install, 'branch', '-qD', 'main');
    git(install, 'commit', '-q', '--allow-empty', '-m', 'by hand');
    const run = setup();
    expect(run.status).toBe(0);
    expect(run.out).toContain('code NOT updated');
    expect(installed()).toBe('by hand');
  });

  it('ignores a pre-release', () => {
    commit('candidate', 'v2.0.0-rc.1');
    expect(setup().status).toBe(0);
    expect(installed()).toBe('two');
  });

  it('ignores a release that is not on main', () => {
    git(origin, 'checkout', '-qb', 'side');
    commit('side', 'v9.0.0');
    git(origin, 'checkout', '-q', 'main');
    expect(setup().status).toBe(0);
    expect(installed()).toBe('two');
  });

  it('uses main when the repository has no release', () => {
    git(origin, 'tag', '-d', 'v1.9.0', 'v1.10.0');
    const run = setup();
    expect(run.status).toBe(0);
    expect(run.out).toContain('No release found');
    expect(installed()).toBe('unreleased');
  });
});

describe('documented update command', () => {
  const merge = readFileSync(resolve('README.md'), 'utf8').match(/^git merge --ff-only .*\)"/m)?.[0] ?? '';
  const update = () =>
    spawnSync('bash', ['-c', `git checkout main && git fetch --tags origin && ${merge}`], { cwd: install }).status;

  it.each([
    ['doc/guide/getting-started.md', 1],
    ['doc/guide/rollback.md', 1],
    ['doc/guide/security.md', 1],
    ['server/api/admin/system/update.get.ts', 1],
    ['scripts/install.sh', 1],
    ['scripts/rollback.sh', 2],
  ])('is the same in %s', (file, count) => {
    // Escaped inside the strings of the scripts
    const text = readFileSync(resolve(file), 'utf8').replace(/\\(["$])/g, '$1');
    expect(merge).not.toBe('');
    expect(text.split(merge)).toHaveLength(count + 1);
  });

  it('goes to the latest release, not to a pre-release', () => {
    setup();
    commit('three', 'v1.11.0');
    commit('candidate', 'v2.0.0-rc.1');
    expect(update()).toBe(0);
    expect(installed()).toBe('three');
  });

  it('follows main on a fork without releases', () => {
    git(origin, 'tag', '-d', 'v1.9.0', 'v1.10.0');
    setup();
    commit('newer');
    expect(update()).toBe(0);
    expect(installed()).toBe('newer');
  });
});
