import { describe, expect, it } from 'vitest';
import { artworkBudgetWindow } from '../server/utils/artworkBudget';

describe('durable artwork budget window', () => {
  it('uses one UTC hour boundary for every app node', () => {
    expect(artworkBudgetWindow(Date.UTC(2026, 0, 1, 0, 0, 0))).toBe(Date.UTC(2026, 0, 1, 0, 0, 0));
    expect(artworkBudgetWindow(Date.UTC(2026, 0, 1, 0, 59, 59, 999))).toBe(Date.UTC(2026, 0, 1, 0, 0, 0));
    expect(artworkBudgetWindow(Date.UTC(2026, 0, 1, 1, 0, 0))).toBe(Date.UTC(2026, 0, 1, 1, 0, 0));
  });
});
