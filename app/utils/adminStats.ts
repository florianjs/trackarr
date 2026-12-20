export interface HistoryPoint {
  createdAt: string;
  usersCount: number;
  torrentsCount: number;
  peersCount: number;
  seedersCount: number;
  redisMemoryUsage: number;
  dbSize: number;
}

export const dashboardMetrics = [
  { key: 'usersCount', label: 'admin.charts.users', icon: 'ph:users-duotone', color: 'purple' },
  { key: 'torrentsCount', label: 'admin.charts.torrents', icon: 'ph:stack-duotone', color: 'teal' },
  { key: 'peersCount', label: 'admin.charts.peers', icon: 'ph:graph-duotone', color: 'blue' },
  { key: 'seedersCount', label: 'common.seeders', icon: 'ph:plant-duotone', color: 'gold' },
] as const;
