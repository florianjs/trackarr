import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The view-only Monero wallet answers without a login: what keeps it private
// is that the app is the only other container on its network.
describe('monero wallet network (docker-compose.prod.yml)', () => {
  const compose = readFileSync(resolve('docker-compose.prod.yml'), 'utf8');
  const services = compose.slice(compose.indexOf('\nservices:\n'), compose.indexOf('\nnetworks:\n'));

  /** Networks listed by each service */
  const networksOf = new Map<string, string[]>();
  for (const block of services.split(/\n(?=  [a-z0-9-]+:\n)/)) {
    const name = block.match(/^\s{2}([a-z0-9-]+):/)?.[1];
    const list = block.match(/\n    networks:\n((?:      - .*\n?)+)/)?.[1];
    if (name && list) {
      networksOf.set(name, [...list.matchAll(/      - ([a-z0-9-]+)/g)].map((m) => m[1]!));
    }
  }

  it('reads the services', () => {
    expect(networksOf.get('caddy')).toEqual(['trackarr-public', 'trackarr-internal']);
  });

  it('puts the wallet on its own networks only', () => {
    expect(networksOf.get('monero-wallet-rpc')).toEqual(['monero-wallet', 'monero-node']);
  });

  it('lets the app, and nothing else, reach the wallet', () => {
    const onWalletNetwork = [...networksOf].filter(([, nets]) => nets.includes('monero-wallet')).map(([name]) => name);
    expect(onWalletNetwork.sort()).toEqual(['app', 'monero-wallet-rpc']);
    const onNodeNetwork = [...networksOf].filter(([, nets]) => nets.includes('monero-node')).map(([name]) => name);
    expect(onNodeNetwork).toEqual(['monero-wallet-rpc']);
  });

  it('keeps the wallet network without a way out, and publishes no port', () => {
    expect(compose).toMatch(/\n  monero-wallet:\n    driver: bridge\n    internal: true\n/);
    const wallet = services.slice(services.indexOf('\n  monero-wallet-rpc:\n'));
    expect(wallet.slice(0, wallet.indexOf('\n  docker-proxy:\n'))).not.toContain('ports:');
  });
});
