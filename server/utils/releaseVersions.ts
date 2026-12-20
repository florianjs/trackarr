import { and, desc, eq, ilike, inArray, or, type SQL } from 'drizzle-orm';
import { matchRelease, releaseIdentity, type Release, type Version } from '../../shared/utils/mediaVersions';
import { db, schema } from '../db';
import { getStatsMany } from '../redis/cache';

const { torrents: t, categories: c, users } = schema;
const fields = {
  id:t.id, versionGroup:t.versionGroup, infoHash: t.infoHash, name:t.name, imdbId:t.imdbId, tmdbId:t.tmdbId, tvdbId:t.tvdbId,
  category:{name:c.name, newznabId:c.newznabId},
};
const visible = and(eq(t.isApproved,true), eq(t.isActive,true));
function byMedia(rows: Release[]) {
  const ids = ['imdbId','tmdbId','tvdbId'] as const;
  const conditions: SQL[] = [];
  for (const key of ids) {
    const values = [...new Set(rows.map(r => r[key]).filter(v => v != null))];
    if (values.length) conditions.push(inArray(t[key], values));
  }
  const groups = rows.flatMap(row => row.versionGroup ?? row.id ?? []);
  const originals = rows.flatMap(row => row.versionGroup ? [row.versionGroup] : []);
  if (groups.length) conditions.push(inArray(t.versionGroup,groups));
  if (originals.length) conditions.push(inArray(t.id,originals));
  return or(...conditions);
}

// One indexed lookup for all identified releases on a catalogue page.
export async function versionCounts(rows: Release[]) {
  const match = byMedia(rows);
  const counts = new Map<string, number>();
  if (!match) return counts;
  const candidates = await db.select(fields).from(t).leftJoin(c,eq(c.id,t.categoryId))
    .where(and(visible,match));
  for (const row of rows) {
    const n = candidates.filter(other => matchRelease(row,other)==='exact').length;
    if (n) counts.set(row.infoHash, n+1);
  }
  return counts;
}

export async function otherVersions(row: Release): Promise<Version[]> {
  const {title,year,movie} = releaseIdentity(row);
  const fallback = movie && title && year ? ilike(t.name,'%'+title.split(' ').join('%')+'%'+year+'%') : undefined;
  const match = or(byMedia([row]), fallback);
  if (!match) return [];
  const candidates = await db.select({...fields,size:t.size,createdAt:t.createdAt,uploader:users.username})
    .from(t).leftJoin(c,eq(c.id,t.categoryId)).leftJoin(users,eq(users.id,t.uploaderId))
    .where(and(visible,match)).orderBy(desc(t.createdAt),t.id);
  const related = candidates.flatMap(candidate => {
    const kind = matchRelease(row,candidate);
    if (!kind) return [];
    const {infoHash,name,size,createdAt,uploader} = candidate;
    return [{infoHash,name,size,createdAt:createdAt.toISOString(),uploader,suggested:kind==='suggested'}];
  });
  if (!related.length) return [];
  const stats = await getStatsMany(related.map(item=>item.infoHash));
  return related.map(item=>({...item,seeders:stats.get(item.infoHash)?.seeders ?? 0,leechers:stats.get(item.infoHash)?.leechers ?? 0}));
}
