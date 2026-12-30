import { and, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { countVersions, matchRelease, releaseIdentity, type Release, type Version } from '../../shared/utils/mediaVersions';
import { canDownloadTorrent, type ContentActor } from '../../shared/utils/contentRights';
import { db, schema } from '../db';
import { getStatsMany } from '../redis/cache';

const { torrents: t, categories: c, users } = schema;
const fields = {
  id:t.id, versionGroup:t.versionGroup, mergeGroup:t.mergeGroup, infoHash: t.infoHash, name:t.name, imdbId:t.imdbId, tmdbId:t.tmdbId, tvdbId:t.tvdbId,
  category:{name:c.name, newznabId:c.newznabId},
};
const visible = and(eq(t.isApproved,true), eq(t.isActive,true));
// Arrays keep one SQL text whatever the number of releases: it is built once,
// and PostgreSQL reuses one plan instead of preparing one per page shape.
const byMedia = or(
  sql`${t.imdbId} = any(${sql.placeholder('imdb')}::text[])`,
  sql`${t.tmdbId} = any(${sql.placeholder('tmdb')}::int[])`,
  sql`${t.tvdbId} = any(${sql.placeholder('tvdb')}::int[])`,
  sql`${t.versionGroup} = any(${sql.placeholder('groups')}::text[])`,
  sql`${t.id} = any(${sql.placeholder('originals')}::text[])`,
  sql`${t.mergeGroup} = any(${sql.placeholder('merged')}::text[])`,
);
export function mediaKeys(rows: Release[]) {
  const values = <T>(list: (T | null | undefined)[]) => [...new Set(list.filter((v): v is T => v != null))];
  return {
    imdb: values(rows.map(row => row.imdbId)),
    tmdb: values(rows.map(row => row.tmdbId)),
    tvdb: values(rows.map(row => row.tvdbId)),
    groups: values(rows.map(row => row.versionGroup ?? row.id)),
    originals: values(rows.map(row => row.versionGroup)),
    merged: values(rows.map(row => row.mergeGroup)),
  };
}
const hasKeys = (keys: ReturnType<typeof mediaKeys>) => Object.values(keys).some(list => list.length);

const countCandidates = db.select(fields).from(t).leftJoin(c,eq(c.id,t.categoryId))
  .where(and(visible,byMedia)).prepare('version_counts');
const candidatesOf = (match: SQL | undefined) => db
  .select({...fields,size:t.size,createdAt:t.createdAt,uploader:users.username,
    uploaderId:t.uploaderId,downloadRoleIds:t.downloadRoleIds})
  .from(t).leftJoin(c,eq(c.id,t.categoryId)).leftJoin(users,eq(users.id,t.uploaderId))
  .where(and(visible,match)).orderBy(desc(t.createdAt),t.id);
const versionsByMedia = candidatesOf(byMedia).prepare('versions_by_media');
// Apart, so that the title search never weighs on the plan of the indexed one
const versionsByTitle = candidatesOf(or(byMedia, ilike(t.name, sql.placeholder('title')))).prepare('versions_by_title');

// One indexed lookup for all identified releases on a catalogue page.
export async function versionCounts(rows: Release[]) {
  const keys = mediaKeys(rows);
  if (!hasKeys(keys)) return new Map<string, number>();
  return countVersions(rows, await countCandidates.execute(keys));
}

export async function otherVersions(row: Release, actor: ContentActor): Promise<Version[]> {
  const {title,year,movie} = releaseIdentity(row);
  const pattern = movie && title && year ? '%'+title.split(' ').join('%')+'%'+year+'%' : undefined;
  const keys = mediaKeys([row]);
  if (!pattern && !hasKeys(keys)) return [];
  const candidates = pattern
    ? await versionsByTitle.execute({ ...keys, title: pattern })
    : await versionsByMedia.execute(keys);
  const related = candidates.flatMap(candidate => {
    const kind = matchRelease(row,candidate);
    if (!kind) return [];
    const {infoHash,name,size,createdAt,uploader,uploaderId,downloadRoleIds} = candidate;
    return [{infoHash,name,size,createdAt:createdAt.toISOString(),uploader,suggested:kind==='suggested',
      canDownload:canDownloadTorrent(actor,{uploaderId,downloadRoleIds})}];
  });
  if (!related.length) return [];
  const stats = await getStatsMany(related.map(item=>item.infoHash));
  return related.map(item=>({...item,seeders:stats.get(item.infoHash)?.seeders ?? 0,leechers:stats.get(item.infoHash)?.leechers ?? 0}));
}
