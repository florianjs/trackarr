import { asc } from 'drizzle-orm';
import { db, schema } from '../../db';
import { requireAuthSession } from '../../utils/adminAuth';

/** Role names and colours for member-facing pickers (upload, torrent edit). */
export default defineEventHandler(async (event) => {
  await requireAuthSession(event);
  return db
    .select({ id: schema.roles.id, name: schema.roles.name, color: schema.roles.color })
    .from(schema.roles)
    .orderBy(asc(schema.roles.name));
});
