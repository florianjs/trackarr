import { z } from 'zod';
import { requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { SecurityAlertType, sendSecurityAlert } from '../../../utils/alerts';
import { getClientIP } from '../../../utils/rateLimit';
import { validateBody } from '../../../utils/schemas';
import {
  createViewWallet,
  isMoneroPrimaryAddress,
  isMoneroViewKey,
  moneroRpcUrl,
  moneroWalletStatus,
} from '../../../utils/payments/xmr';

const bodySchema = z.object({
  address: z.string().trim().refine(isMoneroPrimaryAddress, 'Expected the primary address (starts with 4)'),
  viewKey: z
    .string()
    .trim()
    .toLowerCase()
    .refine(isMoneroViewKey, 'Expected the private view key: 64 hexadecimal characters'),
  restoreHeight: z.number().int().min(0).max(100_000_000),
});

/**
 * POST /api/admin/payments/monero
 * Create the view-only wallet in monero-wallet-rpc. The view key goes to the
 * wallet file only: it is not stored in the database, nor logged.
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  if (!moneroRpcUrl()) {
    throw createError({ statusCode: 400, message: 'MONERO_WALLET_RPC_URL is not set' });
  }
  const body = await validateBody(event, bodySchema);

  const current = await moneroWalletStatus();
  if (current.ready) {
    throw createError({ statusCode: 409, message: 'A Monero wallet is already set up' });
  }

  try {
    await createViewWallet(body);
  } catch (err) {
    throw createError({
      statusCode: 502,
      message: `Wallet RPC refused: ${(err as Error).message}`,
    });
  }

  // Neither the address nor the view key: only that a wallet now receives
  await logAdminAction(event, session.user, {
    action: 'settings.payments.monero.setup',
    targetType: 'settings',
    summary: 'Set up the Monero view-only wallet',
    metadata: { restoreHeight: body.restoreHeight },
  });
  void sendSecurityAlert(
    SecurityAlertType.PAYMENT_SETTINGS_CHANGED,
    {
      title: 'Monero wallet set up',
      description: `${session.user.username} set up the Monero wallet that receives sign-up payments`,
      ip: getClientIP(event),
      details: { by: session.user.username },
    },
    `payments:monero:${session.user.id}`
  ).catch(() => {});

  return moneroWalletStatus();
});
