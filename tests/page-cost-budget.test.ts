import { describe, expect, it } from 'vitest';
import { nextBudget, overBudget, table } from './page-cost/budget.mjs';

const budget = { home: { cpu: 10, html: 100, gzip: 20, queries: 15, calls: 2 } };
const page = (change: object) => ({ home: { ...budget.home, ...change } });

describe('page cost budget', () => {
  it('accepts the reference, small text changes and a slower machine', () => {
    expect(overBudget(budget, budget)).toEqual([]);
    expect(overBudget(page({ html: 105, cpu: 40, gzip: 30 }), budget)).toEqual([]);
    expect(overBudget(page({ queries: 12, calls: 0, html: 50 }), budget)).toEqual([]);
  });
  it('refuses one more query, one more API call or a heavier page', () => {
    expect(overBudget(page({ queries: 16 }), budget)).toEqual(['home, SQL queries: 16 instead of 15']);
    expect(overBudget(page({ calls: 3 }), budget)).toHaveLength(1);
    expect(overBudget(page({ html: 105.1 }), budget)).toHaveLength(1);
  });
  it('skips what was not measured, but not a page without a budget', () => {
    expect(overBudget(page({ calls: null }), budget)).toEqual([]);
    expect(overBudget({ other: budget.home }, budget)).toEqual(['other has no budget']);
  });
  it('keeps the budget of the browser calls when they were not measured', () => {
    expect(nextBudget(page({ queries: 12, calls: null }), budget)).toEqual(page({ queries: 12 }));
    expect(nextBudget(page({ calls: 1 }), budget)).toEqual(page({ calls: 1 }));
    expect(nextBudget({ other: { ...budget.home, calls: null } }, budget)).toEqual({ other: { ...budget.home, calls: null } });
  });
  it('shows the reference beside a value that moved', () => {
    expect(table(page({ queries: 16, calls: null }), budget)).toContain('| home | 10 | 100 | 20 | 16 (15) | not measured |');
  });
});
