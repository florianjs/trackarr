import { and, desc, eq, inArray, isNotNull, or } from 'drizzle-orm';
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
  const compatible = fingerprints.length
    ? await db.select({ ...fields, fingerprint: f.fingerprint }).from(f)
      .innerJoin(t, eq(t.infoHash, f.infoHash))
      .where(and(visible, inArray(f.fingerprint, fingerprints)))
      .orderBy(desc(t.isApproved), t.infoHash).limit(1000)
    : [];
  return [...exact.map(row => ({ ...row, fingerprint: null })), ...compatible];
});
