import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePageFetch, usePageLoader } from '../../app/composables/usePageLoader';

const request = vi.fn();
const context = { signal: new AbortController().signal };

function render(sources?: Record<string, () => Promise<unknown>>) {
  vi.stubGlobal('useRequestEvent', () => sources ? { context: { pageData: sources } } : undefined);
  vi.stubGlobal('useRequestFetch', () => request);
  vi.stubGlobal('createError', (error: unknown) => error);
}

describe('page data during SSR', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('keeps concurrent member reads on their own request and matches JSON dates', async () => {
    const url = '/api/dashboard?home=1';
    const member = (id: string) => {
      render({ [url]: async () => ({ id, joined: new Date(0), absent: undefined }) });
      return usePageLoader(url);
    };
    const a = member('alice');
    const b = member('bob');
    expect(await Promise.all([b(null, context), a(null, context)])).toStrictEqual([
      { id: 'bob', joined: '1970-01-01T00:00:00.000Z' },
      { id: 'alice', joined: '1970-01-01T00:00:00.000Z' },
    ]);
    expect(request).not.toHaveBeenCalled();
  });

  it('keeps browser refreshes and non-listed requests on the API with their abort signal', async () => {
    render();
    await usePageLoader('/api/notices')(null, context);
    render({ '/api/dashboard?home=1': async () => ({}) });
    await usePageLoader('/api/dashboard')(null, context);
    expect(request.mock.calls).toEqual([['/api/notices', context], ['/api/dashboard', context]]);
  });

  it('does not expose server exceptions or retry a refused SSR read over HTTP', async () => {
    render({ '/api/notices': async () => { throw new Error('private detail'); } });
    await expect(usePageLoader('/api/notices')(null, context)).rejects.toEqual({
      statusCode: 500, message: 'Page data unavailable',
    });
    expect(request).not.toHaveBeenCalled();
  });

  it('reads a list directly only for the exact query the server prepared', async () => {
    render({ '/api/torrents?page=1&sortBy=uploaded': async () => ({ total: 3 }) });
    const read = usePageFetch() as (url: string, options: object) => Promise<unknown>;
    expect(await read('/api/torrents', { query: { page: 1, search: undefined, sortBy: 'uploaded' } })).toEqual({ total: 3 });
    expect(request).not.toHaveBeenCalled();
    const filtered = { query: { page: 1, search: 'x', sortBy: 'uploaded' } };
    await read('/api/torrents', filtered);
    expect(request.mock.calls).toEqual([['/api/torrents', filtered]]);
  });

  it('keeps the status of a refusal, without its message', async () => {
    const refused = (error: object) => {
      render({ '/api/pages/staff': async () => { throw Object.assign(new Error('private detail'), error); } });
      return usePageLoader('/api/pages/staff')(null, context);
    };
    await expect(refused({ statusCode: 404 })).rejects.toEqual({ statusCode: 404, message: 'Page data unavailable' });
    await expect(refused({ statusCode: 503 })).rejects.toEqual({ statusCode: 500, message: 'Page data unavailable' });
    expect(request).not.toHaveBeenCalled();
  });
});
