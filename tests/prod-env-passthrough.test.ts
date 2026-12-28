import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Optional settings an operator writes in /opt/trackarr/.env. The app and
// tracker containers only get the variables docker-compose.prod.yml names, and
// the installer rewrites .env on every run: a setting missing from either
// place is documented, accepted, and silently ignored or lost.
const APP_OPTIONAL = [
  'TRACKARR_PRESERVATION_REPORT',
  'FEDERATION_PEERS',
  'FEDERATION_DISABLED',
  'DISCORD_WEBHOOK_URL',
  'SLACK_WEBHOOK_URL',
  'SECURITY_WEBHOOK_URL',
  'HONEYPOT_BAN',
  'STORE_LAST_LOGIN_IP',
  'BROWSER_CACHE_SECONDS',
  'PANIC_WATCHDOG_PROBES',
  'PANIC_WATCHDOG_IP_URLS',
  'PANIC_WATCHDOG_INTERVAL_SECONDS',
  'MCP_ORIGIN',
  'MCP_OAUTH_COOKIE_KEY',
  'MCP_OAUTH_CLIENTS',
];
const TRACKER_OPTIONAL = ['TRACKER_INTERVAL', 'TRACKER_SEED_INTERVAL', 'TRACKER_ALLOWED_CLIENTS', 'TRACKER_ALLOWED_USER_AGENTS'];
const OPTIONAL = [...APP_OPTIONAL, ...TRACKER_OPTIONAL, 'TRACKER_MEMORY_LIMIT', 'CADDY_MEMORY_LIMIT'];

// Git on Windows checks these files out with CRLF; compare as LF everywhere.
const read = (path: string) => readFileSync(resolve(path), 'utf8').replace(/\r\n/g, '\n');

// A service block, from its name up to the next service
const service = (compose: string, name: string) => {
  const rest = compose.slice(compose.indexOf(`\n  ${name}:\n`));
  const next = rest.slice(1).search(/\n  [a-z][a-z0-9_-]*:\n/);
  return next === -1 ? rest : rest.slice(0, next + 1);
};

describe('optional production settings', () => {
  const compose = read('docker-compose.prod.yml');
  const haCompose = read('docker/ha/compose.yml');
  const localCompose = read('docker-compose.local.yml');
  const install = read('scripts/install.sh');
  const example = read('.env.example');
  const haExample = read('docker/ha/.env.example');
  const reference = read('doc/reference/env.md');
  const passthrough = /^      STORE_LAST_LOGIN_IP: \$\{STORE_LAST_LOGIN_IP:-\}\r?$/m;

  const appService = service(compose, 'app');
  const trackerService = service(compose, 'tracker');
  const haTrackerService = service(haCompose, 'tracker');

  // Names the installer carries over from the existing .env
  const kept = install.slice(install.indexOf('for name in MONITORING_ALLOWED_IPS'));
  const keptNames = kept.slice(0, kept.indexOf('; do')).split(/[\s\\]+/);

  it.each(APP_OPTIONAL)('%s reaches the app container', (name) => {
    expect(appService).toContain(`      ${name}: \${${name}:-}\n`);
  });

  it.each(TRACKER_OPTIONAL)('%s reaches the tracker containers', (name) => {
    expect(trackerService).toContain(`      ${name}: \${${name}:-}\n`);
    expect(haTrackerService).toContain(`      ${name}: \${${name}:-}\n`);
  });

  it.each(OPTIONAL)('%s survives a new run of the installer', (name) => {
    expect(keptNames).toContain(name);
  });

  it.each(OPTIONAL)('%s is documented', (name) => {
    expect(example).toContain(`# ${name}=`);
    expect(reference).toContain(`\`${name}\``);
  });

  // Asked, generated or carried over: a name the installer never mentions is
  // lost when it rewrites .env
  it('knows every variable the production Compose file reads', () => {
    const names = [...new Set([...compose.matchAll(/\$\{([A-Z][A-Z0-9_]*)/g)].map(match => match[1]!))];
    expect(names.length).toBeGreaterThan(20);
    expect(names.filter(name => !new RegExp(`\\b${name}\\b`).test(install.replace(/^\s*#.*$/gm, '')))).toEqual([]);
  });

  it('preserves the default container ceilings unless explicitly tuned', () => {
    expect(trackerService).toContain('memory: ${TRACKER_MEMORY_LIMIT:-1G}');
    expect(service(compose, 'caddy')).toContain('memory: ${CADDY_MEMORY_LIMIT:-1G}');
  });

  it('keeps demo restrictions across upgrades and leaves them off by default', () => {
    expect(appService).toContain('      TRACKARR_DEMO: ${TRACKARR_DEMO:-false}\n');
    expect(keptNames).toContain('TRACKARR_DEMO');
    expect(example).toContain('TRACKARR_DEMO=false');
    expect(reference).toContain('`TRACKARR_DEMO`');
  });

  it('keeps the staff VPN check across upgrades', () => {
    expect(appService).toContain('      STAFF_VPN_EXITS: ${STAFF_VPN_EXITS:-}\n');
    expect(keptNames).toContain('STAFF_VPN_EXITS');
    // The check reads the client address, which depends on the trusted proxies
    expect(appService).toContain('TRUSTED_PROXIES: ${TRUSTED_PROXIES:-');
    expect(keptNames).toContain('TRUSTED_PROXIES');
    expect(reference).toContain('`STAFF_VPN_EXITS`');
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

  it.each(TRACKER_OPTIONAL)('%s is documented for HA', (name) => {
    expect(haExample).toContain(`# ${name}=`);
  });

  it('passes STORE_LAST_LOGIN_IP to the HA and local app containers', () => {
    expect(haCompose).toMatch(passthrough);
    expect(localCompose).toMatch(passthrough);
  });
});
