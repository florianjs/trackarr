import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Optional settings an operator writes in /opt/trackarr/.env. The app runs in
// a container that only gets the variables docker-compose.prod.yml names, and
// the installer rewrites .env on every run: a setting missing from either
// place is documented, accepted, and silently ignored or lost.
const OPTIONAL = [
  'DISCORD_WEBHOOK_URL',
  'SLACK_WEBHOOK_URL',
  'SECURITY_WEBHOOK_URL',
  'HONEYPOT_BAN',
  'PANIC_WATCHDOG_PROBES',
  'PANIC_WATCHDOG_IP_URLS',
  'PANIC_WATCHDOG_INTERVAL_SECONDS',
];

const read = (path: string) => readFileSync(resolve(path), 'utf8');

describe('optional production settings', () => {
  const compose = read('docker-compose.prod.yml');
  const install = read('scripts/install.sh');
  const example = read('.env.example');
  const reference = read('doc/reference/env.md');

  // The `app:` service, up to the next service
  const app = compose.slice(compose.indexOf('\n  app:\n'));
  const appService = app.slice(0, app.indexOf('\n  ', app.indexOf('\n    volumes:')));

  // Names the installer carries over from the existing .env
  const kept = install.slice(install.indexOf('for name in MONITORING_ALLOWED_IPS'));
  const keptNames = kept.slice(0, kept.indexOf('; do')).split(/[\s\\]+/);

  it.each(OPTIONAL)('%s reaches the app container', (name) => {
    expect(appService).toContain(`      ${name}: \${${name}:-}\n`);
  });

  it.each(OPTIONAL)('%s survives a new run of the installer', (name) => {
    expect(keptNames).toContain(name);
  });

  it.each(OPTIONAL)('%s is documented', (name) => {
    expect(example).toContain(`# ${name}=`);
    expect(reference).toContain(`\`${name}\``);
  });

  // Read by Caddy, not by the app
  it('CADDY_PROTOCOLS reaches Caddy, survives the installer and is documented', () => {
    const caddy = compose.slice(compose.indexOf('\n  caddy:\n'), compose.indexOf('\n  app:\n'));
    expect(caddy).toContain('      CADDY_PROTOCOLS: ${CADDY_PROTOCOLS:-h1 h2}\n');
    expect(read('docker/caddy/Caddyfile')).toContain('protocols {$CADDY_PROTOCOLS:h1 h2}');
    expect(keptNames).toContain('CADDY_PROTOCOLS');
    expect(example).toContain('# CADDY_PROTOCOLS=');
    expect(reference).toContain('`CADDY_PROTOCOLS`');
  });

  // A floating tag stays at the version of the first install: updates never pull
  it.each(['docker-compose.prod.yml', 'docker/ha/compose.yml'])('%s pins Caddy to an exact version', (file) => {
    // The image line of the caddy service itself, not a comment
    const images = read(file).match(/^\s+image: caddy:.*$/gm) ?? [];
    expect(images).toHaveLength(1);
    expect(images[0]).toMatch(/^\s+image: caddy:\d+\.\d+\.\d+-alpine$/);
  });
});
