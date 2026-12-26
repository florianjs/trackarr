import { describe, expect, it } from 'vitest';
import { launchRange, videoContainer } from '../server/utils/launchMedia';
import { isUploadRoute } from '../server/utils/requestGuards';
import { pluginConfig } from '../shared/utils/sitePlugins';

const launch = { id: 'launch', title: 'Tomorrow', design: 'beacon', reservations: true, endsAt: '2027-01-01T10:00:00Z' };

describe('launch backgrounds', () => {
  it('keeps older settings valid and refuses external or unrelated uploads', () => {
    expect(pluginConfig.parse(launch)).toEqual(launch);
    const custom = { ...launch, design: 'gradient', color: '#222244', colorEnd: '#fafafa', glass: true };
    expect(pluginConfig.parse(custom)).toEqual(custom);
    expect(pluginConfig.safeParse({ ...custom, color: 'url(https://example.org)' }).success).toBe(false);
    const name = 'launch-' + 'b'.repeat(32) + '.mp4';
    expect(pluginConfig.safeParse({ ...launch, media: name, focus: 100 }).success).toBe(true);
    for (const media of ['https://example.org/' + name, '../' + name, 'quest-123.webp', name + '.svg']) {
      expect(pluginConfig.safeParse({ ...launch, media }).success).toBe(false);
    }
    expect(pluginConfig.safeParse({ ...launch, focus: 101 }).success).toBe(false);
    expect(isUploadRoute('PUT', '/api/admin/plugins')).toBe(true);
    expect(isUploadRoute('POST', '/api/plugins/vote')).toBe(false);
  });

  it('rejects text, truncated containers and files without a video track', () => {
    expect(videoContainer(Buffer.from('<html>' + 'a'.repeat(100)))).toBeUndefined();
    expect(videoContainer(Buffer.from('0000ftypisom'))).toBeUndefined();
    const mp4 = Buffer.from('0000ftypisom00000000moov0000mdat0000');
    mp4.writeUInt32BE(20);
    expect(videoContainer(mp4)).toBeUndefined();
    expect(videoContainer(Buffer.concat([mp4, Buffer.from('vide')]))).toBe('mp4');
  });

  it('supports byte ranges including suffixes, rejecting impossible and multiple ranges', () => {
    expect(launchRange(undefined, 20)).toEqual({ start: 0, end: 19 });
    expect(launchRange('bytes=0-1', 20)).toEqual({ start: 0, end: 1 });
    expect(launchRange('bytes=15-', 20)).toEqual({ start: 15, end: 19 });
    expect(launchRange('bytes=-3', 20)).toEqual({ start: 17, end: 19 });
    expect(launchRange('bytes=1-49', 20)).toEqual({ start: 1, end: 19 });
    for (const value of ['bytes=20-', 'bytes=-0', 'bytes=9-3', 'bytes=1-2,4-5', 'bytes=-']) {
      expect(launchRange(value, 20)).toBeNull();
    }
  });
});
