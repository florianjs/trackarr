import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { db, schema } from '../../db';
import demo from '../../media/demo.json';
import { requireAdminSession, type AuthUserState } from '../../utils/adminAuth';
import { logAdminAction } from '../../utils/adminLog';
import { trackerBackupUrls } from '../../utils/announce';
import { isDemoMode } from '../../utils/demo';
import { PANIC_LOCK_ID } from '../../utils/panic';
import { personalizeTorrent } from '../../utils/torrentDownload';
import { invalidateTrackerTorrents } from '../../tracker/client';

// This one Creative Commons fixture is the only seed file available to a
// demo administrator. Never personalize arbitrary uploads on the demo.
export default defineEventHandler(async (event) => {
  const { user } = await requireAdminSession(event);
  if (!isDemoMode()) throw createError({ statusCode: 404 });
  const data = Buffer.from(demo.torrent, 'base64');
  const personalized = personalizeTorrent(data, useRuntimeConfig().public.trackerHttpUrl,
    trackerBackupUrls(), (event.context.authUser as AuthUserState).passkey, true);
  await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
    const [state] = await tx.select().from(schema.panicState).limit(1);
    if (state?.isEncrypted) throw createError({ statusCode: 503 });
    await tx.insert(schema.torrents).values({
      id: randomUUID(), infoHash: demo.hash, torrentData: data, uploaderId: user.id,
      size: demo.size, isApproved: true, approvedAt: new Date(), name: 'ALMA and Chajnantor (1999) [ESO] [CC BY 4.0]',
      description: 'ESO · https://www.eso.org/public/videos/eso9928a/ · CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ · H.264 / MKV · Silent film with added French and English subtitles.',
    }).onConflictDoNothing({ target: schema.torrents.infoHash });
    const [film] = await tx.select({ active: schema.torrents.isActive, approved: schema.torrents.isApproved })
      .from(schema.torrents).where(eq(schema.torrents.infoHash, demo.hash));
    if (!film?.active || !film.approved) throw createError({ statusCode: 409 });
    await tx.insert(schema.torrentStats).values({ infoHash: demo.hash, seeders: 0, leechers: 0, completed: 0 })
      .onConflictDoNothing();
  });
  invalidateTrackerTorrents();
  await logAdminAction(event, user, { action: 'media.demo.seed', targetType: 'torrent', summary: 'Prepared the ESO demo film' });
  setHeader(event, 'Content-Type', 'application/x-bittorrent');
  setHeader(event, 'Content-Disposition', 'attachment; filename="ALMA-ESO.torrent"');
  return personalized;
});
