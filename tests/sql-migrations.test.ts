import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyAfterPushHooks,
  guardedMigrations,
  MIGRATIONS_DIR,
} from '../scripts/apply-sql-migrations.mjs';

describe('guardedMigrations', () => {
  it('keeps numbered .sql files from 0013 on, in order', () => {
    expect(
      guardedMigrations([
        '0019_b.sql',
        '0012_old.sql',
        'meta',
        '0013_a.sql',
        'notes.md',
      ])
    ).toEqual(['0013_a.sql', '0019_b.sql']);
  });
});

describe('after-push hooks', () => {
  it('installs dependent triggers after a fresh schema push', async () => {
    const statements: string[] = [];
    await applyAfterPushHooks({ unsafe: async (sql: string) => { statements.push(sql); } });
    expect(statements.some(sql => sql.includes('federation_torrent_change'))).toBe(true);
    expect(statements.some(sql => sql.includes('torrent_poster_removal_hold') && sql.includes('torrent_banner_removal_hold'))).toBe(true);
    expect(statements.some(sql => sql.includes('CREATE OR REPLACE TRIGGER mcp_panic_cleanup'))).toBe(true);
    expect(statements.some(sql => sql.includes('CREATE OR REPLACE TRIGGER mcp_disable_on_rest_shutdown'))).toBe(true);
  });
});

// They run on every start: a statement that fails the second time would
// stop the app from booting
describe('guarded migration files', () => {
  const files = guardedMigrations(readdirSync(MIGRATIONS_DIR));

  it.each(files)('%s can run twice', (file) => {
    const sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf8');
    for (const m of sql.matchAll(/CREATE (UNIQUE )?(TABLE|INDEX)\b(?! IF NOT EXISTS)/g)) {
      throw new Error(`${file}: unguarded "${m[0]}"`);
    }
    for (const m of sql.matchAll(/ADD COLUMN\b(?! IF NOT EXISTS)/g)) {
      throw new Error(`${file}: unguarded "${m[0]}"`);
    }
    if (/ADD CONSTRAINT/.test(sql)) {
      expect(sql).toMatch(/EXCEPTION WHEN duplicate_object/);
    }
  });
});
