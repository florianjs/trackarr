import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { readSecret } from './secrets';
import { getSettingFresh, type SettingsExecutor, SETTINGS_KEYS } from './settings';

const VERSION = 'v1';

function key() {
  return createHash('sha256').update('trackarr:artwork-provider-key:v1\0').update(readSecret('NUXT_APP_SECRET')).digest();
}

function encrypt(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [VERSION, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.');
}

function decrypt(value: string): string | null {
  const [version, iv, tag, encrypted, extra] = value.split('.');
  if (version !== VERSION || !iv || !tag || !encrypted || extra) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export type TmdbKeySource = 'admin' | 'runtime' | 'none';
export type TmdbAdminOverride = 'none' | 'readable' | 'unreadable' | 'unavailable';

/** The admin key wins when configured. Runtime secrets retain installer compatibility. */
export async function tmdbCredential(executor?: SettingsExecutor): Promise<{
  value: string;
  source: TmdbKeySource;
  adminOverride: TmdbAdminOverride;
}> {
  // A runtime key is still usable during early boot and isolated tooling that
  // deliberately has no database. Once settings are available, an admin key
  // takes precedence.
  let stored: string | null = null;
  let unavailable = false;
  try {
    stored = await getSettingFresh(SETTINGS_KEYS.TMDB_ADMIN_CREDENTIAL, executor);
  } catch {
    unavailable = true;
  }
  const admin = stored ? decrypt(stored) : null;
  if (admin) return { value: admin, source: 'admin', adminOverride: 'readable' };
  const runtime = readSecret('TMDB_API_KEY', '');
  return runtime
    ? { value: runtime, source: 'runtime', adminOverride: unavailable ? 'unavailable' : stored ? 'unreadable' : 'none' }
    : { value: '', source: 'none', adminOverride: unavailable ? 'unavailable' : stored ? 'unreadable' : 'none' };
}

export function encodeAdminTmdbCredential(value: string | null): string {
  return value === null ? '' : encrypt(value);
}
