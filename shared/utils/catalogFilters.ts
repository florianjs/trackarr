export const counters = ['seeders', 'leechers', 'completed'] as const;
export const sortFields = ['uploaded', 'name', 'size', 'uploader', ...counters] as const;
export const sortOptions = sortFields.flatMap(key => [key + ':desc', key + ':asc']);
export const ranges = [
  { label: 'common.seeders', min: 'minSeeders', max: 'maxSeeders' },
  { label: 'common.leechers', min: 'minLeechers', max: 'maxLeechers' },
  { label: 'common.completed', min: 'minCompleted', max: 'maxCompleted' },
  { label: 'torrents.list.days', min: 'minAge', max: 'maxAge' },
  { label: 'torrents.list.mib', min: 'minSize', max: 'maxSize' },
] as const;
export const advancedKeys = ['uploader', ...ranges.flatMap(r => [r.min, r.max])];
export const presetKeys = ['search', 'categoryId', 'pending', 'sort', ...advancedKeys];
export interface CatalogPreset {
  name: string;
  query: Record<string, string>;
}
