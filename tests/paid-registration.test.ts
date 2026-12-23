import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  availableCurrencies,
  fromAtomic,
  invoiceStatus,
  isValidPrice,
  parsePaidRegistration,
  paymentUri,
  registrationRequiresPayment,
  toAtomic,
  DEFAULT_PAID_REGISTRATION,
} from '../shared/utils/paidRegistration';
import { deriveBtcAddress, nextReceiveIndex, parseExtendedPublicKey, sumEsploraTxs } from '../server/utils/payments/btc';
import { isMoneroTimeLocked, sumMoneroTransfers } from '../server/utils/payments/xmr';
import { isSolanaAddress, newSolReference, solanaAccountKeys, solanaCredit } from '../server/utils/payments/sol';
import {
  checkXnoInvoice,
  isNanoAddress,
  nanoPublicKey,
  pickXnoAmount,
  sumNanoReceivable,
  sumNanoReceives,
  receivableThreshold,
  XNO_TAG_MAX,
  XNO_TAG_SLOTS,
  XNO_TAG_UNIT,
} from '../server/utils/payments/xno';

// BIP84 test vector: "abandon abandon ... about", account m/84'/0'/0'
const ZPUB =
  'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs';

// Nano genesis account and the all-zero "burn" account
const GENESIS = 'nano_3t6k35gi95xu6tergt6p69ck76ogmitsa8mnijtpxm9fkcm736xtoncuohr3';
const BURN = 'nano_1111111111111111111111111111111111111111111111111111hifc8npp';

describe('amounts', () => {
  it('converts decimals to the smallest unit and back', () => {
    expect(toAtomic('0.0005', 'btc')).toBe(50_000n);
    expect(toAtomic('1', 'xmr')).toBe(1_000_000_000_000n);
    expect(toAtomic('0.5', 'sol')).toBe(500_000_000n);
    expect(fromAtomic(50_000n, 'btc')).toBe('0.0005');
    expect(fromAtomic('1000000000000', 'xmr')).toBe('1');
    expect(fromAtomic(0n, 'sol')).toBe('0');
    expect(toAtomic('1.000005', 'xno')).toBe(1_000_005n * 10n ** 24n);
    expect(fromAtomic(10n ** 30n, 'xno')).toBe('1');
  });

  it('rejects malformed or too precise prices', () => {
    expect(isValidPrice('0.0005', 'btc')).toBe(true);
    expect(isValidPrice('0.000000001', 'btc')).toBe(false); // 9 decimals
    expect(isValidPrice('0', 'btc')).toBe(false);
    expect(isValidPrice('-1', 'sol')).toBe(false);
    expect(isValidPrice('1e3', 'sol')).toBe(false);
    expect(isValidPrice('', 'xmr')).toBe(false);
  });
});

describe('config', () => {
  it('falls back to defaults on broken input', () => {
    expect(parsePaidRegistration('not json')).toEqual(DEFAULT_PAID_REGISTRATION);
    expect(parsePaidRegistration(null)).toEqual(DEFAULT_PAID_REGISTRATION);
    expect(parsePaidRegistration({ pendingDays: 0, btc: { confirmations: -1 } }).pendingDays).toBe(7);
  });

  it('offers only coins that are on, priced and configured', () => {
    const config = parsePaidRegistration({
      enabled: true,
      btc: { enabled: true, price: '0.001', xpub: '' }, // no key
      xmr: { enabled: true, price: '0.1' },
      sol: { enabled: false, price: '1', address: 'x' },
    });
    expect(availableCurrencies(config)).toEqual(['xmr']);
    const nano = parsePaidRegistration({ xno: { enabled: true, price: '1', address: GENESIS } });
    expect(availableCurrencies(nano)).toEqual(['xno']);
    expect(nano.xno.rpcUrl).toBe('https://node.somenano.com/proxy');
    expect(availableCurrencies(parsePaidRegistration({ xno: { enabled: true, price: '1' } }))).toEqual([]);
  });

  it('asks for payment only when it applies', () => {
    const config = parsePaidRegistration({ enabled: true });
    const base = { isFirstUser: false, usedInvite: false, currencies: ['btc' as const] };
    expect(registrationRequiresPayment(config, base)).toBe(true);
    expect(registrationRequiresPayment(config, { ...base, isFirstUser: true })).toBe(false);
    expect(registrationRequiresPayment(config, { ...base, currencies: [] })).toBe(false);
    expect(registrationRequiresPayment(config, { ...base, usedInvite: true })).toBe(false);
    expect(
      registrationRequiresPayment({ ...config, invitesPay: true }, { ...base, usedInvite: true })
    ).toBe(true);
    expect(registrationRequiresPayment({ ...config, enabled: false }, base)).toBe(false);
  });
});

