import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const SCRIPT = resolve('scripts/backup.sh');

function runBackup(
  mode: 'running' | 'stopped' | 'compose-error',
  { args = [], files = { 'docker-compose.prod.yml': '', '.env': '' } }: { args?: string[]; files?: Record<string, string> } = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'trackarr-backup-test-'));
  const project = join(root, 'project');
  const scripts = join(project, 'scripts');
  const bin = join(root, 'bin');
  const backups = join(root, 'backups');
  const log = join(root, 'docker.log');
  mkdirSync(scripts, { recursive: true });
  mkdirSync(bin);
  copyFileSync(SCRIPT, join(scripts, 'backup.sh'));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(project, name), content);

  const docker = join(bin, 'docker');
  writeFileSync(
    docker,
    `#!/bin/bash
set -u
args=" $* "
printf 'docker%s\\n' "$args" >> "$MOCK_DOCKER_LOG"
if [[ "$args" == *" ps --status running -q postgres "* ]]; then
    case "$MOCK_DOCKER_MODE" in
        running) printf 'postgres-container\\n' ;;
        stopped) ;;
        compose-error) printf 'mock compose failure\\n' >&2; exit 42 ;;
    esac
    exit 0
fi
if [[ "$args" == *" exec -T postgres "* ]]; then
    for relation in mcp_oauth_records mcp_connections mcp_activity_logs mcp_activity_stats; do
        if [[ "$args" != *"--exclude-table-data=public.$relation"* ]]; then
            printf 'missing exclusion for %s\n' "$relation" >&2
            exit 91
        fi
    done
    for ((i = 1; i <= 2000; i++)); do
        printf 'INSERT INTO test VALUES (%d, %d);\\n' "$i" "$((i * 7919 % 1000003))"
    done
    exit 0
fi
printf 'unexpected docker command: %s\\n' "$*" >&2
exit 90
`,
  );
  chmodSync(docker, 0o755);

  const result = spawnSync('bash', [join(scripts, 'backup.sh'), ...args], {
    cwd: project,
    encoding: 'utf8',
    env: {
      ...process.env,
      // Empty falls back to .env: secrets exported in the shell must not leak in
      NUXT_SESSION_SECRET: '',
      DB_PASSWORD: '',
      REDIS_PASSWORD: '',
      IP_HASH_SECRET: '',
      TRACKER_INTERNAL_TOKEN: '',
      BACKUP_DIR: backups,
      BACKUP_RETENTION_DAYS: '0',
      BACKUP_UPLOADS: 'false',
      BACKUP_AGE_RECIPIENT: '',
      MOCK_DOCKER_MODE: mode,
      MOCK_DOCKER_LOG: log,
      PATH: `${bin}:${process.env.PATH}`,
    },
  });
  const output = `${result.stdout}${result.stderr}`;
  const backupFiles = readdirSync(backups, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);
  const calls = readFileSync(log, 'utf8').split('\n').filter(line => line.startsWith('docker '));
  rmSync(root, { recursive: true, force: true });

  return { status: result.status, output, backupFiles, calls };
}

describe('backup database container check', () => {
  it('creates a backup when Compose reports a running database', () => {
    const result = runBackup('running');

    expect(result.status).toBe(0);
    expect(result.output).toContain('Database:');
    expect(result.backupFiles).toHaveLength(1);
    expect(result.backupFiles[0]).toMatch(/^trackarr-db-.*\.sql\.gz$/);
  });

  it('stops with a start-the-database hint when no running container is reported', () => {
    const result = runBackup('stopped');

    expect(result.status).toBe(1);
    expect(result.output).toContain('The database container is not running');
    expect(result.output).toContain('up -d postgres');
    expect(result.backupFiles).toHaveLength(0);
  });

  it('reports Compose failures without trying to dump the database', () => {
    const result = runBackup('compose-error');

    expect(result.status).toBe(1);
    expect(result.output).toContain('mock compose failure');
    expect(result.output).toContain('Could not query Docker Compose');
    expect(result.backupFiles).toHaveLength(0);
  });

  it('explains an env file that was never filled, and points to --local', () => {
    const files = {
      'docker-compose.prod.yml': '',
      '.env': readFileSync('.env.example', 'utf8'),
      '.env.local-prod': '',
    };
    const { status, output } = runBackup('compose-error', { files });

    expect(status).toBe(1);
    expect(output).toMatch(/\.env has no value for: NUXT_SESSION_SECRET REDIS_PASSWORD IP_HASH_SECRET TRACKER_INTERNAL_TOKEN\n/);
    expect(output).toContain('docker compose ls');
    expect(output).toContain('--local');
  });

  it('does not blame the env file when it is filled', () => {
    const names = ['NUXT_SESSION_SECRET', 'DB_PASSWORD', 'REDIS_PASSWORD', 'IP_HASH_SECRET', 'TRACKER_INTERNAL_TOKEN'];
    const files = { 'docker-compose.prod.yml': '', '.env': names.map(name => `${name}=x`).join('\n') };
    expect(runBackup('compose-error', { files }).output).not.toContain('has no value');
  });

  it('uses the local production stack and its env file with --local', () => {
    const files = { 'docker-compose.local.yml': '', '.env.local-prod': '' };
    const result = runBackup('running', { args: ['--local'], files });

    expect(result.status).toBe(0);
    expect(result.backupFiles).toHaveLength(1);
    expect(result.output).toContain('restore.sh --local --verify ');
    expect(result.calls.length).toBeGreaterThan(1);
    for (const call of result.calls) expect(call).toMatch(/-f docker-compose\.local\.yml --env-file \S+\/\.env\.local-prod /);
  });
});
