import { db, schema } from '../db';
import { redis } from '../redis/client';
import { claim } from '../redis/claim';
import { getPaidRegistration } from '../utils/settings';
import { parseCheckInterval } from '../../shared/utils/paidRegistration';
import {
  listOpenInvoices,
  purgeCutoffFor,
  purgeUnpaidAccounts,
  refreshInvoice,
} from '../utils/payments/invoices';

/**
 * Paid registration: polls the chains for open invoices and unlocks the
 * accounts once paid, then deletes locked accounts left unpaid too long.
 * With several app nodes, only the first to claim an interval runs it.
 */
export default defineNitroPlugin(() => {
  const INTERVAL = parseCheckInterval(process.env.PAYMENT_CHECK_INTERVAL);
  let running = false;

  const run = async () => {
    if (running) return;
    running = true;
    try {
      if (!(await claim(redis, 'job:payment-watcher', INTERVAL * 0.9))) return;

      // Panic mode: invoice addresses and references are ciphertext. Asking
      // the chain about them fails (and would send them to a public API), and
      // nothing may be purged on amounts that cannot be refreshed.
      const [panic] = await db.select().from(schema.panicState).limit(1);
      if (panic?.isEncrypted) return;

      const config = await getPaidRegistration();
      const invoices = await listOpenInvoices();
      // One cutoff for the cycle: an account the purge below may delete is
      // the one its invoice check knew about
      const purgeCutoff = purgeCutoffFor(config.pendingDays);

      // One at a time: public APIs (mempool.space, Solana RPC) rate-limit
      const failedUsers = new Set<string>();
      for (const invoice of invoices) {
        try {
          await refreshInvoice(invoice, config, purgeCutoff);
        } catch (err) {
          failedUsers.add(invoice.userId);
          console.error(
            `[Payments] Check failed for ${invoice.currency} invoice ${invoice.id}:`,
            (err as Error).message
          );
        }
      }

      const purged = await purgeUnpaidAccounts(config.pendingDays, [...failedUsers], purgeCutoff);
      if (purged > 0) console.log(`[Payments] Deleted ${purged} unpaid account(s)`);
    } catch (err) {
      console.error('[Payments] Watcher failed:', err);
    } finally {
      running = false;
    }
  };

  setTimeout(run, 15_000);
  setInterval(run, INTERVAL);
});
