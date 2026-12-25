export function pageNumber(value: unknown): number {
  const page = typeof value === 'string' ? Number(value) : NaN;
  return Number.isSafeInteger(page) && page > 0 && page <= 1_000_000 ? page : 1;
}

// Keep both ends reachable without rendering thousands of buttons.
export function pageWindow(current: number, pages: number): (number | null)[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  if (current <= 4) return [1, 2, 3, 4, 5, null, pages];
  if (current >= pages - 3) return [1, null, pages - 4, pages - 3, pages - 2, pages - 1, pages];
  return [1, null, current - 1, current, current + 1, null, pages];
}

export function listPage(value: unknown, limit: number) {
  const page = pageNumber(value);
  return {
    limit,
    offset: (page - 1) * limit,
    pagination(total: number) {
      return { page, limit, total, pages: Math.ceil(total / limit) };
    },
  };
}

/** Comments on the page of a torrent */
export const COMMENTS_PER_PAGE = 15;
