import { and, asc, eq, gte, gt, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { Zip, ZipDeflate } from 'fflate';
import { db, schema } from '../db';
import { torrentArchiveName } from '../../shared/utils/downloadFilename';

// fflate writes no ZIP64 records: an archive must stay under 65,535 entries
// and 4 GiB. These limits also keep one interrupted download cheap to retry.
export const ARCHIVE_MAX_TORRENTS = 20_000;
export const ARCHIVE_MAX_BYTES = 1024 ** 3;
const BATCH = 10;

export interface ArchivePart {
  /** First and last torrent id of the part, both included */
  from: string;
  to: string;
  count: number;
  bytes: number;
}

const t = schema.torrents;
/** The published catalogue: no pending, withdrawn or held torrent */
const published = and(eq(t.isActive, true), eq(t.isApproved, true), isNull(t.storageHold), isNotNull(t.torrentData));

/** Cut a list ordered by id into archives that stay under both limits. */
export function splitArchive(
  rows: { id: string; bytes: number }[],
  maxTorrents = ARCHIVE_MAX_TORRENTS,
  maxBytes = ARCHIVE_MAX_BYTES
): ArchivePart[] {
  const parts: ArchivePart[] = [];
  let part: ArchivePart | undefined;
  for (const { id, bytes } of rows) {
    if (!part || part.count >= maxTorrents || part.bytes + bytes > maxBytes) {
      part = { from: id, to: id, count: 0, bytes: 0 };
      parts.push(part);
    }
    part.to = id;
    part.count++;
    part.bytes += bytes;
  }
  return parts;
}

export async function listArchiveParts(): Promise<ArchivePart[]> {
  const rows = await db
    .select({ id: t.id, bytes: sql<number>`octet_length(${t.torrentData})`.mapWith(Number) })
    .from(t)
    .where(published)
    .orderBy(asc(t.id));
  return splitArchive(rows);
}

/**
 * ZIP of the published torrents between two ids, a few rows at a time so that
 * the archive never sits in memory. Files that cannot be read are named in
 * skipped.txt rather than left out silently.
 */
export async function* torrentArchive(
  from: string,
  to: string,
  personalize: (data: Buffer) => Uint8Array
): AsyncGenerator<Uint8Array> {
  let chunks: Uint8Array[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    chunks.push(chunk);
  });
  function add(name: string, data: Uint8Array) {
    // Piece hashes do not compress. Level 0 keeps the deflate method, which
    // every reader accepts with the trailing sizes a streamed ZIP needs.
    const file = new ZipDeflate(name, { level: 0 });
    zip.add(file);
    file.push(data, true);
  }

  const skipped: string[] = [];
  let after: string | undefined;
  for (;;) {
    const rows = await db
      .select({ id: t.id, infoHash: t.infoHash, name: t.name, data: t.torrentData })
      .from(t)
      .where(and(published, after === undefined ? gte(t.id, from) : gt(t.id, after), lte(t.id, to)))
      .orderBy(asc(t.id))
      .limit(BATCH);
    for (const row of rows) {
      let file: Uint8Array;
      try {
        file = personalize(row.data!);
      } catch {
        skipped.push(`${row.infoHash} ${row.name.replace(/\s+/g, ' ')}`);
        continue;
      }
      add(torrentArchiveName(row.name, row.infoHash), file);
    }
    if (chunks.length) yield Buffer.concat(chunks);
    chunks = [];
    if (rows.length < BATCH) break;
    after = rows.at(-1)!.id;
  }
  if (skipped.length) add('skipped.txt', Buffer.from(skipped.join('\n') + '\n'));
  zip.end();
  yield Buffer.concat(chunks);
}
