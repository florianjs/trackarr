import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { readSecret } from './secrets';
import { getSetting, SETTINGS_KEYS } from './settings';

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

function decrypt(value: string) {
  const [version, iv, tag, encrypted, extra] = value.split('.');
  if (version !== VERSION || !iv || !tag || !encrypted || extra) return '';
  try {
    const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export type TmdbKeySource = 'admin' | 'runtime' | 'none';

/** The admin key wins when configured. Runtime secrets retain installer compatibility. */
export async function tmdbCredential(): Promise<{ value: string; source: TmdbKeySource }> {
  // A runtime key is still usable during early boot and isolated tooling that
  // deliberately has no database. Once settings are available, an admin key
  // takes precedence.
  let stored: string | null = null;
  try {
    stored = await getSetting(SETTINGS_KEYS.TMDB_ADMIN_CREDENTIAL);
  } catch {
    stored = null;
  }
  const admin = stored ? decrypt(stored) : '';
  if (admin) return { value: admin, source: 'admin' };
  const runtime = readSecret('TMDB_API_KEY', '');
  return runtime ? { value: runtime, source: 'runtime' } : { value: '', source: 'none' };
}

export function encodeAdminTmdbCredential(value: string | null): string {
  return value === null ? '' : encrypt(value);
}
