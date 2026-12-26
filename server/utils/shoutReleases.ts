import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '../db';
import { databaseTime } from '../../shared/utils/databaseTime';
import { getSettingFresh, SETTINGS_KEYS, setSetting, shoutboxAllowed, type SettingsExecutor, type SettingsTransaction } from './settings';
import { bumpChannelVersion } from './shoutbox';
import { checkPanic } from './sitePlugins';

// A large bulk approval arrives over several runs instead of filling the page
const PER_RUN = 10;
// Older than this after an outage: no longer news
const MAX_AGE = '24 hours';

const configSchema = z.object({ channelId: z.uuid(), since: z.string() });

/** Held by each run and each change of these settings, so a run never posts on settings just replaced */
export const lockShoutSettings = (tx: SettingsTransaction) => tx.execute(sql`select pg_advisory_xact_lock(7202667)`);

/** Where new torrents are announced, or null when nothing is announced */
export async function getShoutReleases(executor: SettingsExecutor = db) {
  const raw = await getSettingFresh(SETTINGS_KEYS.SHOUTBOX_RELEASES, executor);
  if (!raw) return null;
  try {
    return configSchema.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    return null;
  }
}

/** Always starts from now: a new channel or a resumed shoutbox gets no backlog */
export async function setShoutReleases(channelId: string | null, executor: SettingsExecutor = db) {
  await setSetting(
    SETTINGS_KEYS.SHOUTBOX_RELEASES,
    channelId ? JSON.stringify({ channelId, since: databaseTime(new Date()) }) : '',
    executor
  );
}

/**
 * Announce the torrents members can see since the last run. It reads the
 * catalogue rather than hooking each way to approve a torrent: approval never
 * waits for the chat, and a failed run is simply made up by the next one.
 *
 * The unique index on torrent_id is the idempotency key: two nodes, a retry or
 * a second approval never announce a torrent twice, even once deleted from the
 * chat by the staff.
 */
export async function announceReleases(): Promise<number> {
  const sent = await db.transaction(async (tx) => {
    // Names are ciphertext in panic mode
    await checkPanic(tx);
    await lockShoutSettings(tx);
    const config = await getShoutReleases(tx);
    if (!config) return null;
    if (!shoutboxAllowed(await getSettingFresh(SETTINGS_KEYS.SHOUTBOX_ENABLED, tx))) {
      // Follows the pause, in case an app node of an older version ends it
      await setShoutReleases(config.channelId, tx);
      return null;
    }
    const [channel] = await tx.select({ id: schema.shoutChannels.id }).from(schema.shoutChannels)
      .where(eq(schema.shoutChannels.id, config.channelId)).for('share');
    if (!channel) return null;
    // The site speaks, through its oldest admin account. The uploader is read
    // when the message is shown, with their privacy settings of that moment.
    const rows = await tx.execute(sql`
      with due as (
        select t.id, t.name, row_number() over (order by coalesce(t.approved_at, t.created_at), t.id) as n
        from torrents t
        where t.is_active and t.is_approved
          and coalesce(t.approved_at, t.created_at) > ${config.since}::timestamp
          and coalesce(t.approved_at, t.created_at) > now()::timestamp - ${MAX_AGE}::interval
          and not exists (select 1 from shout_messages m where m.torrent_id = t.id)
        order by coalesce(t.approved_at, t.created_at), t.id
        limit ${PER_RUN}
      )
      insert into shout_messages (id, channel_id, user_id, body, torrent_id, created_at)
      select gen_random_uuid()::text, ${channel.id}, author.id, 'New: ' || left(due.name, 300), due.id,
        now() + due.n * interval '1 millisecond'
      from due, (select id from users where is_admin order by created_at, id limit 1) author
      on conflict do nothing
      returning id`);
    return { channelId: channel.id, count: rows.length };
  });
  if (!sent?.count) return 0;
  await bumpChannelVersion(sent.channelId);
  return sent.count;
}
