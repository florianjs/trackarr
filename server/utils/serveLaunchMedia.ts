import type { H3Event } from 'h3';
import { eq, sql } from 'drizzle-orm';
import { db } from '../db';
import { uploads } from '../db/schema';
import { requireAdminSession } from './adminAuth';
import { getLaunch } from './sitePlugins';
import { LAUNCH_MEDIA } from '../../shared/utils/sitePlugins';
import { launchRange } from './launchMedia';

export async function serveLaunchMedia(event: H3Event, name: string) {
  setHeader(event, 'Cache-Control', 'private, no-store');
  if (!LAUNCH_MEDIA.test(name)) throw createError({ statusCode: 404 });
  if ((await getLaunch())?.media !== name) await requireAdminSession(event);

  const match = eq(uploads.name, name);
  const [file] = await db.select({
    size: sql<number>`octet_length(${uploads.data})`, type: uploads.contentType,
  }).from(uploads).where(match);
  if (!file) throw createError({ statusCode: 404 });
  const header = getHeader(event, 'range');
  const range = launchRange(header, file.size);
  setHeader(event, 'Accept-Ranges', 'bytes');
  if (!range) {
    setHeader(event, 'Content-Range', 'bytes */' + file.size);
    setResponseStatus(event, 416);
    return '';
  }
  const length = range.end - range.start + 1;
  // Read only the requested bytes for media probes and seeking.
  const [row] = await db.select({
    data: sql<Buffer>`substring(${uploads.data} from ${range.start + 1}::int for ${length}::int)`.mapWith(uploads.data),
  }).from(uploads).where(match);
  if (!row) throw createError({ statusCode: 404 });
  if (header) {
    setResponseStatus(event, 206);
    setHeader(event, 'Content-Range', `bytes ${range.start}-${range.end}/${file.size}`);
  }
  setHeader(event, 'Content-Type', file.type);
  setHeader(event, 'Content-Length', length);
  setHeader(event, 'X-Content-Type-Options', 'nosniff');
  setHeader(event, 'Content-Security-Policy', "default-src 'none'; sandbox");
  return row.data;
}
