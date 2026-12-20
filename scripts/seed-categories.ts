import { db, schema } from '../server/db';
import { missingCategories } from '../server/db/defaultCategories';

async function seed() {
  // Never bring back deleted categories on restart, even if the last one was removed.
  if (await db.query.users.findFirst({ columns: { id: true } }) || await db.query.categories.findFirst()) return;
  await db.insert(schema.categories).values(missingCategories([])).onConflictDoNothing();
}

seed().then(() => process.exit(0)).catch(error => {
  console.error(error);
  process.exit(1);
});
