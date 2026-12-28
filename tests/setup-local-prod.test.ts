import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

let dir: string;
let envFile: string;

// The fake docker fails, so the script stops at the build, once the file is written.
function setup(): string[] {
  rmSync(join(dir, 'docker-called'), { force: true });
  spawnSync('bash', [join(dir, 'scripts/setup-local-prod.sh')], {
    env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}` },
  });
  expect(existsSync(join(dir, 'docker-called'))).toBe(true);
  return readFileSync(envFile, 'utf8').split('\n');
}

const settings = (lines: string[]) =>
  lines.filter((line) => /^[A-Za-z_]\w*=/.test(line));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'trackarr-local-'));
  envFile = join(dir, '.env.local-prod');
  mkdirSync(join(dir, 'scripts'));
  mkdirSync(join(dir, 'bin'));
  copyFileSync(
    'scripts/setup-local-prod.sh',
    join(dir, 'scripts/setup-local-prod.sh')
  );
  writeFileSync(
    join(dir, 'bin/docker'),
    `#!/bin/sh\ntouch '${join(dir, 'docker-called')}'\nexit 1\n`,
    { mode: 0o755 }
  );
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('setup-local-prod.sh', () => {
  it('writes a private file with secrets and no extra section', () => {
    const lines = setup();
    expect(lines.some((line) => /^DB_PASSWORD=.{16,}/.test(line))).toBe(true);
    expect(lines.join('\n')).not.toContain('Your own settings');
    expect(statSync(envFile).mode & 0o777).toBe(0o600);
  });

  it('keeps settings added by hand and the secrets, run after run', () => {
    const first = setup();
    const added = [
      'TELEGRAM_BOT_TOKEN=123:AbC-d_e=f',
      `MCP_OAUTH_CLIENTS='[{"id":"a","name":"A $HOME \\\\ b"}]'`,
      'TMDB_API_KEY=old',
      'TMDB_API_KEY=new',
    ];
    // No newline at the end, as some editors leave it
    writeFileSync(envFile, [...first, ...added].join('\n'));

    const second = setup();
    expect(settings(second)).toEqual([...settings(first), ...added]);
    expect(settings(setup())).toEqual(settings(second));
  });

  it('keeps or skips a value on several lines as a whole', () => {
    const first = setup();
    const added = [
      "MCP_OAUTH_CLIENTS='[",
      'DB_USER=inside-the-value',
      `  {"id":"a","name":"It\\'s A"}`,
      "]'",
      'TMDB_API_KEY="one',
      'two"',
      'TELEGRAM_BOT_TOKEN=123:abc',
    ];
    const replaced = ['TRACKER_HTTP_URL="http://other', 'STAFF_VPN_EXITS=x"'];
    writeFileSync(envFile, [...first, ...replaced, ...added].join('\n'));

    const second = setup();
    expect(second.slice(-added.length - 1)).toEqual([...added, '']);
    expect(second.join('\n')).not.toContain('STAFF_VPN_EXITS');
    expect(settings(setup())).toEqual(settings(second));
  });

  it('does not duplicate a setting the script writes itself', () => {
    const lines = setup();
    writeFileSync(
      envFile,
      [...lines, 'TRACKER_HTTP_URL=http://other/announce'].join('\n')
    );
    expect(
      setup().filter((line) => line.startsWith('TRACKER_HTTP_URL='))
    ).toEqual(['TRACKER_HTTP_URL=http://localhost:8080/announce']);
  });
});
