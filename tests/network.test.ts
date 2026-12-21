import { describe, expect, it } from 'vitest';
import { networkSummary, numwant } from './load/k6/network.js';
import { bandwidth, defaults, exampleBytes, plan } from '../doc/.vitepress/theme/budget';

describe('network measurements', () => {
  it('uses the server perspective and the actual HTTP request count', () => {
    const metrics = {
      'http_reqs{scenario:web}': { values: { count: 10 } },
      'data_sent{scenario:web}': { values: { count: 1000, rate: 500 } },
      'data_received{scenario:web}': { values: { count: 5000, rate: 2500 } },
    };
    expect(networkSummary(metrics, 'web', 'web')).toEqual([
      'network web requests=10 in_B=1000 out_B=5000 in_B/req=100.0 out_B/req=500.0 in_Mbit/s=0.0040 out_Mbit/s=0.0200',
    ]);
    expect(networkSummary({}, 'empty')).toEqual([]);
  });

  it('distinguishes an omitted peer count from zero', () => {
    expect(numwant()).toBe(50);
    expect(numwant('0')).toBe(0);
    expect(numwant('82')).toBe(82);
    for (const bad of ['-1', '83', '', '1&foo=2']) expect(() => numwant(bad)).toThrow();
  });

  it('projects both directions over 30 days at the selected rate', () => {
    const traffic = (seedInterval: number) => bandwidth(
      plan({ ...defaults, seedInterval }, 50000).selected!.rate, exampleBytes)!;
    expect(traffic(600).outbound.gb).toBeCloseTo(12977.28);
    expect(traffic(600).inbound.mbps).toBeCloseTo(26.81333);
    expect(traffic(1800).outbound.gb).toBeCloseTo(5190.912);
    expect(bandwidth(1, { inbound: 0, outbound: 1000 })!.outbound.gb).toBeCloseTo(2.592);
    expect(bandwidth(1, { inbound: -1, outbound: 1000 })).toBeNull();
    expect(bandwidth(1, { inbound: 1, outbound: NaN })).toBeNull();
  });
});
