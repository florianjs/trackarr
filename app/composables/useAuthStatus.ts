/**
 * Last answer of /api/auth/status, shared by the auth middleware (setup and
 * session checks) and the layout (transfer meter): one request when a page
 * opens instead of one each.
 */
export interface AuthStatusState {
  needsSetup: boolean;
  launch?: { endsAt: string; reservations: boolean } | null;
  /** When it was read (ms) */
  at: number;
  transfer?: { uploaded: number; downloaded: number } | null;
}

export const useAuthStatus = () => useState<AuthStatusState | null>('auth-status', () => null);
