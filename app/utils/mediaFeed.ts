// Safari, and every browser on iPhone, only plays a <video src> that answers byte
// ranges. A film converted while it plays cannot, so its pieces are handed over here.
const AHEAD = 40;
const BEHIND = 30;

type Source = new () => MediaSource;

export function feedSource(vendor = navigator.vendor): Source | undefined {
  if (!vendor.startsWith('Apple')) return;
  // iPhone only has the managed one
  const scope = globalThis as { ManagedMediaSource?: Source; MediaSource?: Source };
  return scope.ManagedMediaSource ?? scope.MediaSource;
}

export const feedType = (video: boolean, audio: boolean) =>
  `${video ? 'video' : 'audio'}/mp4; codecs="${[video && 'avc1.640028', audio && 'mp4a.40.2'].filter(Boolean).join(',')}"`;

/** Plays `url` through `source` and returns the address to give the video. */
export function feedVideo(source: MediaSource, video: HTMLVideoElement, url: string, type: string,
  signal: AbortSignal, failed: () => void) {
  // The managed source is refused while the video can be sent to another screen
  video.disableRemotePlayback = true;
  const address = URL.createObjectURL(source);
  signal.addEventListener('abort', () => URL.revokeObjectURL(address), { once: true });
  source.addEventListener('sourceopen', () => {
    pump(source, video, url, type, signal).catch(() => { if (!signal.aborted) failed(); });
  }, { once: true, signal });
  return address;
}

async function pump(source: MediaSource, video: HTMLVideoElement, url: string, type: string, signal: AbortSignal) {
  const buffer = source.addSourceBuffer(type);
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) throw new Error('No stream');
  const reader = response.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      await change(buffer, signal, () => buffer.appendBuffer(value));
      const { buffered } = buffer;
      if (!buffered.length) continue;
      if (video.currentTime - buffered.start(0) > BEHIND * 2) {
        await change(buffer, signal, () => buffer.remove(0, video.currentTime - BEHIND));
      }
      // Not reading slows the converter down too
      while (buffer.buffered.length && buffer.buffered.end(buffer.buffered.length - 1) - video.currentTime > AHEAD) {
        await event(video, 'timeupdate', signal);
      }
    }
    if (source.readyState === 'open') source.endOfStream();
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function change(buffer: SourceBuffer, signal: AbortSignal, action: () => void) {
  const done = event(buffer, 'updateend', signal);
  action();
  await done;
}

function event(target: EventTarget, name: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const stop = () => { target.removeEventListener(name, go); reject(signal.reason); };
    const go = () => { signal.removeEventListener('abort', stop); resolve(); };
    target.addEventListener(name, go, { once: true });
    signal.addEventListener('abort', stop, { once: true });
  });
}
