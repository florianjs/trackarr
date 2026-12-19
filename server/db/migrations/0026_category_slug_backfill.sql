-- Categories whose name has no Latin letter ("مسلسلات", "映画") were given an
-- empty slug: the first one was stored with it, every next one was refused.
-- New ones get a slug built from their id (shared/utils/categorySlug.ts);
-- this gives one to those already stored. Each statement only matches broken
-- slugs, so running the file again changes nothing.

-- Subcategory with an empty part of its own: "<parent>-"
UPDATE categories AS c
SET slug = p.slug || '-category-' || left(replace(c.id, '-', ''), 8)
FROM categories AS p
WHERE c.parent_id = p.id
  AND c.slug = p.slug || '-';

-- Top-level category with an empty slug
UPDATE categories
SET slug = 'category-' || left(replace(id, '-', ''), 8)
WHERE slug = '';

-- Subcategories of that one: they were stored as "-<part>"
UPDATE categories AS c
SET slug = p.slug || c.slug
FROM categories AS p
WHERE c.parent_id = p.id
  AND c.slug LIKE '-%';
