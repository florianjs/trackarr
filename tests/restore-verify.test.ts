import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

const RESTORE = resolve('scripts/restore.sh');

type Mode = 'create' | 'create-fails' | 'missing-tables' | 'load-and-cleanup-fail';

function runVerify(mode: Mode, legacyPolicy?: 't' | 'f') {
  const root = mkdtempSync(join(tmpdir(), 'trackarr-restore-verify-'));
  const project = join(root, 'project');
  const scripts = join(project, 'scripts');
  const bin = join(root, 'bin');
  const trace = join(root, 'trace');
  const database = 'd'.repeat(63);
  const backup = join(root, 'backup.sql.gz');
  mkdirSync(scripts, { recursive: true });
  mkdirSync(bin);
  copyFileSync(RESTORE, join(scripts, 'restore.sh'));
  copyFileSync(resolve('scripts/db-legacy-import-policy.sql'), join(scripts, 'db-legacy-import-policy.sql'));
  writeFileSync(join(project, 'docker-compose.prod.yml'), '');
  writeFileSync(join(project, '.env'), 'DB_USER=tracker\n');
  writeFileSync(backup, gzipSync('-- synthetic backup\n'));

  const docker = join(bin, 'docker');
  writeFileSync(docker, `#!/bin/bash
set -u
args=" $* "
trace="\${TRACE:?}"

if [[ "$args" == *" ps --status running -q postgres "* ]]; then
  printf 'postgres-container\\n'
  exit 0
fi

if [[ "$args" == *" exec -T "* && "$args" == *" postgres sh -c "* ]]; then
  if [[ "$args" == *'printf %s "$POSTGRES_DB"'* ]]; then
    printf '%s' "\${MOCK_DATABASE:?}"
    exit 0
  fi
  if [[ "$args" == *'printf %s "$POSTGRES_USER"'* ]]; then
    printf 'tracker'
    exit 0
  fi

  payload=$(cat)
  target=$(printf '%s' "$args" | sed -n 's/.*TARGET_DB=\\([^ ]*\\).*/\\1/p')
  while IFS= read -r name; do
    printf 'drop:%s\\n' "$name" >> "$trace"
  done < <(printf '%s\\n' "$payload" | sed -n 's/.*DROP DATABASE IF EXISTS "\\([^"]*\\)".*/\\1/p')
  create=$(printf '%s\\n' "$payload" | sed -n 's/.*CREATE DATABASE "\\([^"]*\\)".*/\\1/p' | head -1)
  if [[ -n "$create" ]]; then
    printf 'create:%s\\n' "$create" >> "$trace"
    [[ "\${MOCK_MODE:?}" != create-fails ]] || exit 41
    exit 0
  fi
  if [[ "$payload" == *'DROP DATABASE IF EXISTS'* ]]; then
    [[ "\${MOCK_MODE:?}" != load-and-cleanup-fail ]] || exit 43
    exit 0
  fi
  if [[ "$payload" == *'AS legacy_imports_enabled'* ]]; then
    printf 'policy:%s\\n' "$target" >> "$trace"
    printf '%s\\n' "$MOCK_LEGACY_POLICY"
  elif [[ "$payload" == *'information_schema.tables'* ]]; then
    printf '4\\n'
  elif [[ "$payload" == *'FROM users'* || "$payload" == *'FROM torrents'* ]]; then
    [[ "\${MOCK_MODE:?}" != missing-tables ]] || exit 42
    printf '1\\n'
  elif [[ -n "$target" ]]; then
    printf 'load:%s\\n' "$target" >> "$trace"
    [[ "\${MOCK_MODE:?}" != load-and-cleanup-fail ]] || exit 44
  fi
  exit 0
fi

printf 'unexpected docker command: %s\\n' "$*" >&2
exit 90
`);
  chmodSync(docker, 0o755);

  const options = legacyPolicy ? ['--require-legacy-imports'] : [];
  const result = spawnSync('bash', [join(scripts, 'restore.sh'), '--verify', ...options, backup], {
    cwd: project,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      TRACE: trace,
      MOCK_DATABASE: database,
      MOCK_MODE: mode,
      MOCK_LEGACY_POLICY: legacyPolicy ?? 't',
    },
  });
  const lines = existsSync(trace) ? readFileSync(trace, 'utf8').trim().split('\n').filter(Boolean) : [];
  rmSync(root, { recursive: true, force: true });
  return { database, lines, result };
}

describe('restore verification scratch database', () => {
  it('uses a separate PostgreSQL-safe name and only cleans that database', () => {
    const { database, lines, result } = runVerify('create');
    expect(result.status, result.stderr).toBe(0);
    const created = lines.find(line => line.startsWith('create:'))?.slice('create:'.length);
    expect(created).toBeDefined();
    expect(created).not.toBe(database);
    expect(Buffer.byteLength(created!)).toBeLessThanOrEqual(63);
    expect(lines).toEqual([
      `create:${created}`,
      `load:${created}`,
      `drop:${created}`,
    ]);
  });

  it('never drops a database when scratch creation fails', () => {
    const { lines, result } = runVerify('create-fails');
    expect(result.status, result.stderr).toBe(1);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^create:/);
    expect(lines.some(line => line.startsWith('drop:'))).toBe(false);
  });

  it('cleans the scratch database when the archive lacks Trackarr tables', () => {
    const { lines, result } = runVerify('missing-tables');
    expect(result.status, result.stderr).toBe(1);
    const created = lines.find(line => line.startsWith('create:'))?.slice('create:'.length);
    expect(created).toBeDefined();
    expect(lines).toEqual([`create:${created}`, `load:${created}`, `drop:${created}`]);
  });

  it('names the scratch database when loading and cleanup fail', () => {
    const { lines, result } = runVerify('load-and-cleanup-fail');
    expect(result.status).toBe(1);
    const created = lines.find(line => line.startsWith('create:'))?.slice('create:'.length);
    expect(created).toBeDefined();
    expect(lines).toEqual([`create:${created}`, `load:${created}`, `drop:${created}`]);
    expect(result.stdout).toContain(`Verifying the backup in scratch database '${created}'`);
    expect(result.stderr).toContain(`Could not remove the scratch database ${created}`);
  });

  it.each([['t', 0], ['f', 1]] as const)('checks the backup policy in scratch with legacy state %s', (policy, status) => {
    const { lines, result } = runVerify('create', policy);
    expect(result.status, result.stderr).toBe(status);
    const created = lines.find(line => line.startsWith('create:'))?.slice('create:'.length);
    expect(created).toBeDefined();
    expect(lines).toEqual([`create:${created}`, `load:${created}`, `policy:${created}`, `drop:${created}`]);
  });
});
