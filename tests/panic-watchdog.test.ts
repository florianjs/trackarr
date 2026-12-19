import { describe, it, expect } from 'vitest';
import {
  WATCHDOG_FRESH,
  WATCHDOG_IP_MISMATCH_CHECKS,
  WATCHDOG_OFF,
  canonicalIp,
  extractIp,
  isWatchdogActive,
  parseIpUrls,
  parseOfflineMinutes,
  parseProbeTargets,
  parseWatchdog,
  watchdogRuleStands,
  watchdogStep,
  type WatchdogConfig,
  type WatchdogMemory,
} from '../shared/utils/panicWatchdog';

const HOME = 'a'.repeat(64);
const ELSEWHERE = 'b'.repeat(64);
const MINUTE = 60_000;

const config = (over: Partial<WatchdogConfig> = {}): WatchdogConfig => ({
  offlineMinutes: 10,
  ipChange: true,
  ipHash: HOME,
  ipRecordedAt: '2026-12-19T10:00:00.000Z',
  ...over,
});

/** Run checks one minute apart, return the minute of the first fire */
function run(settings: WatchdogConfig, checks: Array<{ online: boolean; ipHash: string | null }>) {
  let memory: WatchdogMemory = { ...WATCHDOG_FRESH };
  for (const [minute, seen] of checks.entries()) {
    const step = watchdogStep(settings, memory, { now: minute * MINUTE, ...seen });
    memory = step.memory;
    if (step.fire) return { minute, reason: step.fire, memory };
  }
  return { minute: null, reason: null, memory };
}

const online = { online: true, ipHash: HOME };
const offline = { online: false, ipHash: null };
const moved = { online: true, ipHash: ELSEWHERE };

describe('watchdog: no Internet', () => {
  it('fires once the server stayed offline for the whole delay', () => {
    const result = run(config(), Array(15).fill(offline));
    expect(result).toMatchObject({ minute: 10, reason: 'offline' });
  });

  it('does not fire before the delay', () => {
    expect(run(config(), Array(10).fill(offline)).reason).toBeNull();
  });

  it('starts over when the connection comes back', () => {
    const checks = [...Array(9).fill(offline), online, ...Array(9).fill(offline)];
    expect(run(config(), checks).reason).toBeNull();
  });

  it('counts from the first offline check after a restart', () => {
    // Started again without a network: the memory is fresh, the delay still runs
    let memory: WatchdogMemory = { ...WATCHDOG_FRESH };
    const first = watchdogStep(config(), memory, { now: 5_000_000, ...offline });
    expect(first.fire).toBeNull();
    memory = first.memory;
    expect(memory.offlineSince).toBe(5_000_000);
    expect(watchdogStep(config(), memory, { now: 5_000_000 + 10 * MINUTE, ...offline }).fire).toBe('offline');
  });

  it('never fires when the rule is off', () => {
    expect(run(config({ offlineMinutes: 0 }), Array(500).fill(offline)).reason).toBeNull();
  });
});

describe('watchdog: public address changed', () => {
  it('fires after several checks in a row from another address', () => {
    const result = run(config(), Array(10).fill(moved));
    expect(result).toMatchObject({ minute: WATCHDOG_IP_MISMATCH_CHECKS - 1, reason: 'ip_change' });
  });

  it('ignores a single odd answer', () => {
    const checks = [online, moved, online, moved, moved, online, online];
    expect(run(config(), checks).reason).toBeNull();
  });

  it('ignores checks where the address could not be read', () => {
    const unknown = { online: true, ipHash: null };
    expect(run(config(), Array(20).fill(unknown)).reason).toBeNull();
    // Unknown answers neither add to the count nor clear it
    expect(run(config(), [moved, moved, unknown, unknown, moved]).reason).toBe('ip_change');
  });

  it('keeps the count across an offline spell', () => {
    // On purpose: someone holding the server decides when it has a network.
    // Clearing the count at every cut would let them keep the rule from
    // ever firing by never leaving the server online for three checks.
    expect(run(config({ offlineMinutes: 0 }), [moved, moved, offline, offline, moved]).reason).toBe('ip_change');
  });

  it('starts the count again when another address is recorded', () => {
    // Two checks saw the server away from HOME, then the admin recorded where
    // it is now: checks against the new reference start from zero
    let memory: WatchdogMemory = { ...WATCHDOG_FRESH };
    for (const minute of [0, 1]) {
      memory = watchdogStep(config(), memory, { now: minute * MINUTE, ...moved }).memory;
    }
    expect(memory.ipMismatches).toBe(2);

    const recorded = config({ ipHash: ELSEWHERE });
    const third = 'c'.repeat(64);
    const next = watchdogStep(recorded, memory, { now: 2 * MINUTE, online: true, ipHash: third });
    expect(next.fire).toBeNull();
    expect(next.memory.ipMismatches).toBe(1);
    // And at the recorded address nothing is counted at all
    expect(watchdogStep(recorded, memory, { now: 2 * MINUTE, ...moved }).memory.ipMismatches).toBe(0);
  });

  it('never fires when the rule is off or no address was recorded', () => {
    expect(run(config({ ipChange: false }), Array(20).fill(moved)).reason).toBeNull();
    expect(run(config({ ipHash: null }), Array(20).fill(moved)).reason).toBeNull();
  });
});

