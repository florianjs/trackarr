import { db } from '../db';
import { requireAuthSession } from '../utils/adminAuth';
import { isDemoMode } from '../utils/demo';
import { memberCalls } from '../utils/sourceWatch';

export default defineEventHandler(async event => {
  await requireAuthSession(event);
  setHeader(event,'cache-control','no-store');
  return isDemoMode() ? [] : memberCalls(db);
});
