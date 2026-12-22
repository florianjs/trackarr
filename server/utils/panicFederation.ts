import { eq, isNotNull } from 'drizzle-orm';
import { federationInvitations, federationWatches, settings, sourceWatch, successionIdentity } from '../db/schema';
import { quarantine } from '../federation/canary';
import { decrypt, encrypt } from './panic';
import type { PanicTx } from './panicRun';
import { watchKey } from './sourceWatch';

const SEAL = 'panic:';

// The caller holds the exclusive panic lock. A restore from an older build
// may still have a live measurement epoch and unexpired calls for seeders.
export async function protectFederation(tx: PanicTx, key: Buffer, phase: 'encrypt' | 'restore') {
  await tx.delete(federationInvitations).where(isNotNull(federationInvitations.sealed));
  await quarantine(tx);
  await tx.delete(settings).where(eq(settings.key, watchKey));
  await tx.delete(sourceWatch);

  // This key opens the deposits held for partners. The application secret alone
  // must not be enough to read them. The prefix tells a key created while the
  // site was locked, or by an older release, from one wrapped here.
  const [site] = await tx.select().from(successionIdentity);
  if (site && site.sealed.startsWith(SEAL) === (phase === 'restore')) {
    const sealed = phase === 'encrypt' ? SEAL + encrypt(site.sealed, key) : decrypt(site.sealed.slice(SEAL.length), key);
    await tx.update(successionIdentity).set({ sealed }).where(eq(successionIdentity.id, site.id));
  }

  // Only free-form custody labels need the panic key. Keep signed receipts
  // and inventory revisions intact. Older releases stored plain labels,
  // whose allowed alphabet excludes the ciphertext separator.
  const transform = (label: string) => {
    if (phase === 'encrypt') return encrypt(label, key);
    return label.includes(':') ? decrypt(label, key) : label;
  };
  const rows = await tx.select({
    id: federationWatches.id, operator: federationWatches.operator, zone: federationWatches.zone,
  }).from(federationWatches);
  for (const row of rows) {
    await tx.update(federationWatches).set({
      operator: transform(row.operator), zone: transform(row.zone),
    }).where(eq(federationWatches.id, row.id));
  }
}
