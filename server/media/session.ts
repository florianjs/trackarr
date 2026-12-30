import { randomUUID } from 'node:crypto';
import { PassThrough, type Readable } from 'node:stream';
import type { H3Event } from 'h3';
import { eq, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { requireAuthSession, readAuthUser } from '../utils/adminAuth';
import { getFreeleechState, getMinRatio, isStaffTwoFactorRequired } from '../utils/settings';
import { staffNeedsTwoFactor } from '../../shared/utils/twoFactor';
import { hasRolePermission } from '../utils/memberRoles';
import { infoHashSchema, validateParam } from '../utils/schemas';
import { canAccessTorrent, canDownloadTorrent } from '../../shared/utils/contentRights';
import { contentActor } from '../utils/contentActor';
import { playableHash, playerSettings } from './policy';
import { PieceReader, PlaybackMeter, readSource, type Source, type SourceFile } from './source';
import { probe, withSource } from './codec';
import type { PlayerSettings } from '../../shared/utils/mediaPlayer';

function unavailable(): never {
  throw createError({ statusCode: 404, message: 'Playback unavailable' });
}

export async function mediaMenu(event: H3Event) {
  const { user } = await requireAuthSession(event);
  const hash = validateParam(event, 'hash', infoHashSchema);
  const policy = await playerSettings();
  if (!policy.enabled || !playableHash(hash) || !(await hasRolePermission(user, 'canWatch'))) unavailable();
  const [torrent] = await db.select({
    torrentData: schema.torrents.torrentData, uploaderId: schema.torrents.uploaderId,
    isApproved: schema.torrents.isApproved, isActive: schema.torrents.isActive,
    downloadRoleIds: schema.torrents.downloadRoleIds,
  }).from(schema.torrents).where(eq(schema.torrents.infoHash, hash));
  if (!torrent?.torrentData || !torrent.isApproved || !canAccessTorrent(user, torrent) ||
    // Watching reads the same content: a download restriction covers it too
    !canDownloadTorrent(contentActor(event, user), torrent)) unavailable();
  if ((await getFreeleechState()).active) policy.percent = 0;
  if (policy.percent && user.id !== torrent.uploaderId) {
    const min = await getMinRatio();
    const [stats] = await db.select({ up: schema.users.uploaded, down: schema.users.downloaded })
      .from(schema.users).where(eq(schema.users.id, user.id));
    if (!stats || (stats.down > 0 && stats.up / stats.down < min)) {
      throw createError({ statusCode: 403, message: 'Low ratio' });
    }
  }
  try {
    return { userId: user.id, policy, source: readSource(torrent.torrentData, hash) };
  } catch { unavailable(); }
}

// One bounded, ephemeral player per member. No peer addresses or viewing
// history are saved. A session id alone never authorizes a request.
const players = new Map<string, Player>();
const maxPlayers = 6;
export class Player {
  readonly id = randomUUID();
  readonly lifetime = new AbortController();
  readonly reader: PieceReader;
  readonly meter: PlaybackMeter;
  metadata?: Awaited<ReturnType<typeof probe>>;
  private timer: NodeJS.Timeout;
  private active = new Set<AbortController>();
  private conversion?: AbortController;
  private feed?: { key: string; pipe: PassThrough };
  private readonly created = Date.now();

  constructor(readonly userId: string, readonly source: Source, readonly file: SourceFile, readonly policy: PlayerSettings,
    private version: number) {
    players.get(userId)?.close();
    if (players.size >= maxPlayers) throw createError({ statusCode: 503, message: 'Player busy' });
    players.set(userId, this);
    this.reader = new PieceReader(source);
    this.meter = new PlaybackMeter(policy, file, source.length, async (bytes) => {
      if ((await getFreeleechState()).active) return;
      await db.update(schema.users).set({ downloaded: sql`${schema.users.downloaded} + ${bytes}` })
        .where(eq(schema.users.id, userId));
    });
    this.timer = setInterval(() => {
      if ((!this.active.size && Date.now() - this.lastUse > 5 * 60_000) || Date.now() - this.created > 8 * 3600_000) {
        this.close();
      } else {
        this.check().catch(() => this.close());
      }
    }, 15000);
    this.timer.unref();
  }

  private lastUse = Date.now();
  private async check() {
    const [settings, user, [torrent], free, panic] = await Promise.all([
      playerSettings(), readAuthUser(this.userId),
      db.select({ active: schema.torrents.isActive, approved: schema.torrents.isApproved,
        uploaderId: schema.torrents.uploaderId, downloadRoleIds: schema.torrents.downloadRoleIds })
        .from(schema.torrents).where(eq(schema.torrents.infoHash, this.source.hash)),
      getFreeleechState(),
      db.query.panicState.findFirst({ columns: { isEncrypted: true } }),
    ]);
    // Same rule as a new session: staff without the required two-factor are ordinary members
    const suspended = !!user && staffNeedsTwoFactor(user, user.totpEnabled, await isStaffTwoFactorRequired());
    if (panic?.isEncrypted || !settings.enabled || !torrent?.active || !torrent.approved || !user || user.isBanned || user.ipHold ||
      (user.reservedUntil && user.reservedUntil > Date.now()) ||
      user.paymentPending || user.sessionVersion !== this.version || settings.billing !== this.policy.billing ||
      (!free.active && settings.percent !== this.policy.percent) ||
      !canDownloadTorrent({ id: this.userId, roleId: user.roleId, isAdmin: user.isAdmin && !suspended, isModerator: user.isModerator && !suspended }, torrent) ||
      !(await hasRolePermission({ id: this.userId, isAdmin: user.isAdmin && !suspended, isModerator: user.isModerator && !suspended }, 'canWatch'))) {
      this.close();
      unavailable();
    }
  }

  static async get(event: H3Event) {
    const { user } = await requireAuthSession(event);
    const player = players.get(user.id);
    if (!player || !playableHash(player.source.hash) || player.id !== getRouterParam(event, 'id')) unavailable();
    await player.check();
    return player;
  }

  async prepare(event: H3Event) {
    const cancel = () => this.close();
    event.node.res.once('close', cancel);
    try {
      if (event.node.res.destroyed) unavailable();
      const stop = this.lifetime.signal;
      this.metadata = await withSource(this.reader, this.file, stop, url => probe(url, this.file, stop));
      stop.throwIfAborted();
      const { duration, direct, audio, subtitles } = this.metadata;
      const external = this.source.subtitles.map(s => ({ index: -1 - s.index, label: s.name }));
      return { id: this.id, duration, direct, audio, subtitles: [...subtitles, ...external] };
    } catch {
      this.close();
      throw createError({ statusCode: 503, message: 'Media unavailable' });
    } finally {
      event.node.res.off('close', cancel);
    }
  }

  async stream(event: H3Event, run: (signal: AbortSignal) => Promise<void>) {
    if (this.active.size >= 4) throw createError({ statusCode: 429, message: 'Too many streams' });
    const ctrl = new AbortController();
    this.active.add(ctrl);
    const res = event.node.res;
    if (res.destroyed) ctrl.abort();
    else res.once('close', () => ctrl.abort());
    try {
      const stop = AbortSignal.any([ctrl.signal, this.lifetime.signal]);
      stop.throwIfAborted();
      await run(stop);
    } catch {
      if (!res.headersSent && !res.destroyed) {
        res.removeHeader('Content-Length');
        res.writeHead(503).end();
      } else res.destroy();
    } finally {
      ctrl.abort();
      this.active.delete(ctrl);
      this.lastUse = Date.now();
    }
  }

  // A seek or track change supersedes the previous encoder.
  startConversion(signal: AbortSignal) {
    this.conversion?.abort();
    this.conversion = new AbortController();
    return AbortSignal.any([signal, this.conversion.signal]);
  }

  // The text track and the movie can be requested in either order.
  captions(key: string, input?: Readable) {
    if (this.feed?.key !== key) {
      this.feed?.pipe.destroy();
      this.feed = { key, pipe: new PassThrough() };
    }
    const { pipe } = this.feed;
    if (input) {
      // Keep draining FFmpeg even if the browser has turned subtitles off.
      let bytes = 0;
      input.on('data', (data: Buffer) => {
        bytes += data.length;
        if (bytes <= 8 * 1024 ** 2 && !pipe.destroyed) pipe.write(data);
        else pipe.end();
      });
      input.once('close', () => pipe.end());
      input.on('error', () => pipe.end());
    }
    return pipe;
  }

  close() {
    clearInterval(this.timer);
    this.lifetime.abort();
    this.feed?.pipe.destroy();
    if (players.get(this.userId) === this) players.delete(this.userId);
  }
}