describe('watchdog: at home', () => {
  it('stays quiet for a normal day', () => {
    expect(run(config(), Array(1440).fill(online)).reason).toBeNull();
  });

  it('does nothing when off', () => {
    expect(isWatchdogActive(WATCHDOG_OFF)).toBe(false);
    expect(run(WATCHDOG_OFF, [...Array(50).fill(offline), ...Array(50).fill(moved)]).reason).toBeNull();
  });
});

describe('watchdogRuleStands', () => {
  it('holds while the rule that fired is unchanged', () => {
    expect(watchdogRuleStands(config(), config(), 'offline')).toBe(true);
    expect(watchdogRuleStands(config(), config(), 'ip_change')).toBe(true);
    // The other rule may change freely
    expect(watchdogRuleStands(config({ ipChange: false }), config(), 'offline')).toBe(true);
    expect(watchdogRuleStands(config({ offlineMinutes: 0 }), config(), 'ip_change')).toBe(true);
  });

  it('falls when the rule was turned off or changed meanwhile', () => {
    expect(watchdogRuleStands(WATCHDOG_OFF, config(), 'offline')).toBe(false);
    expect(watchdogRuleStands(WATCHDOG_OFF, config(), 'ip_change')).toBe(false);
    expect(watchdogRuleStands(config({ offlineMinutes: 60 }), config(), 'offline')).toBe(false);
    expect(watchdogRuleStands(config({ ipHash: ELSEWHERE }), config(), 'ip_change')).toBe(false);
    expect(watchdogRuleStands(config({ ipChange: false }), config(), 'ip_change')).toBe(false);
  });
});

describe('parseWatchdog', () => {
  it('reads stored settings', () => {
    expect(parseWatchdog(JSON.stringify(config()))).toEqual(config());
    expect(isWatchdogActive(config())).toBe(true);
  });

  it('turns everything off on a missing or broken value', () => {
    expect(parseWatchdog(null)).toEqual(WATCHDOG_OFF);
    expect(parseWatchdog('{broken')).toEqual(WATCHDOG_OFF);
    expect(parseWatchdog('[]')).toEqual(WATCHDOG_OFF);
    expect(parseWatchdog('"on"')).toEqual(WATCHDOG_OFF);
  });

  it('refuses a delay out of range', () => {
    expect(parseWatchdog(JSON.stringify(config({ offlineMinutes: 1 }))).offlineMinutes).toBe(0);
    expect(parseWatchdog(JSON.stringify(config({ offlineMinutes: 99999 }))).offlineMinutes).toBe(0);
    expect(parseWatchdog(JSON.stringify({ ...config(), offlineMinutes: '10' })).offlineMinutes).toBe(0);
  });

  it('turns the address rule off without a valid recorded address', () => {
    const parsed = parseWatchdog(JSON.stringify(config({ ipHash: 'nope' })));
    expect(parsed.ipChange).toBe(false);
    expect(parsed.ipHash).toBeNull();
    expect(parsed.ipRecordedAt).toBeNull();
  });
});

