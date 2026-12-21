import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { db } from '../db';
import { federationLinks as links } from '../db/schema';
import { locked } from './catalog';
import { canExchange } from './canary';
import { federationDisabled } from './protocol';

export const archiveBinding = z.object({
  id: z.string().regex(/^[a-f0-9]{64}$/),
  generation: z.uuid(),
}).strict();

// Liveness check only. The operator separately provisions an SSH deposit
// capability for this exact link incarnation. Pairing never creates one.
export async function archiveClearance(database: typeof db, id: string, generation: string) {
  if (federationDisabled() || !archiveBinding.safeParse({ id, generation }).success) return false;
  return locked(database, async tx => {
    const [link] = await tx.select().from(links).where(eq(links.id, id));
    return !!link && link.generation === generation && await canExchange(tx, link);
  });
}
