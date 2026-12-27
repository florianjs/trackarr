import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const SCRIPT = resolve('scripts/backup.sh');

function runBackup(mode: 'running' | 'stopped' | 'compose-error') {
  const root = mkdtempSync(join(tmpdir(), 'trackarr-backup-test-'));
  const project = join(root, 'project');
  const scripts = join(project, 'scripts');
  const bin = join(root, 'bin');
  const backups = join(root, 'backups');
  mkdirSync(scripts, { recursive: true });
  mkdirSync(bin);
  copyFileSync(SCRIPT, join(scripts, 'backup.sh'));
  writeFileSync(join(project, 'docker-compose.prod.yml'), '');
  writeFileSync(join(project, '.env'), '');

  const docker = join(bin, 'docker');
  writeFileSync(
    docker,
    `#!/bin/bash
set -u
args=" $* "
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

  const result = spawnSync('bash', [join(scripts, 'backup.sh')], {
    cwd: project,
    encoding: 'utf8',
    env: {
      ...process.env,
      BACKUP_DIR: backups,
      BACKUP_RETENTION_DAYS: '0',
      BACKUP_UPLOADS: 'false',
      BACKUP_AGE_RECIPIENT: '',
      MOCK_DOCKER_MODE: mode,
      PATH: `${bin}:${process.env.PATH}`,
    },
  });
  const output = `${result.stdout}${result.stderr}`;
  const backupFiles = readdirSync(backups, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);
  rmSync(root, { recursive: true, force: true });

  return { status: result.status, output, backupFiles };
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
});
