import { z } from 'zod';
import { pipeline } from 'node:stream/promises';
import { validateQuery } from '../../utils/schemas';
import { Player } from '../../media/session';
import { convert, serveBytes, sidecar, withSource } from '../../media/codec';

export default defineEventHandler(async (event) => {
  const player = await Player.get(event);
  const { reader, file, meter, metadata } = player;
  const { audio, sub, start, key, mode } = validateQuery(event, z.object({
    audio: z.coerce.number().int().optional(), sub: z.coerce.number().int().optional(),
    start: z.coerce.number().min(0).max(604800).default(0), key: z.string().regex(/^\d{1,10}$/),
    mode: z.enum(['original', 'convert', 'captions']),
  }));
  const sound = metadata?.audio.find(s => s.index === audio);
  const track = metadata?.subtitles.find(s => s.index === sub);
  const external = sub != null && sub < 0 ? player.source.subtitles[-1 - sub] : undefined;
  if (!metadata || (metadata.audio.length && !sound) || (sub != null && !track && !external)
    || (mode === 'original' && !metadata.direct) || (mode === 'captions' && !external && (!track || track.bitmap))) {
    throw createError({ statusCode: 400, message: 'Unsupported selection' });
  }

  const res = event.node.res;
  setHeader(event, 'X-Accel-Buffering', 'no');
  setHeader(event, 'Cross-Origin-Resource-Policy', 'same-origin');
  return player.stream(event, async (signal) => {
    if (mode === 'original') {
      res.setHeader('Content-Type', metadata.mime!);
      return serveBytes(res, getHeader(event, 'range'), reader, file, signal, meter, event.method === 'HEAD');
    }
    if (event.method === 'HEAD') return void res.end();
    if (mode === 'captions') {
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      if (external) {
        const parts = [];
        for await (const chunk of reader.read(external, 0, external.size - 1, signal)) parts.push(chunk);
        res.end(await sidecar(Buffer.concat(parts), signal, start));
      } else {
        await pipeline(player.captions(key), res, { signal });
      }
      return;
    }
    res.setHeader('Content-Type', metadata.video == null ? 'audio/mp4' : 'video/mp4');
    const transcode = player.startConversion(signal);
    await withSource(reader, file, transcode, url =>
      convert(url, res, transcode, metadata.video, sound?.index, track, start, stream => player.captions(key, stream)), meter);
  });
});
