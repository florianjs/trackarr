import { sql } from 'drizzle-orm';
import { db } from '../db';
import { sitePages } from '../db/schema';

// Only recording uses this short-lived switch. Reads always check publication,
// role and privacy afresh. Never store which page a member visited.
let validUntil = 0;
let enabled = false;
export async function customPresenceEnabled() {
  if (Date.now() >= validUntil) {
    const rows = await db.select({ id: sitePages.id }).from(sitePages)
      .where(sql`${sitePages.published}->'blocks' @> '[{"type":"online"}]'::jsonb`).limit(1);
    enabled = rows.length > 0;
    validUntil = Date.now() + 15000;
  }
  return enabled;
}