describe('invoice status', () => {
  it('is paid once enough is confirmed', () => {
    expect(invoiceStatus(100n, 100n, 0n)).toBe('paid');
    expect(invoiceStatus(100n, 120n, 0n)).toBe('paid');
    expect(invoiceStatus(100n, 50n, 50n)).toBe('confirming');
    expect(invoiceStatus(100n, 50n, 0n)).toBe('pending');
  });

  it('builds wallet links', () => {
    expect(paymentUri('btc', 'bc1qx', '0.001')).toBe('bitcoin:bc1qx?amount=0.001');
    expect(paymentUri('xmr', '8abc', '0.1')).toBe('monero:8abc?tx_amount=0.1');
    expect(paymentUri('sol', 'Addr', '1', 'Ref')).toBe('solana:Addr?amount=1&reference=Ref');
    // Nano URIs take raw (10^-30 XNO)
    expect(paymentUri('xno', 'nano_1abc', '1.000005')).toBe(
      'nano:nano_1abc?amount=1000005000000000000000000000000'
    );
  });
});

describe('bitcoin', () => {
  it('derives BIP84 receive addresses', () => {
    expect(deriveBtcAddress(ZPUB, 0)).toBe('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu');
    expect(deriveBtcAddress(ZPUB, 1)).toBe('bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g');
  });

  it('refuses private and unknown keys', () => {
    expect(() => parseExtendedPublicKey('xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi')).toThrow(/private/i);
    expect(() => parseExtendedPublicKey('ypub123')).toThrow(/Unsupported/);
  });

  it('splits received amounts by confirmation depth', () => {
    const address = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
    const receipt = sumEsploraTxs(
      [
        { txid: 'a', status: { confirmed: true, block_height: 100 }, vout: [{ scriptpubkey_address: address, value: 30_000 }] },
        { txid: 'b', status: { confirmed: true, block_height: 102 }, vout: [{ scriptpubkey_address: address, value: 10_000 }] },
        { txid: 'c', status: { confirmed: false }, vout: [{ scriptpubkey_address: address, value: 5_000 }] },
        { txid: 'd', status: { confirmed: true, block_height: 90 }, vout: [{ scriptpubkey_address: 'other', value: 99 }] },
      ],
      address,
      102,
      2
    );
    expect(receipt).toEqual({ confirmed: 30_000n, unconfirmed: 15_000n, txids: ['a', 'b', 'c'] });
  });

  it('never hands out a receive index twice', () => {
    // First invoice ever
    expect(nextReceiveIndex(null, null)).toBe(0);
    // Database from before the counter: continue after the invoices in place
    expect(nextReceiveIndex(undefined, 6)).toBe(7);
    expect(nextReceiveIndex('junk', 6)).toBe(7);
    // The accounts holding 7..11 were purged with their invoices: the counter
    // remembers them, their addresses do not come back
    expect(nextReceiveIndex('12', 6)).toBe(12);
    expect(nextReceiveIndex('12', null)).toBe(12);
    // Counter lost or behind (restored backup): never below what is in use
    expect(nextReceiveIndex('3', 6)).toBe(7);
    // Past the last non-hardened child
    expect(() => nextReceiveIndex('2147483648', null)).toThrow(/index/);
  });
});

