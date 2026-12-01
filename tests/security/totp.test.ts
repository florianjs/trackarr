import { describe, it, expect } from 'vitest';
import {
  RECOVERY_CODE_COUNT,
  base32Decode,
  base32Encode,
  checkSecondFactor,
  consumeRecoveryCode,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  normalizeRecoveryCode,
  otpauthUri,
  totpCode,
  totpStep,
  verifyTotp,
  type SecondFactorAccount,
} from '../../server/utils/totp';

// The secret of the RFC test vectors: ASCII "12345678901234567890"
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('base32', () => {
  it('encodes the RFC 4648 examples (without padding)', () => {
    expect(base32Encode(Buffer.from(''))).toBe('');
    expect(base32Encode(Buffer.from('f'))).toBe('MY');
    expect(base32Encode(Buffer.from('fo'))).toBe('MZXQ');
    expect(base32Encode(Buffer.from('foo'))).toBe('MZXW6');
    expect(base32Encode(Buffer.from('foob'))).toBe('MZXW6YQ');
    expect(base32Encode(Buffer.from('fooba'))).toBe('MZXW6YTB');
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(RFC_SECRET).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  });

  it('decodes what it encodes, whatever the case, spaces or padding', () => {
    expect(base32Decode('MZXW6YTBOI')?.toString()).toBe('foobar');
    expect(base32Decode('mzxw 6ytb oi==')?.toString()).toBe('foobar');
    expect(base32Decode('GEZD-GNBV-GY3T-QOJQ-GEZD-GNBV-GY3T-QOJQ')?.toString()).toBe('12345678901234567890');
    const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
    expect(base32Decode(base32Encode(bytes))?.equals(bytes)).toBe(true);
  });

  it('refuses what is not base32', () => {
    expect(base32Decode('')).toBeNull();
    expect(base32Decode('M')).toBeNull(); // five bits: not even one byte
    expect(base32Decode('MZXW1')).toBeNull(); // 1 is not in the alphabet
    expect(base32Decode('MZXW6!')).toBeNull();
  });
});

describe('TOTP codes', () => {
  // RFC 6238, appendix B (SHA-1 rows): 8 digits, 30 second steps
  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])('matches the RFC 6238 vector at %i s', (seconds, expected) => {
    const step = totpStep(seconds * 1000);
    expect(totpCode(RFC_SECRET, step, 8)).toBe(expected);
    // What an authenticator shows: the last six digits of the same value
    expect(totpCode(RFC_SECRET, step)).toBe(expected.slice(2));
  });

  // RFC 4226, appendix D: the counter is what TOTP calls the step
  it('matches the RFC 4226 vectors for counters 0 to 9', () => {
    const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
    expect(expected.map((_, counter) => totpCode(RFC_SECRET, counter))).toEqual(expected);
  });

  it('numbers the steps by 30 seconds', () => {
    expect(totpStep(0)).toBe(0);
    expect(totpStep(29_999)).toBe(0);
    expect(totpStep(30_000)).toBe(1);
    expect(totpStep(59_000)).toBe(1);
    expect(totpStep(1111111109_000)).toBe(37037036);
  });

  it('has no code for a secret that is not base32', () => {
    expect(totpCode('not base32!', 1)).toBeNull();
    expect(verifyTotp('not base32!', '123456', 59_000)).toBeNull();
  });

  it('generates 160-bit secrets, different each time', () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(secret)).toHaveLength(20);
    expect(generateTotpSecret()).not.toBe(secret);
  });
});

