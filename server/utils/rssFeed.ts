import { cdata } from './validation';

export interface RSSItem {
  title: string;
  link: string;
  description: string;
  category?: string;
  pubDate: string;
  guid: string;
}

interface RSSFeed {
  title: string;
  link: string;
  feedUrl: string;
  description: string;
  items: RSSItem[];
}

export function buildRSSFeed(feed: RSSFeed): string {
  const escapeXml = (str: string) =>
    str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const items = feed.items
    .map(
      (item) => `
    <item>
      <title>${escapeXml(item.title)}</title>
      <link>${escapeXml(item.link)}</link>
      <description>${cdata(item.description)}</description>
      ${item.category ? `<category>${escapeXml(item.category)}</category>` : ''}
      <pubDate>${item.pubDate}</pubDate>
      <guid isPermaLink="false">${escapeXml(item.guid)}</guid>
    </item>`
    )
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(feed.title)}</title>
    <link>${escapeXml(feed.link)}</link>
    <description>${escapeXml(feed.description)}</description>
    <language>en-us</language>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
    <atom:link href="${escapeXml(feed.feedUrl)}" rel="self" type="application/rss+xml"/>${items}
  </channel>
</rss>`;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}

export function buildItemDescription(torrent: any): string {
  const parts = [
    `Size: ${formatBytes(torrent.size)}`,
    `Seeders: ${torrent.stats.seeders}`,
    `Leechers: ${torrent.stats.leechers}`,
    `Completed: ${torrent.stats.completed}`,
  ];

  if (torrent.uploader?.username) {
    parts.push(`Uploader: ${torrent.uploader.username}`);
  }

  if (torrent.description) {
    parts.push('', torrent.description.slice(0, 500));
  }

  return parts.join('\n');
}
