import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SCRIPT = resolve('scripts/install.sh');

function bash(line: string) {
  const run = spawnSync('bash', ['-c', `source "$1"; ${line}`, 'bash', SCRIPT], {
    encoding: 'utf8',
    env: { ...process.env, TERM: 'xterm-256color' },
    maxBuffer: 16 * 1024 * 1024,
  });
  return { status: run.status, out: run.stdout };
}

// Colors and cursor moves
const strip = (frame: string) => frame.replace(/\x1b\[[?0-9;]*[A-Za-z]/g, '');

describe('installer intro', () => {
  it.each([
    [70, 19],
    [118, 35],
  ])('draws plain ASCII frames that fit %i columns by %i rows', (columns, rows) => {
    const frames = bash(`kraken_frames ${columns} ${rows} 0 12`).out.split('\x1e').slice(0, -1);
    expect(frames).toHaveLength(13);
    for (const frame of frames) {
      const lines = strip(frame).split('\n').slice(0, -1);
      expect(lines).toHaveLength(rows);
      for (const line of lines) {
        expect(line.length).toBeLessThanOrEqual(columns);
        expect(line).toMatch(/^[\x20-\x7e]*$/);
      }
    }
    expect(strip(frames.at(-1)!)).toContain('Run a private tracker on your server.');
  });

  it('stays silent without a terminal', () => {
    expect(bash('intro')).toEqual({ status: 1, out: '' });
  });
});
