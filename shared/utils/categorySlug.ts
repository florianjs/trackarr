/**
 * Slug of a category: lowercase ASCII letters, digits and hyphens, unique.
 * It names the category in its RSS feed URL and in the Torznab mapping.
 *
 * A name is not always Latin: "مسلسلات", "映画" or "Фильмы" have no ASCII
 * letters at all. Every such name used to get the same empty slug, so the
 * second one could not be created. Letters with no ASCII form are now stood
 * for by a short piece of the category id, which keeps the slug unique:
 *
 * - "Movies HD"  → `movies-hd`
 * - "Séries"     → `series` (accents are dropped, the letter stays)
 * - "مسلسلات"    → `category-1a2b3c4d`
 * - "أفلام HD"   → `hd-1a2b3c4d`
 */
export function categorySlug(name: string, id: string): string {
  // Accented Latin letters keep their base letter: é → e
  const latin = name.normalize('NFKD').replace(/\p{M}+/gu, '');
  const base = latin
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

  // Letters or digits the ASCII slug could not keep
  const lost = /[^\p{ASCII}]/u.test(latin.replace(/[^\p{L}\p{N}]+/gu, ''));
  if (base && !lost) return base;

  const suffix = id.replace(/[^a-z0-9]/gi, '').slice(0, 8).toLowerCase();
  return `${base || 'category'}-${suffix}`;
}
