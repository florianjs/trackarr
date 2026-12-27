import { and, asc, desc, eq, ilike } from 'drizzle-orm';
import { db, schema } from '../db';
import { escapeLike } from './validation';

const { torrents, categories } = schema;
const published = and(eq(torrents.isActive, true), eq(torrents.isApproved, true));

const releaseFields = {
  infoHash: torrents.infoHash,
  name: torrents.name,
  size: torrents.size,
  category: categories.name,
  imdbId: torrents.imdbId,
  tmdbId: torrents.tmdbId,
  tvdbId: torrents.tvdbId,
  versionGroup: torrents.versionGroup,
  createdAt: torrents.createdAt,
  isApproved: torrents.isApproved,
};

export type McpRelease = {
  infoHash: string;
  name: string;
  size: number;
  category: string | null;
  imdbId: string | null;
  tmdbId: number | null;
  tvdbId: number | null;
  versionGroup: string | null;
  createdAt: string;
  status: 'published' | 'pending';
};

type McpReleaseRow = Omit<McpRelease, 'createdAt' | 'status'> & { createdAt: Date; isApproved: boolean };

function serializeRelease(value: McpReleaseRow): McpRelease {
  const { isApproved, ...release } = value;
  return { ...release, createdAt: release.createdAt.toISOString(), status: isApproved ? 'published' : 'pending' };
}

function nameTerms(query: string) {
  return query.trim().split(/\s+/).filter(Boolean).slice(0, 12);
}

/** Published catalogue entries only. A blank query never becomes a catalogue dump. */
export async function searchMcpCatalog(query: string, limit: number, offset: number): Promise<McpRelease[]> {
  const terms = nameTerms(query);
  if (!terms.length) return [];
  const matches = /^[a-f0-9]{40}$/i.test(query.trim())
    ? [eq(torrents.infoHash, query.trim().toLowerCase())]
    : terms.map(term => ilike(torrents.name, `%${escapeLike(term)}%`));
  const rows = await db
    .select(releaseFields)
    .from(torrents)
    .leftJoin(categories, eq(categories.id, torrents.categoryId))
    .where(and(published, ...matches))
    .orderBy(desc(torrents.createdAt), asc(torrents.id))
    .limit(limit)
    .offset(offset);
  return rows.map(serializeRelease);
}

/** One published release. Raw .torrent data, descriptions and owner data stay private. */
export async function getMcpRelease(infoHash: string): Promise<McpRelease | null> {
  const [row] = await db
    .select(releaseFields)
    .from(torrents)
    .leftJoin(categories, eq(categories.id, torrents.categoryId))
    .where(and(published, eq(torrents.infoHash, infoHash)))
    .limit(1);
  return row ? serializeRelease(row) : null;
}

/** The signed-in member's releases, including their own pending publications. */
export async function listMcpUploads(userId: string, limit: number, offset: number): Promise<McpRelease[]> {
  const rows = await db
    .select(releaseFields)
    .from(torrents)
    .leftJoin(categories, eq(categories.id, torrents.categoryId))
    .where(and(eq(torrents.uploaderId, userId), eq(torrents.isActive, true)))
    .orderBy(desc(torrents.createdAt), asc(torrents.id))
    .limit(limit)
    .offset(offset);
  return rows.map(serializeRelease);
}
