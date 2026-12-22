// Run via tsx in the local operator environment, once per deposit operation.
// No identifiers or database errors are returned through the SSH channel.
import { closeDatabase, db } from '../server/db';
import { archiveClearance } from '../server/federation/archive';

process.exitCode = 1;
try {
  const [, , id, generation] = process.argv;
  if (process.env.DATABASE_URL && id && generation && await archiveClearance(db, id, generation)) {
    process.exitCode = 0;
  }
} catch {
  process.exitCode = 1;
} finally {
  await closeDatabase();
}
