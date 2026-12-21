import { and, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '../../db';
import { requireUploader } from '../../utils/uploaderAuth';
import { rateLimit } from '../../utils/rateLimit';
import { validateBody } from '../../utils/schemas';

const query = z.object({
  hashes: z.array(z.string().regex(/^[a-f0-9]{40}$/)).min(1).max(200),
  fingerprints: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(200),
});

export default defineEventHandler(async event => {
  const user = await requireUploader(event);
  await rateLimit(event, { windowSec: 60, maxRequests: 60, prefix: 'seed-lookup' });
  const { hashes, fingerprints } = await validateBody(event, query);
  const [state] = await db.select().from(schema.panicState).limit(1);
  if (state?.isEncrypted) throw createError({ statusCode: 503, message: 'Site locked' });

  const { torrents: t, seedFingerprints: f } = schema;
  const visible = and(eq(t.isActive, true), isNotNull(t.torrentData),
    or(eq(t.isApproved, true), eq(t.uploaderId, user.id)));
  const fields = { hash: t.infoHash, approved: t.isApproved };
  // Two indexed lookups. Exact rescue works even before backfilling the
  // optional content index on a pre-existing tracker.
  const exact = await db.select(fields).from(t).where(and(visible, inArray(t.infoHash, hashes)));
  // Two candidates per fingerprint suffice because only the source hash
  // is excluded. A heavily duplicated release cannot crowd out the others.
  const compatible = fingerprints.length
    ? await db.execute<{ hash: string; fingerprint: string; approved: boolean }>(sql`
        SELECT hash, fingerprint, approved FROM (
          SELECT ${t.infoHash} AS hash, ${f.fingerprint} AS fingerprint, ${t.isApproved} AS approved,
            row_number() OVER (PARTITION BY ${f.fingerprint} ORDER BY ${t.isApproved} DESC, ${t.infoHash}) AS position
          FROM ${f} INNER JOIN ${t} ON ${t.infoHash} = ${f.infoHash}
          WHERE ${visible} AND ${inArray(f.fingerprint, fingerprints)}
        ) AS matches WHERE position <= 2 ORDER BY position
      `)
    : [];
  return [...exact.map(row => ({ ...row, fingerprint: null })), ...compatible];
});
