-- Replace the star-shaped beauty category glyph with a category-specific icon.
-- Keep the persisted category mirror in sync with src/db/taxonomy.ts.
UPDATE "categories"
SET "icon" = '💄'
WHERE "slug" = 'beauty'
  AND "icon" = '✨';