describe('monero', () => {
  it('counts only the invoice subaddress', () => {
    const receipt = sumMoneroTransfers(
      [
        { txid: 'a', amount: 7, confirmations: 12, subaddr_index: { major: 0, minor: 3 } },
        { txid: 'b', amount: 2, confirmations: 4, subaddr_index: { major: 0, minor: 3 } },
        { txid: 'c', amount: 100, confirmations: 50, subaddr_index: { major: 0, minor: 4 } },
      ],
      [{ txid: 'd', amount: 1, subaddr_index: { major: 0, minor: 3 } }],
      3,
      10
    );
    expect(receipt).toEqual({ confirmed: 7n, unconfirmed: 3n, txids: ['a', 'b', 'd'] });
  });

  // A sender can lock an output for years (unlock_time): it shows up fully
  // confirmed and cannot be spent
  describe('outputs locked by the sender', () => {
    const NOW = 1_800_000_000;
    const base = { amount: 5, subaddr_index: { major: 0, minor: 3 } };

    it('tells a sender lock from the standard 10-block age', () => {
      // No lock chosen: only the confirmations matter
      expect(isMoneroTimeLocked({ txid: 'a', ...base, confirmations: 3, locked: true, unlock_time: 0 }, NOW)).toBe(false);
      expect(isMoneroTimeLocked({ txid: 'a', ...base, confirmations: 3 }, NOW)).toBe(false);
      // Locked until a block far ahead (chain is at 3,000,050)
      expect(
        isMoneroTimeLocked({ txid: 'a', ...base, confirmations: 50, height: 3_000_000, unlock_time: 9_000_000 }, NOW)
      ).toBe(true);
      // Locked until a date
      expect(isMoneroTimeLocked({ txid: 'a', ...base, confirmations: 50, unlock_time: NOW + 86_400 }, NOW)).toBe(true);
      expect(isMoneroTimeLocked({ txid: 'a', ...base, confirmations: 50, unlock_time: 1.8446744073709552e19 }, NOW)).toBe(true);
      // Old wallet RPC without unlock_time: its verdict past the standard age
      expect(isMoneroTimeLocked({ txid: 'a', ...base, confirmations: 50, locked: true }, NOW)).toBe(true);
      // Block height unknown: not assumed reached
      expect(isMoneroTimeLocked({ txid: 'a', ...base, confirmations: 50, unlock_time: 9_000_000 }, NOW)).toBe(true);
    });

    it('lets a lock that is over count', () => {
      expect(
        isMoneroTimeLocked({ txid: 'a', ...base, confirmations: 60, height: 3_000_000, unlock_time: 3_000_060 }, NOW)
      ).toBe(false);
      expect(isMoneroTimeLocked({ txid: 'a', ...base, confirmations: 50, unlock_time: NOW - 1 }, NOW)).toBe(false);
      // The wallet says spendable: trusted over our own reading
      expect(
        isMoneroTimeLocked({ txid: 'a', ...base, confirmations: 50, locked: false, unlock_time: NOW + 10 }, NOW)
      ).toBe(false);
    });

    it('does not count a locked transfer as paid', () => {
      const receipt = sumMoneroTransfers(
        [
          { txid: 'ok', ...base, confirmations: 12, locked: false, unlock_time: 0 },
          { txid: 'locked', ...base, amount: 100, confirmations: 500, height: 3_000_000, locked: true, unlock_time: 9_000_000 },
        ],
        [],
        3,
        10,
        0,
        NOW
      );
      expect(receipt).toEqual({ confirmed: 5n, unconfirmed: 100n, txids: ['ok', 'locked'] });
    });

    it('keeps the configured confirmations below the standard age', () => {
      const receipt = sumMoneroTransfers(
        [{ txid: 'fast', ...base, confirmations: 3, locked: true, unlock_time: 0 }],
        [],
        3,
        2,
        0,
        NOW
      );
      expect(receipt.confirmed).toBe(5n);
    });
  });
});

