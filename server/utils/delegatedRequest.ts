import type { H3Event } from 'h3';

export interface DelegatedMember {
  connectionId: string;
  session: {
    id: string;
    user: { id: string; username: string; isAdmin: boolean; isModerator: boolean; uploaded: number; downloaded: number };
    loggedInAt: number;
    sessionVersion: number;
  };
  ip: string;
  role: 'member' | 'moderator' | 'admin';
}

/** In-process identity for explicitly registered actions. It cannot be set by
 * HTTP headers, cookies, or body fields and never creates a browser session. */
export const delegatedMembers = new WeakMap<H3Event, DelegatedMember>();
