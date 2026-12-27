import { describe, it, expect, vi } from 'vitest';

vi.mock('../../server/redis/client', () => ({ redis: {} }));
vi.mock('../../server/utils/logger', () => ({ securityLogger: { warn() {}, error() {} } }));

const { parseTrackerEvent, trackerEventAlert } = await import('../../server/utils/trackerEvents');
const { SecurityAlertType } = await import('../../server/utils/alerts');

describe('tracker abuse events', () => {
  it('parses the JSON the tracker writes', () => {
    expect(
      parseTrackerEvent('{"kind":"blocked_client","ip":"203.0.113.5","failures":120,"at":42}')
    ).toEqual({ kind: 'blocked_client', ip: '203.0.113.5', failures: 120, at: 42 });
    expect(parseTrackerEvent('{"kind":"other"}')).toBeNull();
    expect(parseTrackerEvent('not json')).toBeNull();
  });

  it('only accepts new events while a panic purge is pending', () => {
    const raw = '{"kind":"blocked_client","ip":"71c3fe563ea5b0b4","failures":120,"at":42}';
    expect(parseTrackerEvent(raw, 42)).toBeNull();
    expect(parseTrackerEvent(raw, 41)?.at).toBe(42);
  });

  it('maps a blocked client to a brute force alert per IP', () => {
    const alert = trackerEventAlert({ kind: 'blocked_client', ip: '203.0.113.5', failures: 120, at: 0 });
    expect(alert.type).toBe(SecurityAlertType.BRUTE_FORCE_DETECTED);
    expect(alert.subject).toBe('tracker:203.0.113.5');
  });

  it('maps an upload larger than the swarm could take to a ratio cheat alert', () => {
    const raw = `{"kind":"oversized_upload","ip":"71c3fe563ea5b0b4","user_id":"u1","info_hash":"${'ab'.repeat(20)}","credited":1468006400,"size":1234,"leechers":1,"at":42}`;
    const event = parseTrackerEvent(raw);
    expect(event?.kind).toBe('oversized_upload');
    const alert = trackerEventAlert(event!, 'mallory');
    expect(alert.type).toBe(SecurityAlertType.RATIO_CHEAT_SUSPECTED);
    expect(alert.subject).toBe('cheat:u1');
    expect(alert.description).toContain('mallory was credited 1.4 GiB in one announce on a 1.2 KiB torrent');
    // The tracker sends the hashed address, never the raw one
    expect(alert.ip).toBe('71c3fe563ea5b0b4');
    expect(alert.details).toMatchObject({ creditedBytes: 1468006400, torrentBytes: 1234, leechers: 1 });
  });

  it('maps an impossible upload to a ratio cheat alert per user', () => {
    const alert = trackerEventAlert(
      {
        kind: 'impossible_upload',
        ip: '203.0.113.5',
        user_id: 'u1',
        info_hash: 'ab'.repeat(20),
        claimed: 5 * 1024 ** 4,
        at: 0,
      },
      'alice'
    );
    expect(alert.type).toBe(SecurityAlertType.RATIO_CHEAT_SUSPECTED);
    expect(alert.subject).toBe('cheat:u1');
    expect(alert.description).toContain('alice claimed 5120.0 GiB');
  });
});
