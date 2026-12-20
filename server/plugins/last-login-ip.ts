import { isNotNull } from 'drizzle-orm';

// STORE_LAST_LOGIN_IP=false: sign-in addresses stored before the setting was
// turned off are erased, once at each start. Without this an account that
// never signs in again would keep its address for good. Ciphertext left by
// panic mode goes too. users.banned_ip is left alone: it is the record that
// lets an unban lift an address ban made earlier.
export default defineNitroPlugin(() => {
  if (process.env.NODE_ENV === 'test') return;

  setTimeout(async () => {
    try {
      const { shouldStoreLastLoginIp } = await import('../utils/crypto');
      if (shouldStoreLastLoginIp()) return;

      const { db, schema } = await import('../db');
      const erased = await db
        .update(schema.users)
        .set({ lastIp: null })
        .where(isNotNull(schema.users.lastIp))
        .returning({ id: schema.users.id });
      if (erased.length > 0) {
        console.log(`[Privacy] Erased the last sign-in address of ${erased.length} account(s)`);
      }
    } catch (err) {
      console.error('[Privacy] Stored sign-in addresses could not be erased:', err);
    }
  }, 5000);
});
