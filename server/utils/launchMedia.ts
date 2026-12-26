import { randomBytes } from 'node:crypto';
import type { H3Event } from 'h3';
import { LAUNCH_BYTES, pluginChange } from '../../shared/utils/sitePlugins';
import { SPONSOR_BYTES } from '../../shared/utils/sponsor';
import { optimizePoster } from './poster';

export function videoContainer(data: Buffer) {
  // Check container signatures and a video track, never the supplied extension.
  if (data.length < 32) return;
  if (data.toString('ascii', 4, 8) === 'ftyp' && data.readUInt32BE(0) >= 16
    && data.readUInt32BE(0) <= data.length && /^(?:isom|iso[2-9]|mp4[12]|avc1|M4V )$/.test(data.toString('latin1', 8, 12))
    && data.includes('moov') && data.includes('mdat') && data.includes('vide')) return 'mp4';
  if (data.readUInt32BE(0) === 0x1a45dfa3 && data.subarray(0, 256).includes('webm')
    && ['V_VP8', 'V_VP9', 'V_AV1'].some(codec => data.includes(codec))) return 'webm';
}

export async function readPluginUpload(event: H3Event) {
  const form = await readMultipartFormData(event);
  const fields = form?.find(field => field.name === 'change')?.data;
  const file = form?.find(field => field.name === 'media')?.data;
  if (!fields?.length || !file?.length || form?.length !== 2) throw createError({ statusCode: 400 });
  if (fields.length > 16384 || file.length > LAUNCH_BYTES) throw createError({ statusCode: 413 });
  const result = pluginChange.safeParse(parseFields(fields));
  if (!result.success || result.data.action !== 'configure') throw createError({ statusCode: 400 });
  if (result.data.config.id === 'sponsor') {
    if (file.length > SPONSOR_BYTES) throw createError({ statusCode: 413 });
    const data = await optimizePoster(file, 'banner').catch(() => {
      throw createError({ statusCode: 400, message: 'Invalid sponsor image' });
    });
    const name = 'sponsor/' + randomBytes(16).toString('hex') + '.webp';
    result.data.config.media = name;
    return { change: result.data, upload: { name, data, contentType: 'image/webp' } };
  }
  if (result.data.config.id !== 'launch') {
    throw createError({ statusCode: 400, message: 'Expected media settings' });
  }
  const format = videoContainer(file);
  const data = format ? file : await optimizePoster(file, 'banner').catch(() => {
    throw createError({ statusCode: 400, message: 'Invalid launch media' });
  });
  const name = 'launch-' + randomBytes(16).toString('hex') + '.' + (format || 'webp');
  result.data.config.media = name;
  return { change: result.data, upload: { name, data, contentType: format ? 'video/' + format : 'image/webp' } };
}

function parseFields(fields: Buffer): unknown {
  try { return JSON.parse(fields.toString('utf8')); } catch { return null; }
}

export function launchRange(header: string | undefined, size: number) {
  if (!header) return { start: 0, end: size - 1 };
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}
