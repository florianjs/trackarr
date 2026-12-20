import { describe, it, expect } from 'vitest';
import { torrentContentDisposition } from '../shared/utils/downloadFilename';

function decodedFilename(header: string): string | null {
  const match = /filename\*=UTF-8''([^;]+)/i.exec(header);
  return match ? decodeURIComponent(match[1]!) : null;
}

describe('torrentContentDisposition', () => {
  it('keeps Arabic and other non-ASCII names through filename*', () => {
    const header = torrentContentDisposition('فيلم رعب 2026');

    expect(decodedFilename(header)).toBe('فيلم رعب 2026.torrent');
    expect(header).toMatch(/^[\x20-\x7E]+$/);
  });

  it('keeps an ASCII-safe fallback and preserves ASCII names', () => {
    const header = torrentContentDisposition('Movie.Name_2026-1080p');

    expect(header).toContain('filename="Movie.Name_2026-1080p.torrent"');
    expect(decodedFilename(header)).toBe('Movie.Name_2026-1080p.torrent');
  });

  it('encodes RFC 5987 reserved characters', () => {
    const header = torrentContentDisposition("Film (2026) [عربي] #1's");
    const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header)?.[1] ?? '';

    expect(encoded).not.toMatch(/['()*]/);
    expect(decodedFilename(header)).toBe("Film (2026) [عربي] #1's.torrent");
  });

  it('strips quotes and line breaks from the fallback filename', () => {
    const header = torrentContentDisposition('evil"\r\nX-Injected: 1');

    expect(header).not.toContain('\r');
    expect(header).not.toContain('\n');
    expect(header).toContain('filename="evil___X-Injected__1.torrent"');
    expect(decodedFilename(header)).toBe('evil"\r\nX-Injected: 1.torrent');
  });
});