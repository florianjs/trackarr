import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scrypt,
} from 'crypto';
import { promisify } from 'util';

const scryptAsync = promisify(scrypt);
const ALGORITHM = 'aes-256-gcm';
const KEY_LENGTH = 32;
const IV_LENGTH = 12;
const LEGACY_IV_LENGTH = 16;

/** Advisory lock serializing panic encrypt and restore runs */
export const PANIC_LOCK_ID = 7_202_612;

/**
 * Derive encryption key from password using scrypt
 */
export async function deriveKey(
  password: string,
  salt: Buffer
): Promise<Buffer> {
  return (await scryptAsync(password, salt, KEY_LENGTH)) as Buffer;
}

/**
 * Encrypt text using AES-256-GCM with a fresh random IV per call
 * Returns base64 encoded: iv:encrypted:authTag
 */
export function encrypt(text: string, key: Buffer): string {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  let encrypted = cipher.update(text, 'utf8', 'base64');
  encrypted += cipher.final('base64');
  const authTag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${encrypted}:${authTag.toString('base64')}`;
}

/**
 * Decrypt AES-256-GCM encrypted data
 * Input format: iv:encrypted:authTag (base64)
 * Legacy format (shared IV): encrypted:authTag, requires legacyIv
 */
export function decrypt(
  encryptedData: string,
  key: Buffer,
  legacyIv?: Buffer
): string {
  const parts = encryptedData.split(':');
  let iv: Buffer;
  let encrypted: string;
  let authTag: string;

  if (parts.length === 3) {
    iv = Buffer.from(parts[0]!, 'base64');
    encrypted = parts[1]!;
    authTag = parts[2]!;
  } else if (parts.length === 2 && legacyIv) {
    iv = legacyIv;
    encrypted = parts[0]!;
    authTag = parts[1]!;
  } else {
    throw new Error('Invalid encrypted data format');
  }

  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(Buffer.from(authTag, 'base64'));
  let decrypted = decipher.update(encrypted, 'base64', 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
}

/**
 * Generate cryptographically secure salt (32 bytes, base64)
 */
export function generateSalt(): string {
  return randomBytes(32).toString('base64');
}

/**
 * Generate a legacy-sized IV (16 bytes). Only used by tests for the legacy format.
 */
export function generateLegacyIv(): Buffer {
  return randomBytes(LEGACY_IV_LENGTH);
}

/**
 * Encrypt a nullable field - returns null if input is null/undefined
 */
export function encryptField(
  value: string | null | undefined,
  key: Buffer
): string | null {
  if (value == null) return null;
  return encrypt(value, key);
}

/**
 * Decrypt a nullable field - returns null if input is null/undefined
 */
export function decryptField(
  value: string | null | undefined,
  key: Buffer,
  legacyIv?: Buffer
): string | null {
  if (value == null) return null;
  return decrypt(value, key, legacyIv);
}

/**
 * Decrypt a nullable field, or return it unchanged when it is not our
 * ciphertext. For data written while encrypted (the site keeps running) or
 * left in clear by an older version: restoring must not fail on it. The
 * password is verified before, so a failing value is plaintext, not a wrong key.
 */
export function decryptOrKeep(
  value: string | null | undefined,
  key: Buffer,
  legacyIv?: Buffer
): string | null {
  if (value == null) return null;
  try {
    return decrypt(value, key, legacyIv);
  } catch {
    return value;
  }
}

/** Encrypt every entry of a text[] column (each with its own IV) */
export function encryptList(values: string[] | null | undefined, key: Buffer): string[] {
  return (values ?? []).map((value) => encrypt(value, key));
}

/** Reverse of encryptList; entries added while encrypted are kept as is */
export function decryptListOrKeep(
  values: string[] | null | undefined,
  key: Buffer,
  legacyIv?: Buffer
): string[] {
  return (values ?? []).map((value) => decryptOrKeep(value, key, legacyIv) ?? value);
}

/**
 * Encrypt the value of a jsonb column. The ciphertext is stored as a JSON
 * string, so a string in such a column means "encrypted".
 */
export function encryptJson(value: unknown, key: Buffer): string | null {
  if (value == null) return null;
  // Already a string: encrypted by an earlier run, never encrypt twice
  if (typeof value === 'string') return value;
  return encrypt(JSON.stringify(value), key);
}

/**
 * Reverse of encryptJson. A value that is not our ciphertext (an object
 * written while encrypted) is kept as is.
 */
export function decryptJsonOrKeep(value: unknown, key: Buffer, legacyIv?: Buffer): unknown {
  if (value == null) return null;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(decrypt(value, key, legacyIv)) as unknown;
  } catch {
    return value;
  }
}
