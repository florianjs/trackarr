import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

describe('unattended schema push', () => {
  it('does not print other secrets when .env has no database URL', () => {
    const dir = mkdtempSync(join(tmpdir(), 'db-env-'));
    try {
      writeFileSync(join(dir, '.env'), 'OTHER_OPTION=1\n');
      writeFileSync(join(dir, 'node'), '#!/bin/sh\nif [ "$1" = "-p" ]; then exec "$REAL_NODE" "$@"; fi\n', { mode: 0o700 });
      writeFileSync(join(dir, 'npx'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
      const result = spawnSync('sh', [resolve('scripts/db-push.sh')], {
        cwd: dir,
        encoding: 'utf8',
        env: { PATH: dir + ':' + process.env.PATH, REAL_NODE: process.execPath, SECRET: 'never-output-this' },
      });
      expect(result.status).toBe(0);
      expect(result.stdout + result.stderr).not.toContain('never-output-this');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    ['[✓] Changes applied', 0, 0],
    ['No changes detected', 0, 0],
    ['Error: no TTY', 0, 1],
    ['\r\x1b[2KPostgresError: missing operator class', 0, 1],
    ['DrizzleQueryError: Failed query', 0, 1],
    ['unexpected exit', 2, 1],
  ] as const)('handles %s', (output, status, expected) => {
    const dir = mkdtempSync(join(tmpdir(), 'db-push-'));
    try {
      // Stub both migration commands. Never connect to a real database.
      writeFileSync(join(dir, 'node'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
      writeFileSync(join(dir, 'npx'), '#!/bin/sh\necho "$OUTPUT" >&2\nexit "$STATUS"\n', { mode: 0o700 });
      const result = spawnSync('sh', ['scripts/db-push.sh'], {
        encoding: 'utf8',
        env: {
          PATH: dir + ':' + process.env.PATH,
          DATABASE_URL: 'postgres://test:private@localhost/db?password=private',
          OUTPUT: output, STATUS: String(status),
        },
      });
      expect(result.status).toBe(expected);
      expect(result.stdout.includes('Schema pushed successfully')).toBe(expected === 0);
      expect(result.stdout).not.toContain('private');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