describe('solana', () => {
  it('reads the recipient balance change, static and loaded keys', () => {
    const tx = {
      meta: {
        err: null,
        preBalances: [5_000_000_000, 1_000, 0],
        postBalances: [4_499_995_000, 500_001_000, 0],
        loadedAddresses: { writable: [], readonly: [] },
      },
      transaction: { message: { accountKeys: ['payer', 'shop', 'reference'] } },
    };
    expect(solanaCredit(tx, 'shop')).toBe(500_000_000n);
    expect(solanaCredit(tx, 'payer')).toBe(0n);
    expect(solanaCredit({ ...tx, meta: { ...tx.meta, err: { InstructionError: [] } } }, 'shop')).toBe(0n);
  });

  it('lists every account of a transaction, references of other invoices included', () => {
    // One transfer naming two invoice references: checkSolReference refuses
    // it for both, or it would unlock two accounts for one payment
    const tx = {
      meta: {
        err: null,
        preBalances: [0, 0, 0, 0, 0],
        postBalances: [0, 0, 0, 0, 0],
        loadedAddresses: { writable: ['lookup-writable'], readonly: ['reference-b'] },
      },
      transaction: { message: { accountKeys: ['payer', { pubkey: 'shop' }, 'reference-a'] } },
    };
    expect(solanaAccountKeys(tx)).toEqual(['payer', 'shop', 'reference-a', 'lookup-writable', 'reference-b']);
    expect(solanaAccountKeys({ ...tx, meta: null })).toEqual(['payer', 'shop', 'reference-a']);
  });

  it('makes valid unique references', () => {
    const a = newSolReference();
    expect(isSolanaAddress(a)).toBe(true);
    expect(a).not.toBe(newSolReference());
    expect(isSolanaAddress('not-base58-0OIl')).toBe(false);
  });
});

describe('payments made before the invoice', () => {
  it('ignores older bitcoin blocks but keeps the mempool', () => {
    const address = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
    const receipt = sumEsploraTxs(
      [
        { txid: 'old', status: { confirmed: true, block_height: 10, block_time: 1_000 }, vout: [{ scriptpubkey_address: address, value: 50_000 }] },
        { txid: 'new', status: { confirmed: true, block_height: 20, block_time: 5_000 }, vout: [{ scriptpubkey_address: address, value: 20_000 }] },
        { txid: 'mem', status: { confirmed: false }, vout: [{ scriptpubkey_address: address, value: 1_000 }] },
      ],
      address,
      30,
      1,
      4_000
    );
    expect(receipt).toEqual({ confirmed: 20_000n, unconfirmed: 1_000n, txids: ['new', 'mem'] });
  });

  it('ignores older monero transfers', () => {
    const receipt = sumMoneroTransfers(
      [
        { txid: 'old', amount: 9, confirmations: 99, timestamp: 1_000, subaddr_index: { major: 0, minor: 1 } },
        { txid: 'new', amount: 4, confirmations: 99, timestamp: 5_000, subaddr_index: { major: 0, minor: 1 } },
      ],
      [],
      1,
      10,
      4_000
    );
    expect(receipt).toEqual({ confirmed: 4n, unconfirmed: 0n, txids: ['new'] });
  });
});

describe('watcher interval', () => {
  it('accepts whole milliseconds of at least 5 s, else the default', async () => {
    const { parseCheckInterval } = await import('../shared/utils/paidRegistration');
    expect(parseCheckInterval(undefined)).toBe(60_000);
    expect(parseCheckInterval('30000')).toBe(30_000);
    expect(parseCheckInterval('60s')).toBe(60_000);
    expect(parseCheckInterval('0')).toBe(60_000);
    expect(parseCheckInterval('4999')).toBe(60_000);
    expect(parseCheckInterval('-1')).toBe(60_000);
    expect(parseCheckInterval('2147483647')).toBe(2_147_483_647);
    expect(parseCheckInterval('2147483648')).toBe(60_000);
    expect(parseCheckInterval('9'.repeat(400))).toBe(60_000); // Infinity
  });
});

