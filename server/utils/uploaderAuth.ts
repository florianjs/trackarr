import { getClientIP } from './rateLimit';
import { requireStaffNetwork } from './staffNetwork';
import type { H3Event } from 'h3';
import { eq } from 'drizzle-orm';
import { db } from '../db';
import { users } from '../db/schema';
import { requireAuthSession, type AuthUserState } from './adminAuth';
import { parseTorznabCredential } from './apiKey';
import { isStaffTwoFactorRequired } from './settings';
import { staffNeedsTwoFactor } from '../../shared/utils/twoFactor';
import { authorizeLegacyImport } from './restLegacyImport';

export interface Uploader {
  id: string;
  roleId: string | null;
  isAdmin: boolean;
  isModerator: boolean;
  passkey: string;
}

/**
 * Who uploads: the signed-in user, or the owner of the API key sent as
 * `Authorization: Bearer tk_...` (upload CLI). The key is the one of the
 * Integrations page; a header is never sent by a browser on its own, so this
 * opens no CSRF path. Banned, unpaid and held accounts are refused either way.
 */
export async function requireUploader(event: H3Event): Promise<Uploader> {
  const header = getHeader(event, 'authorization');
  if (header) {
    const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
    const credential = match ? parseTorznabCredential(match[1]) : null;
    if (!credential || credential.kind !== 'apiKey') {
      throw createError({ statusCode: 401, message: 'Invalid API key' });
    }
    const [user] = await db
      .select({
        id: users.id,
        roleId: users.roleId,
        reservedUntil: users.reservedUntil,
        isAdmin: users.isAdmin,
        isModerator: users.isModerator,
        isBanned: users.isBanned,
        paymentPending: users.paymentPending,
        ipHold: users.ipHold,
        totpEnabled: users.totpEnabled,
        passkey: users.passkey,
      })
      .from(users)
      .where(eq(users.apiKey, credential.value))
      .limit(1);
    if (!user || (user.reservedUntil && user.reservedUntil > Date.now())) throw createError({ statusCode: 401, message: 'Invalid API key' });
    requireStaffNetwork(user, getClientIP(event));
    if (user.isBanned) throw createError({ statusCode: 403, message: 'Your account has been banned' });
    if (user.paymentPending) {
      throw createError({ statusCode: 402, message: 'Payment required to activate your account' });
    }
    // Held by the multi-account guard: same refusal as with a session
    if (user.ipHold) {
      throw createError({ statusCode: 423, message: 'Account on hold: this IP address is shared with another account' });
    }
    // Same rule as with a session: no staff power without the required two-factor
    const staff = !staffNeedsTwoFactor(user, user.totpEnabled, await isStaffTwoFactorRequired());
    await authorizeLegacyImport(event, user.id);
    return {
      id: user.id,
      roleId: user.roleId,
      isAdmin: user.isAdmin && staff,
      isModerator: user.isModerator && staff,
      passkey: user.passkey,
    };
  }

  const session = await requireAuthSession(event);
  const state = event.context.authUser as AuthUserState;
  return {
    id: session.user.id,
    roleId: state.roleId ?? null,
    // The session flags, not the stored ones: requireAuthSession withholds
    // staff powers from staff who owe a two-factor setup
    isAdmin: Boolean(session.user.isAdmin),
    isModerator: Boolean(session.user.isModerator),
    passkey: state.passkey,
  };
}
