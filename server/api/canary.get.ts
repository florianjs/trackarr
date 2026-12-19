import { getWarrantCanaryFresh } from '../utils/settings';
import { canaryExpiresAt, canaryStatus } from '../../shared/utils/canary';

/**
 * GET /api/canary
 * Warrant canary, public on purpose (no auth required): anyone must be able
 * to check it, signed in or not. An expired statement is still returned, with
 * its status, so readers see since when it stopped being renewed.
 *
 * Read from the database, not from the settings cache: a statement withdrawn
 * (by an admin, or by panic mode) on another app node must be gone at once.
 */
export default defineEventHandler(async () => {
  const canary = await getWarrantCanaryFresh();
  if (!canary) {
    return { status: 'none' as const, statement: null, publishedAt: null, expiresAt: null, validDays: null };
  }
  return {
    status: canaryStatus(canary),
    statement: canary.statement, // Plain text: rendered as text, never as HTML
    publishedAt: canary.publishedAt,
    expiresAt: canaryExpiresAt(canary).toISOString(),
    validDays: canary.validDays,
  };
});