describe('json-rpc responses', () => {
  const reply = (body: unknown) =>
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(body)));

  afterEach(() => vi.restoreAllMocks());

  it('returns the result, null included', async () => {
    const { jsonRpc } = await import('../server/utils/payments/http');
    reply({ result: { ok: 1 } });
    await expect(jsonRpc('http://rpc', 'm', {})).resolves.toEqual({ ok: 1 });
    reply({ result: null });
    await expect(jsonRpc('http://rpc', 'm', {})).resolves.toBeNull();
  });

  it('rejects errors and malformed bodies with the method name', async () => {
    const { jsonRpc } = await import('../server/utils/payments/http');
    reply({ error: { message: 'No wallet file' } });
    await expect(jsonRpc('http://rpc', 'get_transfers', {})).rejects.toThrow('get_transfers: No wallet file');
    reply({});
    await expect(jsonRpc('http://rpc', 'get_transfers', {})).rejects.toThrow('get_transfers: RPC response has no result');
    reply(null);
    await expect(jsonRpc('http://rpc', 'get_transfers', {})).rejects.toThrow('get_transfers: malformed RPC response');
  });
});

describe('monero keys', () => {
  it('accepts primary addresses and view keys only', async () => {
    const { isMoneroPrimaryAddress, isMoneroViewKey } = await import('../server/utils/payments/xmr');
    const primary = '4' + 'A'.repeat(94);
    expect(isMoneroPrimaryAddress(primary)).toBe(true);
    expect(isMoneroPrimaryAddress('8' + 'A'.repeat(94))).toBe(false); // subaddress
    expect(isMoneroPrimaryAddress('4' + '0'.repeat(94))).toBe(false); // not base58
    expect(isMoneroViewKey('ab'.repeat(32))).toBe(true);
    expect(isMoneroViewKey('xy'.repeat(32))).toBe(false);
  });
});

