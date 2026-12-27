import { createHash } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { and, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { errors, type Adapter, type AdapterPayload } from 'oidc-provider';
import { db, schema } from '../db';
import { getSettingFresh, SETTINGS_KEYS, type SettingsExecutor } from '../utils/settings';
import { PANIC_LOCK_ID } from '../utils/panic';

const records = schema.mcpOAuthRecords;
const live = () => gt(records.expiresAt, new Date());
const keyFor = (model: string, id: string) => createHash('sha256').update(model + ':' + id).digest('hex');
type OAuthContext = { executor?: SettingsExecutor; panicGeneration?: string | null };
const executor = new AsyncLocalStorage<OAuthContext>();
const REFRESH_GRANT_LOCK = 82_218;

/** Provider persistence joins the consent transaction when one is open. This
 * prevents a held transaction connection from waiting for another pool slot. */
export function runMcpOAuthRequest<T>(panicGeneration: string | null, work: () => Promise<T>) {
  return executor.run({ ...executor.getStore(), panicGeneration }, work);
}

export function runMcpOAuthWithin<T>(
  tx: SettingsExecutor,
  work: () => Promise<T>,
  panicGeneration: string | null = executor.getStore()?.panicGeneration ?? null,
) {
  return executor.run({ executor: tx, panicGeneration }, work);
}

export function queryExecutor() {
  return executor.getStore()?.executor ?? db;
}

function requestGeneration() {
  return executor.getStore()?.panicGeneration;
}

async function guardOAuthWrite(tx: SettingsExecutor) {
  await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
  const [state] = await tx.select({ locked: schema.panicState.isEncrypted }).from(schema.panicState).limit(1);
  if (state?.locked) throw new errors.InvalidGrant('Authorization was interrupted');
  const expected = requestGeneration();
  const current = await getSettingFresh(SETTINGS_KEYS.MCP_PANIC_GENERATION, tx);
  if (expected !== undefined && expected !== current) {
    throw new errors.InvalidGrant('Authorization was interrupted');
  }
}

async function lockRefreshGrant(tx: SettingsExecutor, grantId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${grantId}, ${REFRESH_GRANT_LOCK}))`);
}

async function hasLiveConnection(tx: SettingsExecutor, grantId: string) {
  const [connection] = await tx.select({ id: schema.mcpConnections.id })
    .from(schema.mcpConnections).where(eq(schema.mcpConnections.id, grantId)).limit(1);
  return Boolean(connection);
}

async function revokeRefreshGrant(tx: SettingsExecutor, grantId: string) {
  await tx.delete(records).where(eq(records.grantId, grantId));
  await tx.delete(schema.mcpConnections).where(eq(schema.mcpConnections.id, grantId));
}

async function revokeRefreshGrantDurably(grantId: string) {
  const revoke = async (tx: SettingsExecutor) => {
    await guardOAuthWrite(tx);
    await lockRefreshGrant(tx, grantId);
    await revokeRefreshGrant(tx, grantId);
  };
  const current = executor.getStore()?.executor;
  return current ? revoke(current) : db.transaction(revoke);
}

/** oidc-provider owns the state machine. Persistence makes each code
 * single-use across app processes and keeps bearer values out of the store. */
export class McpOAuthAdapter implements Adapter {
  constructor(private readonly model: string) {}

  async upsert(id: string, payload: AdapterPayload, expiresIn = 3600) {
    const { jti: _identifier, consumed: _consumed, ...fields } = payload;
    const values = {
      model: this.model,
      payload: this.model === 'Session' ? { ...fields, cookie: id } : fields,
      grantId: payload.grantId ?? null,
      sessionUid: this.model === 'Session' ? payload.uid : null,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
    };
    const persist = async (executor: SettingsExecutor) => {
      await executor.insert(records).values({ ...values, key: keyFor(this.model, id) })
        .onConflictDoUpdate({ target: records.key, set: values });
    };
    const fencedPersist = async (tx: SettingsExecutor) => {
      await guardOAuthWrite(tx);
      if ((this.model === 'AccessToken' || this.model === 'RefreshToken') && payload.grantId) {
        await lockRefreshGrant(tx, payload.grantId);
        if (!await hasLiveConnection(tx, payload.grantId)) {
          throw new errors.InvalidGrant('The authorization was revoked');
        }
      }
      await persist(tx);
    };
    const current = executor.getStore()?.executor;
    return current ? fencedPersist(current) : db.transaction(fencedPersist);
  }

  async find(id: string): Promise<AdapterPayload | undefined> {
    const [row] = await queryExecutor().select().from(records)
      .where(and(eq(records.key, keyFor(this.model, id)), live())).limit(1);
    if (!row) return undefined;
    return {
      ...row.payload,
      jti: id,
      ...(row.consumedAt && { consumed: Math.floor(row.consumedAt.getTime() / 1000) }),
    };
  }

  async findByUid(uid: string): Promise<AdapterPayload | undefined> {
    const [row] = await queryExecutor().select().from(records)
      .where(and(eq(records.model, 'Session'), eq(records.sessionUid, uid), live())).limit(1);
    // Session.findByUid needs the cookie identifier to update the same record.
    return row && { ...row.payload, jti: row.payload.cookie as string };
  }

  // oidc-provider requires this adapter method even when the device grant is
  // not enabled for this REST-only stage.
  async findByUserCode(): Promise<AdapterPayload | undefined> {
    return undefined;
  }

  async consume(id: string) {
    const consume = async (tx: SettingsExecutor) => {
      await guardOAuthWrite(tx);
      const [candidate] = await tx.select({ grantId: records.grantId }).from(records)
        .where(and(eq(records.key, keyFor(this.model, id)), live())).limit(1);
      if (!candidate) return 'invalid' as const;

      if (this.model === 'RefreshToken' && candidate.grantId) {
        await lockRefreshGrant(tx, candidate.grantId);
      }
      const [updated] = await tx.update(records).set({ consumedAt: new Date() })
        .where(and(eq(records.key, keyFor(this.model, id)), live(), isNull(records.consumedAt)))
        .returning({ key: records.key });
      if (updated) return 'consumed' as const;

      if (this.model === 'RefreshToken' && candidate.grantId) {
        // Reuse of a rotating refresh token ends the whole connection. The
        // same advisory lock fences later replacement-token writes.
        await revokeRefreshGrant(tx, candidate.grantId);
      }
      return 'replayed' as const;
    };
    const current = executor.getStore()?.executor;
    const result = await (current ? consume(current) : db.transaction(consume));
    if (result !== 'consumed') throw new errors.InvalidGrant('The authorization has expired or was already used');
  }

  async destroy(id: string) {
    const destroy = async (tx: SettingsExecutor) => {
      await guardOAuthWrite(tx);
      await tx.delete(records).where(eq(records.key, keyFor(this.model, id)));
      if (this.model === 'Grant') await tx.delete(schema.mcpConnections).where(eq(schema.mcpConnections.id, id));
    };
    const current = executor.getStore()?.executor;
    return current ? destroy(current) : db.transaction(destroy);
  }

  async revokeByGrantId(grantId: string) {
    if (this.model !== 'RefreshToken') {
      const revoke = async (tx: SettingsExecutor) => {
        await guardOAuthWrite(tx);
        await tx.delete(records).where(and(eq(records.model, this.model), eq(records.grantId, grantId)));
      };
      const current = executor.getStore()?.executor;
      await (current ? revoke(current) : db.transaction(revoke));
      return;
    }
    // oidc-provider validates the refresh-token client, expiration, binding
    // and grant before calling this adapter hook. Revocation here therefore
    // cannot be triggered by an unauthenticated token lookup.
    await revokeRefreshGrantDurably(grantId);
  }
}

export async function collectExpiredMcpOAuthRecords() {
  const cutoff = new Date();
  await Promise.all([
    db.delete(records).where(lt(records.expiresAt, cutoff)),
    db.delete(schema.mcpConnections).where(lt(schema.mcpConnections.expiresAt, cutoff)),
  ]);
}
