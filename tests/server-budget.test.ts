import { describe, expect, it } from 'vitest';
import { defaults, plan } from '../doc/.vitepress/theme/budget';

describe('server budget guide', () => {
  it.each([
    [5, 3360, 12060],
    [20, 2250, 3015],
    [50, 900, 1206],
  ])('matches both published estimates for %i peers per member', (peers, small, medium) => {
    const { options } = plan({ ...defaults, peers });
    expect(options?.map(o => o.members)).toEqual([small, medium]);
  });

  it('subtracts monthly extras before selecting a tier, down to the cent', () => {
    const calculate = (budget: number) => plan({ ...defaults, budget, extras: 4 }).selected;
    expect(calculate(8.56)).toBeUndefined();
    expect(calculate(8.57)?.tier.cores).toBe(2);
    expect(calculate(12.64)?.tier.cores).toBe(2);
    expect(calculate(12.65)).toMatchObject({ cost: 1265, members: 3015, tabs: 151, active: 60300, rate: 100.5 });
    expect(calculate(1000)?.members).toBe(3015);
  });

  it('keeps downloads at ten minutes and respects peer and tab limits', () => {
    const long = plan({ ...defaults, seedInterval: 1800 });
    expect(long.selected).toMatchObject({ members: 7500, active: 150000, rate: 100, limiting: 'Resident peers' });
    expect(plan({ ...defaults, browsing: 100 }).selected?.members).toBe(750);
    expect(plan({ ...defaults, reserve: 0 }).selected?.members).toBe(4020);
  });

  it('rejects incomplete or invalid inputs', () => {
    for (const change of [{ budget: NaN }, { extras: -1 }, { budget: 5.005 }, { peers: 0 }, { browsing: 0 }, { reserve: 100 }]) {
      expect(plan({ ...defaults, ...change }).error).toBeTruthy();
    }
  });
});
