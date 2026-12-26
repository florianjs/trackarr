import { sql, type SQL } from 'drizzle-orm';
import type { PanicTx } from './panicRun';

// Written by newer releases, whose panic mode encrypts them as well. In clear,
// the documents are JSON objects and a ballot is a digit. Encrypted, they are
// "iv:data:tag" text.
const NEWER_DATA: Record<string, SQL> = {
  site_plugins: sql`select 1 from site_plugins where jsonb_typeof(config) = 'string' limit 1`,
  site_pages: sql`select 1 from site_pages where jsonb_typeof(draft) = 'string' or jsonb_typeof(published) = 'string' limit 1`,
  poll_votes: sql`select 1 from poll_votes where choice like '%:%' limit 1`,
};

export class NewerPanicData extends Error {
  constructor(readonly table: string) {
    super(`Encrypted data left in ${table}: written by a newer version`);
  }
}

/**
 * Call last, before the recovery metadata is cleared. This version may run on a
 * database that a newer one encrypted. Finishing the restore would drop the
 * salt and the sealed key while these rows still need them, so roll back.
 */
export async function refuseNewerPanicData(tx: Pick<PanicTx, 'execute'>) {
  for (const [table, encrypted] of Object.entries(NEWER_DATA)) {
    const [found] = await tx.execute(sql`select to_regclass(${table}) is not null as present`);
    if (!found?.present) continue;
    if ((await tx.execute(encrypted)).length) throw new NewerPanicData(table);
  }
}
