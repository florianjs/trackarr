import { createHash } from 'node:crypto';

// Compare a whole page including message bodies. IDs alone would miss data
// rewritten in place by panic mode or a restore. Rows arrive newest first.
export function messageWindow<T extends { id: string }>(
  rows: T[], limit: number, userId: string, previous?: string
) {
  function version(page: T[]) {
    return createHash('sha256').update(JSON.stringify([userId, page])).digest('base64url');
  }
  const page = rows.slice(0, limit);
  const digest = version(page);
  const cursor = page[0] ? page[0].id + '.' + digest : undefined;
  if (cursor && previous === cursor) {
    return { cursor, delta: true, messages: [] };
  }
  if (previous) {
    const [id, hash] = previous.split('.');
    const index = rows.findIndex(row => row.id === id);
    if (index > 0 && index <= limit && version(rows.slice(index, index + limit)) === hash) {
      return { cursor, delta: true, messages: page.slice(0, index).reverse() };
    }
  }
  return { cursor, delta: false, messages: page.reverse() };
}