describe('TOTP verification', () => {
  const NOW = 1111111109_000; // step 37037036
  const STEP = totpStep(NOW);
  const code = (step: number) => totpCode(RFC_SECRET, step)!;

  it('accepts the current step and returns it', () => {
    expect(code(STEP)).toBe('081804');
    expect(verifyTotp(RFC_SECRET, '081804', NOW)).toBe(STEP);
    // As typed from an app that shows "081 804"
    expect(verifyTotp(RFC_SECRET, ' 081 804 ', NOW)).toBe(STEP);
  });

  it('accepts the previous and the next step, nothing further', () => {
    expect(verifyTotp(RFC_SECRET, code(STEP - 1), NOW)).toBe(STEP - 1);
    expect(verifyTotp(RFC_SECRET, code(STEP + 1), NOW)).toBe(STEP + 1);
    expect(verifyTotp(RFC_SECRET, code(STEP - 2), NOW)).toBeNull();
    expect(verifyTotp(RFC_SECRET, code(STEP + 2), NOW)).toBeNull();
  });

  it('follows the clock', () => {
    const current = code(STEP);
    expect(verifyTotp(RFC_SECRET, current, NOW + 30_000)).toBe(STEP);
    expect(verifyTotp(RFC_SECRET, current, NOW + 60_000)).toBeNull();
  });

  it('refuses a code already used: only steps after the last one count', () => {
    const current = code(STEP);
    expect(verifyTotp(RFC_SECRET, current, NOW, STEP - 1)).toBe(STEP);
    // Replayed within its 30 seconds
    expect(verifyTotp(RFC_SECRET, current, NOW, STEP)).toBeNull();
    // An older code, once a newer one was used
    expect(verifyTotp(RFC_SECRET, code(STEP - 1), NOW, STEP)).toBeNull();
    // The next code still works
    expect(verifyTotp(RFC_SECRET, code(STEP + 1), NOW, STEP)).toBe(STEP + 1);
    expect(verifyTotp(RFC_SECRET, code(STEP + 1), NOW, STEP + 1)).toBeNull();
  });

  it('refuses wrong codes and anything that is not six digits', () => {
    const wrong = code(STEP) === '000000' ? '000001' : '000000';
    expect(verifyTotp(RFC_SECRET, wrong, NOW)).toBeNull();
    expect(verifyTotp(RFC_SECRET, '', NOW)).toBeNull();
    expect(verifyTotp(RFC_SECRET, '81804', NOW)).toBeNull();
    expect(verifyTotp(RFC_SECRET, '0081804', NOW)).toBeNull();
    expect(verifyTotp(RFC_SECRET, '08180a', NOW)).toBeNull();
    // The 8-digit form of the same value is not a code of this site
    expect(verifyTotp(RFC_SECRET, '07081804', NOW)).toBeNull();
  });

  it('checks against the right secret', () => {
    const other = base32Encode(Buffer.from('09876543210987654321'));
    expect(verifyTotp(other, code(STEP), NOW)).toBeNull();
  });
});

describe('otpauth URI', () => {
  it('carries the issuer, the account and the parameters apps expect', () => {
    const uri = otpauthUri('Trackarr', 'alice', RFC_SECRET);
    expect(uri).toBe(
      `otpauth://totp/Trackarr:alice?secret=${RFC_SECRET}&issuer=Trackarr&algorithm=SHA1&digits=6&period=30`
    );
  });

  it('encodes names and keeps the label to one colon', () => {
    const uri = otpauthUri('My: Tracker & co', 'al_ice-1', RFC_SECRET);
    const url = new URL(uri);
    expect(url.protocol).toBe('otpauth:');
    expect(decodeURIComponent(url.pathname)).toBe('/My Tracker & co:al_ice-1');
    expect(url.searchParams.get('issuer')).toBe('My Tracker & co');
    expect(url.searchParams.get('secret')).toBe(RFC_SECRET);
  });

  it('falls back to a name when the site has none', () => {
    expect(otpauthUri('  ', 'alice', RFC_SECRET)).toContain('otpauth://totp/Trackarr:alice?');
  });
});

describe('recovery codes', () => {
  it('generates ten distinct codes, in groups of four', () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(RECOVERY_CODE_COUNT);
    expect(RECOVERY_CODE_COUNT).toBe(10);
    expect(new Set(codes).size).toBe(codes.length);
    // Nothing that is misread by hand: no 0, 1, I or O
    for (const code of codes) expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(generateRecoveryCodes()).not.toEqual(codes);
  });

  it('never looks like a code of the authenticator', () => {
    for (const code of generateRecoveryCodes(200)) {
      expect(/^\d{6}$/.test(normalizeRecoveryCode(code))).toBe(false);
    }
  });

  it('stores a SHA-256, the same however the code is typed', () => {
    const hash = hashRecoveryCode('ABCD-EFGH-JKLM');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain('ABCD');
    expect(hashRecoveryCode('abcd efgh jklm')).toBe(hash);
    expect(hashRecoveryCode(' abcdefghjklm ')).toBe(hash);
    expect(hashRecoveryCode('ABCD-EFGH-JKLN')).not.toBe(hash);
  });

  it('is consumed once', () => {
    const codes = generateRecoveryCodes();
    const hashes = codes.map(hashRecoveryCode);

    const used = consumeRecoveryCode(hashes, codes[3]!);
    expect(used?.hash).toBe(hashes[3]);
    expect(used?.remaining).toHaveLength(9);
    expect(used?.remaining).not.toContain(hashes[3]);
    // The stored list itself is left as it was: the caller writes the new one
    expect(hashes).toHaveLength(10);

    // Second use of the same code, against what is left
    expect(consumeRecoveryCode(used!.remaining, codes[3]!)).toBeNull();
    // The others still work, typed in lower case without dashes
    const other = consumeRecoveryCode(used!.remaining, codes[0]!.toLowerCase().replaceAll('-', ''));
    expect(other?.remaining).toHaveLength(8);
  });

  it('refuses unknown codes, wrong lengths and an empty list', () => {
    const codes = generateRecoveryCodes();
    const hashes = codes.map(hashRecoveryCode);
    expect(consumeRecoveryCode(hashes, 'AAAA-AAAA-AAAA')).toBeNull();
    expect(consumeRecoveryCode(hashes, codes[0]!.slice(0, -1))).toBeNull();
    expect(consumeRecoveryCode(hashes, `${codes[0]}A`)).toBeNull();
    expect(consumeRecoveryCode(hashes, '')).toBeNull();
    expect(consumeRecoveryCode([], codes[0]!)).toBeNull();
    // A stored hash is not a code
    expect(consumeRecoveryCode(hashes, hashes[0]!)).toBeNull();
  });
});

