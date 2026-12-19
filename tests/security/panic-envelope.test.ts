import { describe, it, expect } from 'vitest';
import { deriveKey, encrypt, decrypt } from '../../server/utils/panic';
import {
  createEnvelope,
  generateDataKey,
  generateRemoteToken,
  hashRemoteToken,
  openSealedDataKey,
  remoteTokenMatches,
  sealDataKey,
  REMOTE_TOKEN_MAX_LENGTH,
  REMOTE_TOKEN_MIN_LENGTH,
} from '../../server/utils/panicEnvelope';

const PASSWORD = 'correct horse battery';

const passwordKey = (password: string, salt: string) =>
  deriveKey(password, Buffer.from(salt, 'base64'));

describe('Remote panic envelope', () => {
  it('restores the data key with the panic password', async () => {
    const envelope = await createEnvelope(PASSWORD);
    const dataKey = generateDataKey();
    const sealed = sealDataKey(dataKey, envelope.publicKey);

    const opened = openSealedDataKey(
      sealed,
      envelope.sealedPrivateKey,
      await passwordKey(PASSWORD, envelope.salt)
    );
    expect(opened.equals(dataKey)).toBe(true);
  });

  it('decrypts what the remote run encrypted', async () => {
    const envelope = await createEnvelope(PASSWORD);
    const dataKey = generateDataKey();
    const ciphertext = encrypt('d8:announce42:http://tracker', dataKey);
    const sealed = sealDataKey(dataKey, envelope.publicKey);

    const opened = openSealedDataKey(
      sealed,
      envelope.sealedPrivateKey,
      await passwordKey(PASSWORD, envelope.salt)
    );
    expect(decrypt(ciphertext, opened)).toBe('d8:announce42:http://tracker');
  });

  it('refuses a wrong panic password', async () => {
    const envelope = await createEnvelope(PASSWORD);
    const sealed = sealDataKey(generateDataKey(), envelope.publicKey);
    const wrong = await passwordKey('wrong password', envelope.salt);
    expect(() => openSealedDataKey(sealed, envelope.sealedPrivateKey, wrong)).toThrow();
  });

  it('keeps nothing on the server that opens the data key', async () => {
    const envelope = await createEnvelope(PASSWORD);
    const dataKey = generateDataKey();
    const sealed = sealDataKey(dataKey, envelope.publicKey);

    // What a seized server holds: public key, encrypted private key, salt,
    // sealed key. None of them contains the data key or the private key.
    const stored = [envelope.publicKey, envelope.sealedPrivateKey, envelope.salt, sealed].join('|');
    expect(stored).not.toContain(dataKey.toString('base64'));
    expect(stored).not.toContain(dataKey.toString('hex'));
  });

  it('seals differently every time (ephemeral key)', async () => {
    const envelope = await createEnvelope(PASSWORD);
    const dataKey = generateDataKey();
    const a = sealDataKey(dataKey, envelope.publicKey);
    const b = sealDataKey(dataKey, envelope.publicKey);
    expect(a).not.toBe(b);
    expect(a.split('.')[0]).not.toBe(b.split('.')[0]);
  });

  it('refuses a key sealed for another envelope', async () => {
    const mine = await createEnvelope(PASSWORD);
    const other = await createEnvelope(PASSWORD);
    const sealed = sealDataKey(generateDataKey(), other.publicKey);
    const key = await passwordKey(PASSWORD, mine.salt);
    expect(() => openSealedDataKey(sealed, mine.sealedPrivateKey, key)).toThrow();
  });

  it('refuses a tampered sealed key', async () => {
    const envelope = await createEnvelope(PASSWORD);
    const sealed = sealDataKey(generateDataKey(), envelope.publicKey);
    const key = await passwordKey(PASSWORD, envelope.salt);

    const [ephemeral, rest] = sealed.split('.') as [string, string];
    const [iv, data, tag] = rest.split(':') as [string, string, string];
    const flipped = Buffer.from(data, 'base64');
    flipped[0] = flipped[0]! ^ 0xff;
    const tampered = `${ephemeral}.${iv}:${flipped.toString('base64')}:${tag}`;

    expect(() => openSealedDataKey(tampered, envelope.sealedPrivateKey, key)).toThrow();
    expect(() => openSealedDataKey('no-separator', envelope.sealedPrivateKey, key)).toThrow();
  });

  it('makes a new key pair on every arming', async () => {
    const a = await createEnvelope(PASSWORD);
    const b = await createEnvelope(PASSWORD);
    expect(a.publicKey).not.toBe(b.publicKey);
    expect(a.salt).not.toBe(b.salt);
  });
});

describe('Remote panic token', () => {
  it('is long, random and URL safe', () => {
    const token = generateRemoteToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(token.length).toBeGreaterThanOrEqual(REMOTE_TOKEN_MIN_LENGTH);
    expect(token.length).toBeLessThanOrEqual(REMOTE_TOKEN_MAX_LENGTH);
    expect(generateRemoteToken()).not.toBe(token);
  });

  it('matches only its own hash', () => {
    const token = generateRemoteToken();
    const hash = hashRemoteToken(token);
    expect(hash).not.toContain(token);
    expect(remoteTokenMatches(token, hash)).toBe(true);
    expect(remoteTokenMatches(generateRemoteToken(), hash)).toBe(false);
    expect(remoteTokenMatches(token.slice(0, -1), hash)).toBe(false);
  });

  it('never matches a missing or malformed hash', () => {
    const token = generateRemoteToken();
    expect(remoteTokenMatches(token, '')).toBe(false);
    expect(remoteTokenMatches(token, 'not-hex')).toBe(false);
  });
});
