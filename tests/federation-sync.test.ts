import { describe, expect, it } from 'vitest';
import { LEASE_MS, retryDelay } from '../server/federation/lease';
import { BASELINE, INTERVAL, cursorSchema, readBatch } from '../server/federation/protocol';

describe('federation polling and recovery', () => {
  it('can finish three bounded requests and recover before the canary deadline', () => {
    expect(LEASE_MS).toBeGreaterThan(3*12_000);
    expect(LEASE_MS+INTERVAL).toBeLessThan(3*INTERVAL);
  });
  it('increases the randomized interval without exceeding five minutes', () => {
    expect(retryDelay(0,undefined,0)).toBe(15_000);
    expect(retryDelay(1,undefined,0.5)).toBe(45_000);
    expect(retryDelay(30,undefined,1)).toBe(300_000);
  });
  it('honors a bounded retry delay from the partner and discards malformed values', () => {
    expect(retryDelay(0,'120',0)).toBe(120_000);
    expect(retryDelay(0,'9999999999999',0)).toBe(300_000);
    for (const header of ['-2','NaN','0.1','50 seconds','1e9']) {
      expect(retryDelay(0,header,0)).toBe(15_000);
    }
  });
  it('skips isolated corrupt items while keeping later copies in the same response', () => {
    const ids = ['a','b','c'].map(c => c.repeat(40));
    const input = ids.map(hash => ({hash,data:'YQ==',epoch:BASELINE}));
    input[0]!.data = 'YQ==??';
    input[1]!.epoch = 'invalid';
    const result = readBatch(input,ids);
    expect(result.map(item=>item.bytes?.toString())).toEqual([undefined,undefined,'a']);
    expect(() => readBatch(input,[...ids].reverse())).toThrow();
    expect(() => readBatch([],ids)).toThrow();
  });
  it('accepts a keyset position even when the previous item no longer exists', () => {
    for (const value of ['', 'a2'.repeat(20)]) expect(cursorSchema.safeParse(value).success).toBe(true);
    for (const value of [null,'outdated','f'.repeat(41)]) expect(cursorSchema.safeParse(value).success).toBe(false);
  });
});
