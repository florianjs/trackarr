import { sql } from 'drizzle-orm';
import { db } from '../db';

export async function categoryBranch(id: string) {
  const rows = await db.execute<{ id: string }>(sql`
    WITH RECURSIVE branch(id) AS (
      SELECT ${id}::text
      UNION
      SELECT c.id FROM categories c JOIN branch b ON c.parent_id = b.id
    ) SELECT id FROM branch ORDER BY id
  `);
  return rows.map(row => row.id);
}
