import { db } from '../db';
import { requireAuthSession } from '../utils/adminAuth';
import { isDemoMode } from '../utils/demo';
import { rescueCalls } from '../utils/sourceWatch';

export default defineEventHandler(async event => {
  const { user } = await requireAuthSession(event);
  setHeader(event, 'Cache-Control', 'private, no-store');
  return isDemoMode() ? [] : rescueCalls(db, user.id);
});
