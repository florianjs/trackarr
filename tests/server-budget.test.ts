import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { defaults, plan, targetCost } from '../doc/.vitepress/theme/budget';

describe('server budget guide', () => {
  it('keeps every community price in the published v2 guide in sync', () => {
    const guide = readFileSync('doc/guide/server-costs.md', 'utf8').replaceAll('**', '');
    const rows = [...guide.matchAll(/^\| ([\d,]+) \| [^|]+ \| [^|]+ \| €([\d.]+) \| €([\d.]+) \| €([\d.]+) \|$/gm)];
    expect(rows.length).toBe(12);
    for (const [, size, standard, extended, hourly] of rows) {
      const members = Number(size.replaceAll(',', ''));
      expect(targetCost(members, defaults) / 100).toBe(Number(standard));
      expect(targetCost(members, { ...defaults, seedInterval: 1800 }) / 100).toBe(Number(extended));
      expect(targetCost(members, { ...defaults, seedInterval: 3600 }) / 100).toBe(Number(hourly));
    }
  });

  it.each([
    [5, 3360, 12060],
    [20, 2250, 3015],
    [50, 900, 1206],
  ])('matches both mixed profiles for %i peers per member', (peers, small, medium) => {
    expect(plan({ ...defaults, budget: 8.26, peers }).selected?.members).toBe(small);
    expect(plan({ ...defaults, peers }).selected?.members).toBe(medium);
  });

  it('subtracts monthly extras before selecting a tier, down to the cent', () => {
    const calculate = (budget: number) => plan({ ...defaults, budget, extras: 4 }).selected;
    expect(calculate(12.25)).toBeUndefined();
    expect(calculate(12.26)?.tier.cores).toBe(2);
    expect(calculate(18.49)?.tier.cores).toBe(2);
    expect(calculate(18.50)).toMatchObject({ cost: 1850, members: 3015, tabs: 151, active: 60300, rate: 100.5 });
    expect(calculate(30.92)?.tier.projected).toBe(true);
    expect(calculate(1000)?.members).toBe(500000);
  });

  it('keeps downloads at ten minutes and respects peer and tab limits', () => {
    const long = plan({ ...defaults, seedInterval: 1800 });
    expect(long.selected).toMatchObject({ members: 7500, active: 150000, rate: 100, limiting: 'Active peers' });
    expect(plan({ ...defaults, browsing: 100 }).selected?.members).toBe(750);
    expect(plan({ ...defaults, reserve: 0 }).selected?.members).toBe(4020);
  });

  it('quotes and inverts the 500k CPU scenarios, with costs in cents', () => {
    const standard = plan(defaults, 500000).selected;
    expect(standard).toMatchObject({ members: 500000, cost: 73821, tabs: 25000, active: 10000000,
      tier: { units: 11, cores: 176, projected: true } });
    expect(standard?.rate).toBeCloseTo(16666.67);
    const long = { ...defaults, seedInterval: 1800, budget: 469.77 };
    expect(plan(long, 500000).selected).toMatchObject({ cost: 46977, tier: { units: 7 } });
    expect(plan(long).selected?.members).toBe(500000);
    expect(plan({ ...long, budget: 469.76 }).selected!.members).toBeLessThan(500000);
  });

  it('prices hourly seeds with 10-minute downloads in both directions', () => {
    const settings = { ...defaults, seedInterval: 3600, budget: 402.66 };
    const hourly = plan(settings, 500000).selected;
    expect(hourly).toMatchObject({ cost: 40266, tier: { units: 6, cores: 96 }, tabs: 25000 });
    expect(hourly?.rate).toBeCloseTo(9000000 / 3600 + 1000000 / 600);
    expect(plan(settings).selected?.members).toBe(500000);
    expect(plan({ ...settings, budget: 402.65 }).selected!.members).toBeLessThan(500000);
    expect(plan({ ...settings, seedInterval: 3601 }).error).toBeTruthy();
  });

  it('never prices a member count beyond the budget or skips a higher affordable count', () => {
    for (const peers of [5, 20, 50]) {
      for (const budget of [8.26, 14.5, 26.92, 45.36, 67.11, 100, 160, 300]) {
        const settings = { ...defaults, peers, budget };
        const { members } = plan(settings).selected!;
        expect(targetCost(members, settings)).toBeLessThanOrEqual(Math.round(budget * 100));
        expect(targetCost(members + 1, settings)).toBeGreaterThan(Math.round(budget * 100));
      }
    }
  });

  it('rejects incomplete or invalid inputs', () => {
    for (const change of [{ budget: NaN }, { extras: -1 }, { budget: 5.005 }, { peers: 0 }, { browsing: 0 }, { reserve: 100 }]) {
      expect(plan({ ...defaults, ...change }).error).toBeTruthy();
    }
    for (const target of [0, NaN, 500001]) expect(plan(defaults, target).error).toBeTruthy();
  });
});
