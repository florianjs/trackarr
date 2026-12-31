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

// Reserved on Windows, path separators, control and bidi override characters
const UNSAFE_IN_ARCHIVE = /[<>:"/\\|?*\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/**
 * Name of a torrent inside a ZIP. The start of the info hash keeps two
 * releases with the same name apart; names stay under 255 bytes on disk.
 */
export function torrentArchiveName(name: string, infoHash: string): string {
  let base = '';
  let bytes = 0;
  for (const char of name.replace(UNSAFE_IN_ARCHIVE, '_').trim().replace(/^\.+/, '')) {
    bytes += new TextEncoder().encode(char).length;
    if (bytes > 200) break;
    base += char;
  }
  return `${base.trim() || 'torrent'} [${infoHash.slice(0, 12)}].torrent`;
}
