const ASCII_FALLBACK = /[^a-zA-Z0-9._-]/g;
const RFC_5987_RESERVED = /['()*]/g;

/**
 * Build a Content-Disposition header for a torrent download.
 *
 * The ASCII filename stays as before for older clients, while filename*
 * carries the original name so Arabic and other non-Latin torrent names are
 * not reduced to underscores when downloaded (issue #213).
 */
export function torrentContentDisposition(name: string): string {
  const filename = `${name}.torrent`;
  const fallback = filename.replace(ASCII_FALLBACK, '_');
  const encoded = encodeURIComponent(filename).replace(
    RFC_5987_RESERVED,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );

  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}