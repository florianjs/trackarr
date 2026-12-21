import { describe, expect, it } from 'vitest';
import { clearance, expired } from '../server/federation/canary';
import { pairingSchema } from '../server/federation/pairing';
import { createHash } from 'node:crypto';
import bencode from 'bencode';
import { authentic, catalogCopy, envelope, issue, parsePartners, requestSchema, responseProof } from '../server/federation/protocol';

const secret = 'ab'.repeat(32);
const partner = (host: string, key = secret) => host + '@8.8.8.8@' + key;
const [a] = parsePartners(partner('a.example'));
const [b] = parsePartners(partner('b.example'));

describe('voluntary federation', () => {
  it('requires an explicit matching catalogue profile even on the first canary check', () => {
    const message = issue(a!, { action:'canary' });
    expect(message.profile).toBe('catalogue-v1');
    expect(authentic(b!,envelope.parse(message))).toBe(true);
    for (const profile of [undefined, 'catalogue-v0', 'catalogue-v2', null]) {
      expect(envelope.safeParse({...message,profile}).success).toBe(false);
    }
    expect(envelope.safeParse({...message,capabilities:['peers']}).success).toBe(false);
  });
  it.each(['localhost', 'example.com:443', '127.1', 'user@host.example', '-site.example', 'sub.local', 'intranet'])(
    'rejects invitation domain %s', to => {
      expect(pairingSchema.safeParse({ action: 'invite', from: 'a.example', to, address: '8.8.8.8' }).success).toBe(false);
    });
  it('only accepts an explicit public IPv4 pin and a bounded public code', () => {
    const input = { action: 'invite', from: 'a.example', to: 'b.example', address: '203.0.113.8' };
    expect(pairingSchema.safeParse(input).success).toBe(true);
    for (const address of ['127.0.0.1', '0.0.0.0', '10.1.1.1', '169.254.169.254', 'b.example', '::1']) {
      expect(pairingSchema.safeParse({ ...input, address }).success).toBe(false);
    }
    const pair = { action:'pair', id:'46ffb7a3-4f84-49c3-bdbb-4cfdc5a84264', code:'AB', fingerprint:'AAFF AABB CCDD 1122 3344' };
    expect(pairingSchema.parse(pair)).toMatchObject({ fingerprint:'aaffaabbccdd11223344' });
    expect(pairingSchema.safeParse({ ...pair, code:'a'.repeat(1025) }).success).toBe(false);
    expect(pairingSchema.safeParse({ ...pair, address:input.address }).success).toBe(false);
  });
  it('checks authenticated canary responses against local time and caps the observation lifetime', () => {
    const now = 100000;
    const healthy = { epoch: 'continuous', expires: now + 3600000 };
    const observed = clearance(healthy, now)!;
    expect(observed.canaryUntil.getTime()).toBe(now + 90000);
    expect(expired(observed, now + 89999)).toBe(false);
    expect(expired(observed, now + 90000)).toBe(true);
    expect(clearance({ ...healthy, expires: now + 1 }, now)?.canaryUntil.getTime()).toBe(now + 1);
    for (const invalid of [null, {}, {valid:false}, { ...healthy, expires: now }, { ...healthy, epoch:'' }]) {
      expect(clearance(invalid, now)).toBeNull();
    }
    const message = issue(a!, {action:'canary'});
    expect(authentic(b!,envelope.parse(message))).toBe(true);
    expect(authentic(b!,{...message, query:{action:'list',after:'',check:[]}})).toBe(false);
  });
  it('starts independent, with no default peers', () => {
    expect(parsePartners('')).toEqual([]);
    expect(parsePartners([partner('a.example'), partner('b.example', 'cd'.repeat(32))].join(','))).toHaveLength(2);
  });
  it.each(['127.0.0.1', 'intranet', '127.1', '10.0.0.1', 'example.com:123', 'host.example/path',
    'user:pass@host.example', 'https://site.example', 'a.example?foo'])('rejects unsafe host %s', host => {
    expect(() => parsePartners(partner(host))).toThrow();
  });
  it('refuses private pins, duplicate pair keys and invalid secrets', () => {
    expect(() => parsePartners(partner('a.example').replace('8.8.8.8', '127.0.0.1'))).toThrow();
    expect(() => parsePartners(partner('a.example') + ',' + partner('b.example'))).toThrow();
    expect(() => parsePartners(partner('a.example', 'short'))).toThrow();
  });
  it('binds requests to their pair, freshness, content and replies to one nonce', () => {
    const message = issue(a!, { action: 'list', after: '', check: [] });
    expect(authentic(b!, envelope.parse(JSON.parse(JSON.stringify(message))))).toBe(true);
    expect(authentic(b!, { ...message, time: Date.now() - 70_000 })).toBe(false);
    expect(authentic(b!, { ...message, query: { action: 'get', hashes: ['a'.repeat(40)] } })).toBe(false);
    expect(authentic(parsePartners(partner('c.example', 'cd'.repeat(32)))[0]!, message)).toBe(false);
    expect(responseProof(a!, message.nonce, '[]')).not.toBe(responseProof(b!, message.nonce, '[1]'));
    expect(responseProof(a!, 'x', '[]')).not.toBe(responseProof(b!, message.nonce, '[]'));
    expect(JSON.stringify(message)).not.toContain(secret);
    expect(requestSchema.safeParse({ action: 'get', hashes: Array(9).fill('a'.repeat(40)) }).success).toBe(false);
  });
  it('preserves private info bytes and excludes everything else', () => {
    const info = { name: 'F01', private: 1, length: 10, 'piece length': 16, pieces: Buffer.alloc(20) };
    const hash = createHash('sha1').update(bencode.encode(info)).digest('hex');
    const data = bencode.encode({ info, announce: 'SECRET', comment: 'SECRET', 'url-list': ['SECRET'] });
    const copy = catalogCopy(data, hash);
    expect(Buffer.from(copy.torrent).equals(Buffer.from(bencode.encode({ info })))).toBe(true);
    expect(() => catalogCopy(data, 'a'.repeat(40))).toThrow();
    expect(() => catalogCopy(bencode.encode({ info: { ...info, private: 0 } }), hash)).toThrow();
  });
});