describe('parseOfflineMinutes', () => {
  it('accepts 0 and whole minutes in range', () => {
    expect(parseOfflineMinutes(0)).toBe(0);
    expect(parseOfflineMinutes(5)).toBe(5);
    expect(parseOfflineMinutes(1440)).toBe(1440);
    expect(parseOfflineMinutes(4)).toBeNull();
    expect(parseOfflineMinutes(1441)).toBeNull();
    expect(parseOfflineMinutes(7.5)).toBeNull();
    expect(parseOfflineMinutes(-5)).toBeNull();
  });
});

describe('extractIp', () => {
  it('reads a bare address', () => {
    expect(extractIp('203.0.113.7\n')).toBe('203.0.113.7');
    expect(extractIp('2001:DB8::1f\n')).toBe('2001:db8:0:0:0:0:0:1f');
    expect(extractIp('Your address is 203.0.113.7.')).toBe('203.0.113.7');
  });

  it('reads IPv6 with several groups after the gap', () => {
    expect(extractIp('ip=2606:4700::6810:1234\n')).toBe('2606:4700:0:0:0:0:6810:1234');
    expect(extractIp('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2:3:4:5:6');
  });

  it('reads the ip line of a trace answer', () => {
    const trace = 'fl=1f1\nh=1.1.1.1\nip=198.51.100.23\nts=1766134000.123\nvisit_scheme=https\n';
    expect(extractIp(trace)).toBe('198.51.100.23');
  });

  it('returns null when there is no address', () => {
    expect(extractIp('')).toBeNull();
    expect(extractIp('<html>error</html>')).toBeNull();
    expect(extractIp('999.1.1.1')).toBeNull();
  });
});

describe('canonicalIp', () => {
  it('gives one spelling to every way of writing an address', () => {
    const same = ['2001:db8::1', '2001:0db8:0:0:0:0:0:1', '2001:DB8:0000::0001', '[2001:db8::1]'];
    expect(new Set(same.map(canonicalIp))).toEqual(new Set(['2001:db8:0:0:0:0:0:1']));
    expect(canonicalIp('::1')).toBe('0:0:0:0:0:0:0:1');
    expect(canonicalIp('2001:db8::')).toBe('2001:db8:0:0:0:0:0:0');
    expect(canonicalIp('::ffff:192.0.2.1')).toBe('0:0:0:0:0:ffff:c000:201');
    expect(canonicalIp('fe80::1%eth0')).toBe('fe80:0:0:0:0:0:0:1');
    expect(canonicalIp(' 203.0.113.7 ')).toBe('203.0.113.7');
  });

  it('refuses what is not an address', () => {
    for (const value of ['', 'nope', '1.2.3', '256.1.1.1', '1:2:3', '1::2::3', '12345::1',
      '1:2:3:4:5:6:7:8:9', '1:2:3:4:5:6:7::8', 'g::1', '::1.2.3']) {
      expect(canonicalIp(value), value).toBeNull();
    }
  });
});

describe('probe settings', () => {
  it('has defaults that need no configuration', () => {
    expect(parseProbeTargets(undefined).length).toBeGreaterThanOrEqual(2);
    expect(parseProbeTargets('')).toEqual(parseProbeTargets(undefined));
    expect(parseIpUrls(undefined).length).toBeGreaterThanOrEqual(1);
    expect(parseIpUrls(undefined).every((url) => url.startsWith('https://'))).toBe(true);
  });

  it('reads host:port targets, IPv6 included', () => {
    expect(parseProbeTargets('192.0.2.1:443, example.org:80,[2001:db8::1]:853')).toEqual([
      { host: '192.0.2.1', port: 443 },
      { host: 'example.org', port: 80 },
      { host: '2001:db8::1', port: 853 },
    ]);
  });

  it('drops malformed targets and URLs', () => {
    expect(parseProbeTargets('nope, :443, host:0, host:70000, host:abc, ok:53')).toEqual([
      { host: 'ok', port: 53 },
    ]);
    expect(parseIpUrls('ftp://x/ip, javascript:alert(1), http://10.0.0.1/ip')).toEqual([
      'http://10.0.0.1/ip',
    ]);
  });

  it('falls back to the defaults when nothing usable is left', () => {
    // An empty list would read as "offline for ever" and fire the watchdog
    expect(parseProbeTargets('garbage, :0')).toEqual(parseProbeTargets(undefined));
    expect(parseIpUrls('not a url')).toEqual(parseIpUrls(undefined));
  });
});