describe('what a proven password still owes (login rule)', () => {
  const NOW = 1234567890_000;
  const STEP = totpStep(NOW);
  const current = totpCode(RFC_SECRET, STEP)!;
  const recovery = ['ABCD-EFGH-JKLM', 'NPQR-STUV-WXYZ'];

  const account = (over: Partial<SecondFactorAccount> = {}): SecondFactorAccount => ({
    totpEnabled: true,
    totpSecret: RFC_SECRET,
    totpLastStep: 0,
    totpRecoveryCodes: recovery.map(hashRecoveryCode),
    ...over,
  });

  it('asks for nothing when two-factor is off', () => {
    const off = account({ totpEnabled: false, totpSecret: null, totpRecoveryCodes: [] });
    expect(checkSecondFactor(off, undefined, NOW)).toEqual({ outcome: 'not_required' });
    // A code sent anyway changes nothing
    expect(checkSecondFactor(off, '123456', NOW)).toEqual({ outcome: 'not_required' });
  });

  it('does not count a secret that was generated but never confirmed', () => {
    const pending = account({ totpEnabled: false });
    expect(checkSecondFactor(pending, undefined, NOW)).toEqual({ outcome: 'not_required' });
    expect(checkSecondFactor(pending, current, NOW)).toEqual({ outcome: 'not_required' });
  });

  it('asks for a code when two-factor is on and none was sent', () => {
    expect(checkSecondFactor(account(), undefined, NOW)).toEqual({ outcome: 'code_required' });
    expect(checkSecondFactor(account(), null, NOW)).toEqual({ outcome: 'code_required' });
    expect(checkSecondFactor(account(), '   ', NOW)).toEqual({ outcome: 'code_required' });
  });

  it('accepts the current code and says which step to record', () => {
    expect(checkSecondFactor(account(), current, NOW)).toEqual({ outcome: 'totp', step: STEP });
    expect(checkSecondFactor(account({ totpLastStep: STEP - 1 }), current, NOW)).toEqual({
      outcome: 'totp',
      step: STEP,
    });
  });

  it('refuses a wrong code and a replayed one', () => {
    const wrong = current === '000000' ? '000001' : '000000';
    expect(checkSecondFactor(account(), wrong, NOW)).toEqual({ outcome: 'invalid' });
    // The step recorded by the first login makes the second one fail
    expect(checkSecondFactor(account({ totpLastStep: STEP }), current, NOW)).toEqual({ outcome: 'invalid' });
  });

  it('accepts a recovery code in place of a code and takes it off the list', () => {
    const result = checkSecondFactor(account(), 'abcd efgh jklm', NOW);
    expect(result).toEqual({
      outcome: 'recovery',
      hash: hashRecoveryCode(recovery[0]!),
      remaining: [hashRecoveryCode(recovery[1]!)],
    });

    // Once the list is stored without it, the same code is refused
    const after = account({ totpRecoveryCodes: (result as { remaining: string[] }).remaining });
    expect(checkSecondFactor(after, recovery[0], NOW)).toEqual({ outcome: 'invalid' });
    expect(checkSecondFactor(after, recovery[1], NOW).outcome).toBe('recovery');
  });

  it('refuses recovery codes where only the authenticator is accepted', () => {
    expect(checkSecondFactor(account(), recovery[0], NOW, { allowRecovery: false })).toEqual({
      outcome: 'invalid',
    });
    expect(checkSecondFactor(account(), current, NOW, { allowRecovery: false })).toEqual({
      outcome: 'totp',
      step: STEP,
    });
  });

  it('fails closed when two-factor is on without a usable secret', () => {
    const broken = account({ totpSecret: null });
    expect(checkSecondFactor(broken, undefined, NOW)).toEqual({ outcome: 'code_required' });
    expect(checkSecondFactor(broken, current, NOW)).toEqual({ outcome: 'invalid' });
    // The recovery codes remain the way in
    expect(checkSecondFactor(broken, recovery[1], NOW).outcome).toBe('recovery');
  });

  it('refuses a recovery code when none is left', () => {
    expect(checkSecondFactor(account({ totpRecoveryCodes: [] }), recovery[0], NOW)).toEqual({
      outcome: 'invalid',
    });
  });
});
