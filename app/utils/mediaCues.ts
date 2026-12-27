// FFmpeg emits WebVTT with MM:SS.mmm or HH:MM:SS.mmm timestamps.
// Feeding cues as they arrive avoids blocking playback on a <track src>
// whose response stays open until the end of the video.
function seconds(value: string) {
  return value.split(':').reduce((n, part) => n * 60 + Number(part), 0);
}

export async function readMediaCues(stream: ReadableStream<Uint8Array>,
  append: (start: number, end: number, text: string) => void) {
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      const blocks = (pending + (done ? '\n\n' : value)).split(/\r?\n\r?\n/);
      pending = blocks.pop()!;
      for (const block of blocks) {
        const match = /^(\d+(?::\d+){1,2}\.\d+) --> (\d+(?::\d+){1,2}\.\d+)[^\n]*\n([\s\S]+)/m.exec(block);
        if (!match) continue;
        const start = seconds(match[1]!);
        const end = seconds(match[2]!);
        if (start < end && Number.isFinite(end)) append(start, end, match[3]!);
      }
      if (done) return;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