describe('nano', () => {
  const hex = (bytes: Uint8Array | null) => (bytes ? Buffer.from(bytes).toString('hex') : null);

  it('validates addresses with their blake2b checksum', () => {
    expect(hex(nanoPublicKey(GENESIS))).toBe(
      'e89208dd038fbb269987689621d52292ae9c35941a7484756ecced92a65093ba'
    );
    expect(hex(nanoPublicKey(BURN))).toBe('0'.repeat(64));
    expect(isNanoAddress(GENESIS.replace('nano_', 'xrb_'))).toBe(true);
    // Last checksum character changed
    expect(isNanoAddress(GENESIS.slice(0, -1) + '4')).toBe(false);
    // Key character changed, checksum kept
    expect(isNanoAddress(GENESIS.replace('3t6k', '3t6m'))).toBe(false);
    expect(isNanoAddress('nano_' + 'l'.repeat(60))).toBe(false); // l is not in the alphabet
    expect(isNanoAddress(GENESIS.toUpperCase())).toBe(false);
    expect(isNanoAddress('')).toBe(false);
  });

  it('gives every invoice its own amount', () => {
    const price = 10n ** 30n;
    expect(pickXnoAmount(price, 1, new Set())).toEqual({ amount: price + XNO_TAG_UNIT, tag: 1 });
    // Tag 1 taken by a recent invoice: the next one
    const taken = new Set([(price + XNO_TAG_UNIT).toString()]);
    expect(pickXnoAmount(price, 1, taken)).toEqual({ amount: price + 2n * XNO_TAG_UNIT, tag: 2 });
    // Wraps around after the last tag
    expect(pickXnoAmount(price, XNO_TAG_SLOTS + 1, new Set())?.tag).toBe(1);
    // A different price can land on an amount in use: skipped as well
    const other = price + XNO_TAG_UNIT;
    expect(pickXnoAmount(other, 1, new Set([(other + XNO_TAG_UNIT).toString()]))?.tag).toBe(2);
    // Every small tag in use: a larger one rather than no invoice
    const tags = (n: number) => new Set(Array.from({ length: n }, (_, i) => (price + BigInt(i + 1) * XNO_TAG_UNIT).toString()));
    expect(pickXnoAmount(price, 500, tags(XNO_TAG_SLOTS))?.tag).toBe(XNO_TAG_SLOTS + 1);
    // Every tag in use
    expect(pickXnoAmount(price, 1, tags(XNO_TAG_MAX))).toBeNull();
  });

  it('lists only pending transfers of about the invoice amount', () => {
    expect(receivableThreshold(10n ** 30n + XNO_TAG_UNIT)).toBe(10n ** 30n);
    expect(receivableThreshold(25n * 10n ** 30n)).toBe(10n ** 31n);
    expect(receivableThreshold(XNO_TAG_UNIT)).toBe(XNO_TAG_UNIT);
  });

  it('finds a payment behind a thousand worthless transfers', async () => {
    const amount = 10n ** 30n + 7n * XNO_TAG_UNIT;
    const sent: [string, bigint][] = [
      ...Array.from({ length: 1000 }, (_, i): [string, bigint] => [`DUST${i}`, XNO_TAG_UNIT]),
      ['PAID', amount],
    ];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body);
      const reply =
        body.action === 'account_history'
          ? { history: '' }
          : body.action === 'receivable'
            ? {
                blocks: Object.fromEntries(
                  sent
                    .filter(([, raw]) => raw >= BigInt(body.threshold))
                    .slice(0, Number(body.count))
                    .map(([hash, raw]) => [hash, raw.toString()])
                ),
              }
            : { blocks: { PAID: { amount: amount.toString(), local_timestamp: '100', confirmed: 'true', receivable: '1' } } };
      return new Response(JSON.stringify(reply));
    });
    try {
      await expect(checkXnoInvoice('https://rpc.invalid/dust', GENESIS, amount, 0, 0)).resolves.toEqual({
        confirmed: amount,
        unconfirmed: 0n,
        txids: ['PAID'],
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('counts only receives of the exact amount above the start height', () => {
    const amount = 1_000_005n * XNO_TAG_UNIT;
    const receipt = sumNanoReceives(
      [
        { type: 'receive', amount: amount.toString(), height: '12', hash: 'A', confirmed: 'true' },
        { type: 'receive', amount: (amount + 1n).toString(), height: '11', hash: 'B', confirmed: 'true' },
        { type: 'send', amount: amount.toString(), height: '10', hash: 'C', confirmed: 'true' },
        { type: 'receive', amount: amount.toString(), height: '9', hash: 'D', confirmed: 'false' },
        // Older than the invoice
        { type: 'receive', amount: amount.toString(), height: '8', hash: 'E', confirmed: 'true' },
      ],
      amount,
      8
    );
    expect(receipt).toEqual({ confirmed: amount, unconfirmed: amount, txids: ['A', 'D'] });
  });

  it('reads the receiving account once for all invoices of a cycle', async () => {
    const tagged = (tag: bigint) => (10n ** 30n + tag * XNO_TAG_UNIT).toString();
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body);
      calls.push(body.action);
      const reply =
        body.action === 'account_history'
          ? {
              history: [
                { type: 'receive', amount: tagged(1n), height: '51', hash: 'R1', confirmed: 'true' },
                { type: 'receive', amount: tagged(9n), height: '50', hash: 'OLD', confirmed: 'true' },
              ],
              previous: 'P',
            }
          : body.action === 'receivable'
            ? { blocks: { S2: tagged(2n), DUST: '1' } }
            : { blocks: { S2: { amount: tagged(2n), local_timestamp: '1700000100', confirmed: 'true' } } };
      return new Response(JSON.stringify(reply));
    });
    try {
      const rpc = 'https://rpc.invalid/shared';
      const first = await checkXnoInvoice(rpc, GENESIS, BigInt(tagged(1n)), 50, 1_700_000_000);
      const second = await checkXnoInvoice(rpc, GENESIS, BigInt(tagged(2n)), 50, 1_700_000_000);
      const third = await checkXnoInvoice(rpc, GENESIS, BigInt(tagged(9n)), 50, 1_700_000_000);
      expect(first).toEqual({ confirmed: BigInt(tagged(1n)), unconfirmed: 0n, txids: ['R1'] });
      expect(second).toEqual({ confirmed: BigInt(tagged(2n)), unconfirmed: 0n, txids: ['S2'] });
      // Received at the invoice's start height: older than the invoice
      expect(third).toEqual({ confirmed: 0n, unconfirmed: 0n, txids: [] });
      expect(calls).toEqual(['receivable', 'account_history', 'blocks_info']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does not count a pending transfer the account has received since', () => {
    const amount = 2n * 10n ** 30n;
    const receipt = sumNanoReceivable(
      {
        STILL: { amount: amount.toString(), local_timestamp: '1700000500', confirmed: 'true', receivable: '1' },
        RECEIVED: { amount: amount.toString(), local_timestamp: '1700000500', confirmed: 'true', receivable: '0' },
        OLD_NODE: { amount: amount.toString(), local_timestamp: '1700000500', confirmed: 'true', pending: '0' },
      },
      amount,
      1_700_000_000
    );
    expect(receipt).toEqual({ confirmed: amount, unconfirmed: 0n, txids: ['STILL'] });
  });

  it('fails the check of an unpaid invoice when the account was not read in full', async () => {
    const amount = 10n ** 30n + XNO_TAG_UNIT;
    const stub = (opts: { history: 'endless' | 'short'; receivable: number }) =>
      vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
        const body = JSON.parse(init.body);
        const reply =
          body.action === 'account_history'
            ? opts.history === 'endless'
              ? // Always newer blocks than the invoice, and always an older page
                { history: [{ type: 'send', amount: '1', height: '5000', hash: 'X', confirmed: 'true' }], previous: 'P' }
              : { history: [{ type: 'receive', amount: '1', height: '10', hash: 'Y', confirmed: 'true' }] }
            : body.action === 'receivable'
              ? { blocks: Object.fromEntries(Array.from({ length: opts.receivable }, (_, i) => [`H${i}`, '5'])) }
              : { blocks: {} };
        return new Response(JSON.stringify(reply));
      });
    try {
      stub({ history: 'endless', receivable: 0 });
      await expect(checkXnoInvoice('https://rpc.invalid/a', GENESIS, amount, 50, 0)).rejects.toThrow(/history incomplete/);
      stub({ history: 'short', receivable: 1000 });
      await expect(checkXnoInvoice('https://rpc.invalid/b', GENESIS, amount, 50, 0)).rejects.toThrow(/list incomplete/);
      // Received between the history read and blocks_info: in neither reading
      vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
        const body = JSON.parse(init.body);
        const reply =
          body.action === 'account_history'
            ? { history: [{ type: 'receive', amount: '1', height: '10', hash: 'Y', confirmed: 'true' }] }
            : body.action === 'receivable'
              ? { blocks: { S: amount.toString() } }
              : { blocks: { S: { amount: amount.toString(), local_timestamp: '100', confirmed: 'true', receivable: '0' } } };
        return new Response(JSON.stringify(reply));
      });
      await expect(checkXnoInvoice('https://rpc.invalid/d', GENESIS, amount, 50, 0)).rejects.toThrow(/received during the check/);
      // The retry must not reuse the history read before the receive
      const retried: string[] = [];
      vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
        const body = JSON.parse(init.body);
        retried.push(body.action);
        const reply =
          body.action === 'account_history'
            ? { history: [{ type: 'receive', amount: amount.toString(), height: '51', hash: 'R', confirmed: 'true' }] }
            : { blocks: '' };
        return new Response(JSON.stringify(reply));
      });
      await expect(checkXnoInvoice('https://rpc.invalid/d', GENESIS, amount, 50, 0)).resolves.toEqual({
        confirmed: amount,
        unconfirmed: 0n,
        txids: ['R'],
      });
      expect(retried).toEqual(['receivable', 'account_history']);
      // Same with a full receivable list: the list error comes first, and the
      // readings are still dropped, so the retry sees the receive
      let reads = 0;
      vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
        const body = JSON.parse(init.body);
        if (body.action === 'receivable') reads++;
        const receivedNow = reads > 1;
        const reply =
          body.action === 'account_history'
            ? {
                history: [
                  receivedNow
                    ? { type: 'receive', amount: amount.toString(), height: '51', hash: 'R', confirmed: 'true' }
                    : { type: 'receive', amount: '1', height: '10', hash: 'Y', confirmed: 'true' },
                ],
              }
            : body.action === 'receivable'
              ? {
                  blocks: Object.fromEntries([
                    ...(receivedNow ? [] : [['S', amount.toString()]]),
                    ...Array.from({ length: 1000 - (receivedNow ? 0 : 1) }, (_, i) => [`H${i}`, '5']),
                  ]),
                }
              : { blocks: { S: { amount: amount.toString(), local_timestamp: '100', confirmed: 'true', receivable: '0' } } };
        return new Response(JSON.stringify(reply));
      });
      await expect(checkXnoInvoice('https://rpc.invalid/e', GENESIS, amount, 50, 0)).rejects.toThrow(/list incomplete/);
      await expect(checkXnoInvoice('https://rpc.invalid/e', GENESIS, amount, 50, 0)).resolves.toMatchObject({
        confirmed: amount,
        txids: ['R'],
      });
      stub({ history: 'short', receivable: 999 });
      await expect(checkXnoInvoice('https://rpc.invalid/c', GENESIS, amount, 50, 0)).resolves.toEqual({
        confirmed: 0n,
        unconfirmed: 0n,
        txids: [],
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reads the account again for a fresh check', async () => {
    const amount = 10n ** 30n + XNO_TAG_UNIT;
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body);
      calls.push(body.action);
      const reply =
        body.action === 'account_history'
          ? { history: [{ type: 'receive', amount: '1', height: '10', hash: 'Y', confirmed: 'true' }] }
          : { blocks: '' };
      return new Response(JSON.stringify(reply));
    });
    try {
      const rpc = 'https://rpc.invalid/fresh';
      await checkXnoInvoice(rpc, GENESIS, amount, 50, 0);
      await checkXnoInvoice(rpc, GENESIS, amount, 50, 0); // shared reading
      expect(calls).toEqual(['receivable', 'account_history']);
      await checkXnoInvoice(rpc, GENESIS, amount, 50, 0, true);
      expect(calls).toEqual(['receivable', 'account_history', 'receivable', 'account_history']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('counts pending transfers seen after the invoice', () => {
    const amount = 2n * 10n ** 30n;
    const receipt = sumNanoReceivable(
      {
        NEW: { amount: amount.toString(), local_timestamp: '1700000500', confirmed: 'true' },
        OLD: { amount: amount.toString(), local_timestamp: '1699999000', confirmed: 'true' },
        UNKNOWN: { amount: amount.toString(), local_timestamp: '0', confirmed: 'true' },
        WRONG: { amount: (amount - 1n).toString(), local_timestamp: '1700000600', confirmed: 'true' },
        UNCONFIRMED: { amount: amount.toString(), local_timestamp: '1700000700', confirmed: 'false' },
      },
      amount,
      1_700_000_000
    );
    expect(receipt).toEqual({ confirmed: amount, unconfirmed: amount, txids: ['NEW', 'UNCONFIRMED'] });
  });
});
