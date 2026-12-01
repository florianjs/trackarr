import { describe, it, expect } from 'vitest';
import {
  decrypt,
  decryptJsonOrKeep,
  decryptListOrKeep,
  deriveKey,
  encrypt,
  encryptJson,
  encryptList,
  generateSalt,
} from '../../server/utils/panic';

const key = await deriveKey('panic password for tests', Buffer.from(generateSalt(), 'base64'));
const otherKey = await deriveKey('another password', Buffer.from(generateSalt(), 'base64'));

describe('text[] columns (payment transaction ids)', () => {
  it('encrypts every entry on its own and restores them in order', () => {
    const txids = ['a'.repeat(64), 'b'.repeat(64)];
    const sealed = encryptList(txids, key);
    expect(sealed).toHaveLength(2);
    expect(sealed[0]).not.toContain(txids[0]);
    expect(sealed[0]).not.toBe(sealed[1]);
    expect(decryptListOrKeep(sealed, key)).toEqual(txids);
  });

  it('keeps entries added while encrypted', () => {
    const sealed = encryptList(['old-txid'], key);
    expect(decryptListOrKeep([...sealed, 'new-txid-in-clear'], key)).toEqual(['old-txid', 'new-txid-in-clear']);
  });

  it('treats a missing list as empty', () => {
    expect(encryptList(null, key)).toEqual([]);
    expect(decryptListOrKeep(undefined, key)).toEqual([]);
  });
});

describe('jsonb columns (audit log metadata)', () => {
  const metadata = { reason: 'spam', before: { isAdmin: false }, count: 3 };

  it('stores the ciphertext as a string and restores the object', () => {
    const sealed = encryptJson(metadata, key);
    expect(typeof sealed).toBe('string');
    expect(sealed).not.toContain('spam');
    expect(JSON.parse(decrypt(sealed!, key))).toEqual(metadata);
    expect(decryptJsonOrKeep(sealed, key)).toEqual(metadata);
  });

  it('keeps null as null', () => {
    expect(encryptJson(null, key)).toBeNull();
    expect(encryptJson(undefined, key)).toBeNull();
    expect(decryptJsonOrKeep(null, key)).toBeNull();
  });

  it('never encrypts twice: a string is already ciphertext', () => {
    const sealed = encryptJson(metadata, key);
    expect(encryptJson(sealed, key)).toBe(sealed);
  });

  it('keeps an object written while encrypted', () => {
    expect(decryptJsonOrKeep(metadata, key)).toBe(metadata);
  });

  it('keeps what another key encrypted instead of failing the restore', () => {
    const sealed = encryptJson(metadata, otherKey);
    expect(decryptJsonOrKeep(sealed, key)).toBe(sealed);
    expect(decryptJsonOrKeep('plain text', key)).toBe('plain text');
    // Our ciphertext, but not JSON inside
    const notJson = encrypt('not json', key);
    expect(decryptJsonOrKeep(notJson, key)).toBe(notJson);
  });
});
