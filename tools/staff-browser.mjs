// Run as a regular user inside a preconfigured, WireGuard-only Linux network
// namespace. No HTTP, DNS or "what is my IP" request in the preflight.
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function isolatedTunnel(links, routes, resolvers, hosts) {
  const others = links.filter(link => link.ifname !== 'lo');
  const vpn = others[0];
  if (others.length !== 1 || vpn.linkinfo?.info_kind !== 'wireguard' || !vpn.flags?.includes('UP')) return false;
  if (!routes.some(route => route.dst === 'default' && route.dev === vpn.ifname)) return false;
  // Do not hand DNS to a host resolver via a Unix socket or local proxy.
  const lines = hosts.split('\n').filter(line => /^\s*hosts\s*:/.test(line));
  if (lines.length !== 1 || !/^\s*hosts\s*:\s*files\s+dns\s*(#.*)?$/.test(lines[0])) return false;
  const servers = resolvers.split('\n').filter(line => /^\s*nameserver\s/.test(line));
  return servers.length > 0 && servers.every(line => {
    const address = line.trim().split(/\s+/)[1];
    return isIP(address) === 4 && !/^(127|0)\./.test(address);
  });
}

async function start() {
  if (process.platform !== 'linux' || process.getuid() === 0) throw new Error('Use an unprivileged Linux session.');
  const url = new URL(process.argv[2]);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Expected an HTTPS site.');
  const ip = (...args) => JSON.parse(execFileSync('ip', ['-j', ...args], { encoding: 'utf8' }));
  if (!isolatedTunnel(ip('-d','link','show'), ip('-4','route','show'),
    readFileSync('/etc/resolv.conf','utf8'), readFileSync('/etc/nsswitch.conf','utf8'))) {
    throw new Error('No isolated WireGuard route. Check the VPN and DNS configuration.');
  }
  const profile = mkdtempSync(join(tmpdir(), 'trackarr-staff-'));
  try {
    writeFileSync(join(profile,'user.js'), [
      'user_pref("network.proxy.type", 0);',
      'user_pref("network.trr.mode", 5);',
      'user_pref("network.dns.disablePrefetch", true);',
      'user_pref("media.peerconnection.enabled", false);',
    ].join('\n'));
    const browser = spawn('firefox', ['--profile', profile, url.origin], {
      stdio: 'inherit', env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: 'disabled:', MOZ_DBUS_REMOTE: '0' },
    });
    // Close Firefox first when interrupted, then remove its profile below.
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => browser.kill());
    await once(browser, 'exit');
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try { await start(); }
  catch {
    console.error('Staff browser blocked. Check the isolated VPN, DNS, Firefox and the HTTPS address. Do not retry in a normal browser.');
    process.exitCode = 1;
  }
}
