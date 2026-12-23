import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const scripts = [
  'scripts/backup.sh',
  'scripts/restore.sh',
  'scripts/reset-2fa.sh',
  'scripts/db-split-role.sh',
];

describe('database container checks', () => {
  it.each(scripts)('%s uses the container state instead of Compose status filters', (script) => {
    const source = readFileSync(resolve(script), 'utf8');

    expect(source).not.toContain('ps --status running --services');
    expect(source).toContain('ps -q postgres');
    expect(source).toContain('Could not query Docker Compose');
    expect(source).toContain("docker inspect -f '{{.State.Running}}'");
  });

  it('keeps role-split app container state detection independent', () => {
    const source = readFileSync(resolve('scripts/db-split-role.sh'), 'utf8');

    expect(source).not.toContain('grep -qx app <<< "$RUNNING"');
    expect(source).toContain('ps -q app');
    expect(source).toContain('containers_are_current');
  });
});
