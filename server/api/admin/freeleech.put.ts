import { z } from 'zod';
import { requireAdminSession } from '../../utils/adminAuth';
import { logAdminAction } from '../../utils/adminLog';
import { validateBody } from '../../utils/schemas';
import { SETTINGS_KEYS, getFreeleechState, setSettings } from '../../utils/settings';

const freeleechSchema = z.object({
  enabled: z.boolean(),
  // null or omitted: no end date
  durationHours: z.number().positive().max(24 * 365).nullable().optional(),
});

/**
 * PUT /api/admin/freeleech
 * Start (for a duration or without end) or stop the global freeleech
 */
export default defineEventHandler(async (event) => {
  const session = await requireAdminSession(event);
  const { enabled, durationHours } = await validateBody(event, freeleechSchema);

  const until =
    enabled && durationHours
      ? new Date(Date.now() + durationHours * 3600 * 1000).toISOString()
      : '';

  // Both together: a half-applied stop must never turn a timed freeleech
  // into an open-ended one
  await setSettings({
    [SETTINGS_KEYS.FREELEECH_ENABLED]: String(enabled),
    [SETTINGS_KEYS.FREELEECH_UNTIL]: until,
  });

  await logAdminAction(event, session.user, {
    action: enabled ? 'freeleech.start' : 'freeleech.stop',
    targetType: 'settings',
    summary: enabled
      ? `Started the global freeleech${durationHours ? ` for ${durationHours} hour${durationHours === 1 ? '' : 's'}` : ' without end date'}`
      : 'Stopped the global freeleech',
    metadata: { enabled, durationHours: durationHours ?? null },
  });

  return getFreeleechState();
});
