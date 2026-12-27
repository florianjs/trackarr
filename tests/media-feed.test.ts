import { afterEach, expect, it, vi } from 'vitest';
import { feedSource, feedType, feedVideo } from '../app/utils/mediaFeed';

afterEach(() => vi.unstubAllGlobals());

class FakeBuffer extends EventTarget {
  bytes = 0;
  end = 0;
  removed: number[] = [];
  get buffered() { return { length: this.end ? 1 : 0, start: () => 0, end: () => this.end }; }
  appendBuffer(data: Uint8Array) { this.bytes += data.length; this.end += 20; queueMicrotask(() => this.dispatchEvent(new Event('updateend'))); }
  remove(_: number, to: number) { this.removed.push(to); queueMicrotask(() => this.dispatchEvent(new Event('updateend'))); }
}
class FakeSource extends EventTarget {
  readyState = 'open';
  buffer = new FakeBuffer();
  addSourceBuffer = vi.fn(() => this.buffer);
  endOfStream = vi.fn();
}
function setup(chunks: number, status = 200) {
  const source = new FakeSource(), video = Object.assign(new EventTarget(), { currentTime: 0, disableRemotePlayback: false });
  const failed = vi.fn(), abort = new AbortController();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream({
    start(c) { for (let i = 0; i < chunks; i++) c.enqueue(new Uint8Array(10)); c.close(); },
  }), { status })));
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:film');
  vi.spyOn(URL, 'revokeObjectURL').mockReturnValue();
  const address = feedVideo(source as never, video as never, '/film', feedType(true, true), abort.signal, failed);
  source.dispatchEvent(new Event('sourceopen'));
  return { source, video, failed, abort, address };
}
const settle = () => new Promise(done => setTimeout(done, 20));

it('feeds only Apple browsers, with the managed source on iPhone', () => {
  vi.stubGlobal('MediaSource', FakeSource);
  expect(feedSource('Google Inc.')).toBeUndefined();
  expect(feedSource('')).toBeUndefined();
  expect(feedSource('Apple Computer, Inc.')).toBe(FakeSource);
  class Managed extends FakeSource {}
  vi.stubGlobal('ManagedMediaSource', Managed);
  expect(feedSource('Apple Computer, Inc.')).toBe(Managed);
});

it('names the codecs that the converter writes', () => {
  expect(feedType(true, true)).toBe('video/mp4; codecs="avc1.640028,mp4a.40.2"');
  expect(feedType(true, false)).toBe('video/mp4; codecs="avc1.640028"');
  expect(feedType(false, true)).toBe('audio/mp4; codecs="mp4a.40.2"');
});

it('stays a little ahead of the picture, then ends the stream', async () => {
  const { source, video, address, failed } = setup(8);
  expect(address).toBe('blob:film');
  expect(video.disableRemotePlayback).toBe(true);
  await settle();
  expect(source.buffer.end).toBe(60);
  video.currentTime = 100;
  video.dispatchEvent(new Event('timeupdate'));
  await settle();
  expect(source.buffer.bytes).toBe(80);
  expect(source.buffer.removed).toContain(70);
  expect(source.endOfStream).not.toHaveBeenCalled();
  video.currentTime = 130;
  video.dispatchEvent(new Event('timeupdate'));
  await settle();
  expect(source.endOfStream).toHaveBeenCalledOnce();
  expect(failed).not.toHaveBeenCalled();
});

it('reports a refused stream, but not one that was replaced', async () => {
  const refused = setup(0, 503);
  await settle();
  expect(refused.failed).toHaveBeenCalledOnce();
  const replaced = setup(8);
  await settle();
  replaced.abort.abort();
  await settle();
  expect(replaced.failed).not.toHaveBeenCalled();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:film');
});
