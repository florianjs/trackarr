import { z } from 'zod';
import { requireAdminSession } from '../../../utils/adminAuth';
import { changedKeys, describeFields, flattenFields, logAdminAction } from '../../../utils/adminLog';
import { SecurityAlertType, sendSecurityAlert } from '../../../utils/alerts';
import { getClientIP } from '../../../utils/rateLimit';
import { outboundUrlSchema, validateBody } from '../../../utils/schemas';
import { getPaidRegistration, setPaidRegistration } from '../../../utils/settings';
import { deriveBtcAddress } from '../../../utils/payments/btc';
import { isSolanaAddress } from '../../../utils/payments/sol';
import { isNanoAddress } from '../../../utils/payments/xno';
import { moneroWalletStatus } from '../../../utils/payments/xmr';
import {
  isValidPrice,
  parsePaidRegistration,
  type PaymentCurrency,
} from '../../../../shared/utils/paidRegistration';

const price = z.string().trim().max(32);
// The server calls these: https, and never an internal address (see schemas.ts)
const url = outboundUrlSchema;

/** Where the money goes, and who says it arrived: a change raises an alert */
const RECEIVING_FIELDS = [
  'btc.xpub',
  'btc.esploraUrl',
  'sol.address',
  'sol.rpcUrl',
  'xno.address',
  'xno.rpcUrl',
];

const bodySchema = z.object({
  enabled: z.boolean(),
  invitesPay: z.boolean(),
  pendingDays: z.number().int().min(1).max(365),
  btc: z.object({
    enabled: z.boolean(),
    price,
    xpub: z.string().trim().max(200),
    confirmations: z.number().int().min(0).max(100),
    esploraUrl: url,
  }),
  xmr: z.object({
    enabled: z.boolean(),
    price,
    confirmations: z.number().int().min(0).max(100),
  }),
  sol: z.object({
    enabled: z.boolean(),
    price,
    address: z.string().trim().max(64),
    rpcUrl: url,
  }),
  xno: z.object({
    enabled: z.boolean(),
    price,
    address: z.string().trim().max(70),
    rpcUrl: url,
  }),
});

function invalid(message: string): never {
  throw createError({ statusCode: 400, message });
}

/**
 * PUT /api/admin/payments/settings
 * A coin switched on must be fully usable: valid price and receiving side
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const body = await validateBody(event, bodySchema);

  for (const currency of ['btc', 'xmr', 'sol', 'xno'] as PaymentCurrency[]) {
    const coin = body[currency];
    if (coin.enabled && !isValidPrice(coin.price, currency)) {
      invalid(`Invalid ${currency.toUpperCase()} price`);
    }
  }
  if (body.btc.enabled || body.btc.xpub) {
    try {
      deriveBtcAddress(body.btc.xpub, 0);
    } catch (err) {
      invalid(`Bitcoin key: ${(err as Error).message}`);
    }
  }
  if ((body.sol.enabled || body.sol.address) && !isSolanaAddress(body.sol.address)) {
    invalid('Invalid Solana address');
  }
  if ((body.xno.enabled || body.xno.address) && !isNanoAddress(body.xno.address)) {
    invalid('Invalid Nano address');
  }

  if (body.xmr.enabled) {
    const wallet = await moneroWalletStatus();
    if (!wallet.configured) invalid('Monero: MONERO_WALLET_RPC_URL is not set');
    if (!wallet.ready) invalid('Monero: create the view-only wallet first');
  }

  const before = flattenFields(await getPaidRegistration());
  await setPaidRegistration(parsePaidRegistration(body));
  const config = await getPaidRegistration();
  const after = flattenFields(config);

  // Names of what changed, never the keys, addresses or URLs themselves
  const changed = changedKeys(before, after);
  await logAdminAction(event, session.user, {
    action: 'settings.payments.update',
    targetType: 'settings',
    summary: describeFields('Updated payment settings', changed),
    metadata: Object.fromEntries(
      changed.filter((field) => !RECEIVING_FIELDS.includes(field)).map((field) => [field, after[field]])
    ),
  });

  const receiving = changed.filter((field) => RECEIVING_FIELDS.includes(field));
  if (receiving.length > 0) {
    void sendSecurityAlert(
      SecurityAlertType.PAYMENT_SETTINGS_CHANGED,
      {
        title: 'Payment receiving details changed',
        description: `${session.user.username} changed where sign-up payments go or how they are checked: ${receiving.join(', ')}. If this was not planned, restore the previous values and sign every admin out.`,
        ip: getClientIP(event),
        details: { by: session.user.username, fields: receiving },
      },
      `payments:${session.user.id}:${receiving.join(',')}`
    ).catch(() => {});
  }

  return { config };
});
