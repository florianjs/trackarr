import { createHash, createHmac } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { and, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { errors, type Adapter, type AdapterPayload } from 'oidc-provider';
import { db, schema } from '../db';
import type { SettingsExecutor } from '../utils/settings';
import { decrypt, encrypt, PANIC_LOCK_ID } from '../utils/panic';
import { mcpConfig } from './config';

const records = schema.mcpOAuthRecords;
const live = () => gt(records.expiresAt, new Date());
const keyFor = (model: string, id: string) => createHash('sha256').update(model + ':' + id).digest('hex');
function deviceKey() {
  if (!mcpConfig) throw createError({ statusCode: 503, message: 'OAuth is unavailable' });
  return createHash('sha256').update('trackarr:mcp-device:v1\0').update(mcpConfig.cookieKey).digest();
}
function deviceUserCodeKey(userCode: string) {
  return createHmac('sha256', deviceKey()).update('user-code\0').update(userCode).digest('hex');
}
const executor = new AsyncLocalStorage<SettingsExecutor>();

/** Provider persistence joins the consent transaction when one is open. This
 * prevents a held transaction connection from waiting for another pool slot. */
export function runMcpOAuthWithin<T>(tx: SettingsExecutor, work: () => Promise<T>) {
  return executor.run(tx, work);
}

export function queryExecutor() {
  return executor.getStore() ?? db;
}

/** oidc-provider owns the state machine. Persistence makes each code
 * single-use across app processes and keeps bearer values out of the store. */
export class McpOAuthAdapter implements Adapter {
  constructor(private readonly model: string) {}

  async upsert(id: string, payload: AdapterPayload, expiresIn = 3600) {
    const { jti: _identifier, consumed: _consumed, ...fields } = payload;
    const storedPayload = this.model === 'DeviceCode' && typeof fields.userCode === 'string'
      ? { ...fields, userCode: encrypt(fields.userCode, deviceKey()) }
      : fields;
    const values = {
      model: this.model,
      payload: this.model === 'Session' ? { ...storedPayload, cookie: id } : storedPayload,
      grantId: payload.grantId ?? null,
      sessionUid: this.model === 'Session' ? payload.uid : null,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
    };
    const persist = async (executor: SettingsExecutor) => {
      await executor.insert(records).values({ ...values, key: keyFor(this.model, id) })
        .onConflictDoUpdate({ target: records.key, set: values });
      if (this.model !== 'DeviceCode' || typeof payload.userCode !== 'string') return;
      await executor.insert(records).values({
        key: deviceUserCodeKey(payload.userCode),
        model: 'DeviceCodeUserCode',
        payload: { deviceCode: encrypt(id, deviceKey()) },
        grantId: null,
        sessionUid: null,
        expiresAt: new Date(Date.now() + expiresIn * 1000),
      }).onConflictDoUpdate({
        target: records.key,
        set: { payload: { deviceCode: encrypt(id, deviceKey()) }, expiresAt: new Date(Date.now() + expiresIn * 1000) },
      });
    };
    if (this.model !== 'DeviceCode') return persist(queryExecutor());

    // A device exchange may begin just before panic mode. Keep both records
    // behind the shared advisory lock, then recheck the durable state before
    // making an exchange available.
    const current = executor.getStore();
    const guardedPersist = async (tx: SettingsExecutor) => {
      await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
      const [panic] = await tx.select({ locked: schema.panicState.isEncrypted }).from(schema.panicState).limit(1);
      if (panic?.locked) throw createError({ statusCode: 423, message: 'OAuth is unavailable while Trackarr is locked' });
      await persist(tx);
    };
    if (current) return guardedPersist(current);
    return db.transaction(guardedPersist);
  }

  async find(id: string): Promise<AdapterPayload | undefined> {
    const [row] = await queryExecutor().select().from(records)
      .where(and(eq(records.key, keyFor(this.model, id)), live())).limit(1);
    if (!row) return undefined;
    const payload = { ...row.payload };
    if (this.model === 'DeviceCode') {
      if (typeof payload.userCode !== 'string') return undefined;
      try {
        payload.userCode = decrypt(payload.userCode, deviceKey());
      } catch {
        return undefined;
      }
    }
    return {
      ...payload,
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

  async findByUserCode(userCode: string): Promise<AdapterPayload | undefined> {
    const [index] = await queryExecutor().select({ payload: records.payload }).from(records)
      .where(and(eq(records.key, deviceUserCodeKey(userCode)), live())).limit(1);
    const encoded = index?.payload.deviceCode;
    if (typeof encoded !== 'string') return undefined;
    try {
      return this.find(decrypt(encoded, deviceKey()));
    } catch {
      return undefined;
    }
  }

  async consume(id: string) {
    const [updated] = await queryExecutor().update(records).set({ consumedAt: new Date() })
      .where(and(eq(records.key, keyFor(this.model, id)), live(), isNull(records.consumedAt)))
      .returning({ key: records.key });
    if (!updated) throw new errors.InvalidGrant('The authorization has expired or was already used');
  }

  async destroy(id: string) {
    const payload = this.model === 'DeviceCode' ? await this.find(id) : undefined;
    await queryExecutor().delete(records).where(eq(records.key, keyFor(this.model, id)));
    const userCode = payload?.userCode;
    if (typeof userCode === 'string') {
      await queryExecutor().delete(records).where(eq(records.key, deviceUserCodeKey(userCode)));
    }
    if (this.model === 'Grant') await queryExecutor().delete(schema.mcpConnections).where(eq(schema.mcpConnections.id, id));
  }

  async revokeByGrantId(grantId: string) {
    await queryExecutor().delete(records).where(and(eq(records.model, this.model), eq(records.grantId, grantId)));
  }
}

export async function collectExpiredMcpOAuthRecords() {
  const cutoff = new Date();
  await Promise.all([
    db.delete(records).where(lt(records.expiresAt, cutoff)),
    db.delete(schema.mcpConnections).where(lt(schema.mcpConnections.expiresAt, cutoff)),
  ]);
}
