/** Optional, restartable backfill for trackers created before migration 0040. */
import { and, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm';
import bencode from 'bencode';
import { db, schema, closeDatabase } from '../server/db';
import { PANIC_LOCK_ID } from '../server/utils/panic';
import { seedFingerprint } from '../shared/utils/release/crossSeed';

const { torrents: t, seedFingerprints: f } = schema;
let after = '';
let indexed = 0;
let skipped = 0;
try {
  while (true) {
    const count = await db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock_shared(${PANIC_LOCK_ID})`);
      const [state] = await tx.select().from(schema.panicState).limit(1);
      if (state?.isEncrypted) throw new Error('Site locked');
      const rows = await tx.select({ hash: t.infoHash, data: t.torrentData })
        .from(t).leftJoin(f, eq(f.infoHash, t.infoHash))
        .where(and(gt(t.infoHash, after), isNull(f.infoHash), isNotNull(t.torrentData)))
        .orderBy(t.infoHash).limit(16);
      const values = [];
      for (const { hash, data } of rows) {
        after = hash;
        let fingerprint = null;
        try { fingerprint = seedFingerprint(bencode.decode(data!).info); } catch { /* unsupported */ }
        if (fingerprint) values.push({ infoHash: hash, fingerprint });
        else skipped++;
      }
      if (values.length) {
        indexed += (await tx.insert(f).values(values).onConflictDoNothing().returning()).length;
      }
      return rows.length;
    });
    if (!count) break;
  }
  console.log(`Indexed ${indexed}, skipped ${skipped}`);
} finally {
  await closeDatabase();
}
