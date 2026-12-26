import { describe, expect, it } from 'vitest';
import { oldestRelease, olderThanPage } from '../app/utils/shoutFeed';

const release = (name: string, username: string | null = 'ada') => ({ name, infoHash: name, uploader: username ? { id: '1', username } : null });
type Row = { id: string; createdAt: string; release?: ReturnType<typeof release> };
const row = (id: string, minute: number, more?: Row['release']): Row => ({ id, createdAt: `2026-12-26T10:0${minute}:00.000Z`, release: more });

describe('messages kept above the latest page', () => {
  const held = [row('old', 1), row('gone', 2, release('gone')), row('kept', 3, release('kept')), row('text', 4)];

  it('drops an announcement the server no longer shows, even next to the page', () => {
    expect(olderThanPage(held, [row('text', 4)], held[1]!.createdAt, { releases: { kept: release('kept', null) } })).toEqual([
      row('old', 1), row('kept', 3, release('kept', null)),
    ]);
  });
  it('drops every announcement when none is confirmed, and keeps texts', () => {
    expect(olderThanPage(held, [row('text', 4)], held[1]!.createdAt).map((m) => m.id)).toEqual(['old']);
  });
  it('keeps announcements loaded while the refresh was running', () => {
    expect(olderThanPage(held, [row('text', 4)], held[2]!.createdAt, { releases: { kept: release('kept') } })).toEqual(held.slice(0, 3));
    expect(olderThanPage(held, [row('text', 4)])).toEqual(held.slice(0, 3));
  });
  it('drops all that was too far to check, so that it loads again', () => {
    expect(olderThanPage(held, [row('text', 4)], held[1]!.createdAt, { releases: { kept: release('kept') }, releasesFrom: held[2]!.createdAt }).map((m) => m.id)).toEqual(['kept']);
  });
  it('keeps nothing above an empty page', () => {
    expect(olderThanPage(held, [])).toEqual([]);
  });
  it('asks to check only from the oldest announcement held', () => {
    expect(oldestRelease(held)).toBe(held[1]!.createdAt);
    expect(oldestRelease([row('old', 1)])).toBeUndefined();
    expect(oldestRelease()).toBeUndefined();
  });
});
