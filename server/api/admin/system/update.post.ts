import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { type AuthUserState, requireAdminSession } from '../../../utils/adminAuth';
import { logAdminAction } from '../../../utils/adminLog';
import { SecurityAlertType, sendSecurityAlert } from '../../../utils/alerts';
import { requirePasswordProof } from '../../../utils/passwordProof';
import { getClientIP, protectEndpoint } from '../../../utils/rateLimit';
import { getReleaseStatus } from '../../../utils/releaseStatus';
import { passwordProofSchema, validateBody } from '../../../utils/schemas';
import { burnSecondFactor, requireSecondFactorProof, secondFactorAlreadyUsed } from '../../../utils/twoFactor';
import { getWebUpdateStatus, writeUpdateRequest } from '../../../utils/webUpdate';
import { claimOwned, releaseClaim } from '../../../redis/claim';
import { redis } from '../../../redis/client';
import { RELEASE_TAG_RE, type WebUpdateBlocker, webUpdateBlocker } from '../../../../shared/utils/webUpdate';

const bodySchema = passwordProofSchema.extend({
  version: z.string().regex(RELEASE_TAG_RE, 'Invalid version'),
  /** Authenticator code, for an account with two-factor on */
  code: z.string().trim().min(6, 'Invalid code').max(10, 'Invalid code').optional(),
});

const BLOCKERS: Record<WebUpdateBlocker, string> = {
  'no-agent': 'Updates from the admin panel are not set up on this server',
  'in-progress': 'An update is already running',
  'not-latest': 'This is not the newest release: check for updates again',
  'action-required': 'A release needs a manual step first: update over SSH, following its notes',
};
const refuse = (blocker: WebUpdateBlocker) =>
  createError({ statusCode: 409, message: BLOCKERS[blocker], data: { code: blocker } });

/**
 * POST /api/admin/system/update
 * Ask the update agent on the host to install the newest release. The app
 * does not update anything itself: it writes a request the agent checks again
 * (scripts/update-agent.sh).
 *
 * A session is not enough: the password is proven again (same exchange as at
 * login), and the authenticator code is asked when the account has
 * two-factor. Whoever holds a stolen admin cookie cannot restart the site.
 */
export default defineEventHandler(async (event) => {
  await protectEndpoint(event, 'mutation');
  const session = await requireAdminSession(event);
  const body = await validateBody(event, bodySchema);

  // Before the password: none of this is a secret for an admin session
  const [release, status] = await Promise.all([getReleaseStatus(), getWebUpdateStatus()]);
  const blocker = webUpdateBlocker(release, body.version, status.state);
  if (blocker) throw refuse(blocker);

  await requirePasswordProof(event, session, body);
  if ((event.context.authUser as AuthUserState).totpEnabled) {
    if (!body.code) {
      throw createError({
        statusCode: 400,
        message: 'Two-factor code required',
        data: { code: 'two-factor-required' },
      });
    }
    // A recovery code is for getting back in, not for this
    const accepted = await requireSecondFactorProof(event, session, body.code, { allowRecovery: false });
    if (!(await burnSecondFactor(session.user.id, accepted))) throw secondFactorAlreadyUsed();
  }

  // Two admins at the same second: one request
  const claimed = await claimOwned(redis, 'updates:request', 30_000, randomBytes(16).toString('hex'));
  if (!claimed) throw refuse('in-progress');

  try {
    await writeUpdateRequest(body.version);
  } catch (error) {
    console.error('Update request not written:', (error as Error).message);
    // Nothing was asked: the next try must not be told one is in progress
    // (only this attempt's claim: one that expired and was taken since is not ours)
    await releaseClaim(redis, 'updates:request', claimed).catch(() => {});
    throw refuse('no-agent');
  }

  await logAdminAction(event, session.user, {
    action: 'system.update.request',
    targetType: 'system',
    targetId: body.version,
    summary: `Asked for the update from v${release.currentVersion} to ${body.version}`,
    metadata: { from: `v${release.currentVersion}`, to: body.version },
  });
  void sendSecurityAlert(
    SecurityAlertType.SYSTEM_UPDATE_REQUESTED,
    {
      title: `Update to ${body.version} started from the admin panel`,
      description: `${session.user.username} asked for the update from v${release.currentVersion} to ${body.version}. The site restarts in a few minutes. If this was not one of your admins, change their password and review the admin log.`,
      ip: getClientIP(event),
      details: { by: session.user.username, from: `v${release.currentVersion}`, to: body.version },
    },
    `update:${body.version}`
  ).catch(() => {});

  return { success: true, web: await getWebUpdateStatus() };
});
