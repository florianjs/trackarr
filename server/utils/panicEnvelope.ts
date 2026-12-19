import {
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'crypto';
import { decrypt, deriveKey, encrypt, generateSalt } from './panic';

/**
 * Remote panic trigger: start panic mode without the panic password.
 *
 * The usual run derives the data key from the panic password, typed at that
 * moment. A remote trigger (a secret link, a script) has no password to type,
 * and keeping the password or the key on the server would hand them to whoever
 * takes the server. So the trigger is armed beforehand with a key pair:
 *
 * - arming (panic password typed once): an X25519 key pair is made. The public
 *   key is stored in clear, the private key encrypted under a key derived from
 *   the panic password.
 * - trigger: a random data key encrypts everything, then is sealed with the
 *   public key and forgotten. Nothing on the server opens it.
 * - restore: the panic password opens the private key, which opens the data key.
 */

const KEY_LENGTH = 32;
const SEAL_INFO = Buffer.from('trackarr-panic-seal-v1');

export interface PanicEnvelope {
  /** X25519 public key (SPKI DER, base64): seals the data key on trigger */
  publicKey: string;
  /** Private key (PKCS8 DER), encrypted under the panic password (iv:ct:tag) */
  sealedPrivateKey: string;
  /** scrypt salt of the key that encrypts the private key (base64) */
  salt: string;
}

/** Make the key pair of a remote trigger, bound to the panic password */
export async function createEnvelope(panicPassword: string): Promise<PanicEnvelope> {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  const salt = generateSalt();
  const passwordKey = await deriveKey(panicPassword, Buffer.from(salt, 'base64'));
  const privateDer = privateKey.export({ type: 'pkcs8', format: 'der' });

  return {
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    sealedPrivateKey: encrypt(privateDer.toString('base64'), passwordKey),
    salt,
  };
}

/** Random data key of a remote run (never stored in clear) */
export function generateDataKey(): Buffer {
  return randomBytes(KEY_LENGTH);
}

/** Key that wraps the data key: ECDH secret, bound to both public keys */
function wrappingKey(secret: Buffer, ephemeralPublic: Buffer, recipientPublic: Buffer): Buffer {
  return Buffer.from(
    hkdfSync('sha256', secret, Buffer.concat([ephemeralPublic, recipientPublic]), SEAL_INFO, KEY_LENGTH)
  );
}

/**
 * Seal the data key for the holder of the private key. Only the public key is
 * needed: an ephemeral key pair is used once and dropped.
 * Returns `ephemeralPublicKey.iv:ct:tag` (base64 parts).
 */
export function sealDataKey(dataKey: Buffer, publicKey: string): string {
  const recipientDer = Buffer.from(publicKey, 'base64');
  const recipient = createPublicKey({ key: recipientDer, format: 'der', type: 'spki' });
  const ephemeral = generateKeyPairSync('x25519');
  const ephemeralDer = ephemeral.publicKey.export({ type: 'spki', format: 'der' });

  const secret = diffieHellman({ privateKey: ephemeral.privateKey, publicKey: recipient });
  const key = wrappingKey(secret, ephemeralDer, recipientDer);
  return `${ephemeralDer.toString('base64')}.${encrypt(dataKey.toString('base64'), key)}`;
}

/**
 * Open a sealed data key. `passwordKey` is derived from the panic password and
 * the envelope salt. Throws when the password key or the sealed key is wrong.
 */
export function openSealedDataKey(
  sealedKey: string,
  sealedPrivateKey: string,
  passwordKey: Buffer
): Buffer {
  const separator = sealedKey.indexOf('.');
  if (separator < 1) throw new Error('Invalid sealed key format');
  const ephemeralDer = Buffer.from(sealedKey.slice(0, separator), 'base64');

  const privateKey = createPrivateKey({
    key: Buffer.from(decrypt(sealedPrivateKey, passwordKey), 'base64'),
    format: 'der',
    type: 'pkcs8',
  });
  const recipientDer = createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  const secret = diffieHellman({
    privateKey,
    publicKey: createPublicKey({ key: ephemeralDer, format: 'der', type: 'spki' }),
  });

  const key = wrappingKey(secret, ephemeralDer, recipientDer);
  const dataKey = Buffer.from(decrypt(sealedKey.slice(separator + 1), key), 'base64');
  if (dataKey.length !== KEY_LENGTH) throw new Error('Invalid sealed key length');
  return dataKey;
}

// ============================================================================
// Trigger token
// ============================================================================

/** Shortest and longest token accepted by the trigger endpoint */
export const REMOTE_TOKEN_MIN_LENGTH = 32;
export const REMOTE_TOKEN_MAX_LENGTH = 128;

/** Secret of the trigger link: 256 random bits, URL safe. Shown once. */
export function generateRemoteToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Only the hash is stored: the database, or a backup of it, does not let
 * anyone fire the trigger. A fast hash is enough for a 256-bit random secret.
 */
export function hashRemoteToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Constant-time check of a presented token against the stored hash */
export function remoteTokenMatches(token: string, storedHash: string): boolean {
  const presented = Buffer.from(hashRemoteToken(token), 'hex');
  const stored = Buffer.from(storedHash, 'hex');
  return presented.length === stored.length && timingSafeEqual(presented, stored);
}
