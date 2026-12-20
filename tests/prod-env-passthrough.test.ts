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
  'STORE_LAST_LOGIN_IP',
  'PANIC_WATCHDOG_PROBES',
  'PANIC_WATCHDOG_IP_URLS',
  'PANIC_WATCHDOG_INTERVAL_SECONDS',
];

const read = (path: string) => readFileSync(resolve(path), 'utf8');

describe('optional production settings', () => {
  const compose = read('docker-compose.prod.yml');
  const haCompose = read('docker/ha/compose.yml');
  const localCompose = read('docker-compose.local.yml');
  const install = read('scripts/install.sh');
  const example = read('.env.example');
  const reference = read('doc/reference/env.md');
  const passthrough = /^      STORE_LAST_LOGIN_IP: \$\{STORE_LAST_LOGIN_IP:-\}\r?$/m;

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

  it('passes STORE_LAST_LOGIN_IP to the HA and local app containers', () => {
    expect(haCompose).toMatch(passthrough);
    expect(localCompose).toMatch(passthrough);
  });
});
