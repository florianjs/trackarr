import { describe, expect, it } from 'vitest';
import { isolatedTunnel } from '../../tools/staff-browser.mjs';

const loopback = { ifname: 'lo' };
const tunnel = { ifname: 'wg0', linkinfo: { info_kind: 'wireguard' }, flags: ['UP'] };
const route = { dst: 'default', dev: tunnel.ifname };
const dns = 'nameserver 10.1.0.1';
const hosts = 'hosts: files dns';

describe('offline staff launcher checks', () => {
  it('accepts a WireGuard-only network with direct DNS', () => {
    expect(isolatedTunnel([loopback, tunnel], [route], dns, hosts)).toBe(true);
  });
  it('refuses disconnected tunnels, fallback interfaces and host resolver delegation', () => {
    expect(isolatedTunnel([loopback], [], dns, hosts)).toBe(false);
    expect(isolatedTunnel([{ ...tunnel, flags: [] }], [route], dns, hosts)).toBe(false);
    expect(isolatedTunnel([tunnel, { ifname: 'eth0' }], [route], dns, hosts)).toBe(false);
    expect(isolatedTunnel([tunnel], [], dns, hosts)).toBe(false);
    expect(isolatedTunnel([tunnel], [route], 'nameserver 127.0.0.53', hosts)).toBe(false);
    expect(isolatedTunnel([tunnel], [route], dns, 'hosts: files resolve dns')).toBe(false);
  });
});
