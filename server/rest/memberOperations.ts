import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '../db';
import updateProfile from '../api/users/me/profile.put';
import report from '../api/reports/index.post';
import listMessages from '../api/messages/index.get';
import readMessages from '../api/messages/[id].get';
import sendMessage from '../api/messages/index.post';
import replyMessage from '../api/messages/[id].post';
import listChannels from '../api/shoutbox/channels/index.get';
import readChannel from '../api/shoutbox/channels/[id]/messages.get';
import postShout from '../api/shoutbox/channels/[id]/messages.post';
import { MAX_SHOUT_LENGTH } from '../utils/shoutboxRules';
import type { AddRestOperation, RestOperationInvoker } from './operations';

const read = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const uid = z.uuid();
const page = z.number().int().min(1).max(100).default(1);
const message = z.string().trim().min(1).max(10000);

export function appendMemberOperations(
  add: AddRestOperation,
  hasScope: (scope: string) => boolean,
  invoke: RestOperationInvoker,
  userId: string,
) {
  if (hasScope('account.read'))
    add('get_my_profile', {
      description: 'Read the authenticated account profile and visibility settings.',
      inputSchema: z.strictObject({}),
      annotations: read,
      async run() {
        const { users, memberPreferences: preferences } = schema;
        const [profile] = await db
          .select({
            username: users.username,
            uploaded: users.uploaded,
            downloaded: users.downloaded,
            bio: preferences.bio,
            privateProfile: preferences.privateProfile,
            profilePrivacy: preferences.profilePrivacy,
            titleId: preferences.titleId,
            frameId: preferences.frameId,
          })
          .from(users)
          .leftJoin(preferences, eq(preferences.userId, users.id))
          .where(eq(users.id, userId));
        return profile
          ? { ...profile, bio: profile.bio ?? '', privateProfile: profile.privateProfile ?? false }
          : null;
      },
    });
  if (hasScope('account.edit'))
    add('edit_my_profile', {
      description: 'Update the authenticated account biography and visibility.',
      inputSchema: z.strictObject({ bio: z.string().trim().max(300), privateProfile: z.boolean() }),
      annotations: write,
      run: (body) => invoke(updateProfile, { method: 'PUT', body }),
    });
  if (hasScope('community.report'))
    add('report_content', {
      description: 'Report a release, member, forum post or torrent comment.',
      inputSchema: z.strictObject({
        targetType: z.enum(['torrent', 'user', 'post', 'comment']),
        targetId: uid,
        reason: z.string().trim().min(10).max(500),
        details: z.string().max(2000).optional(),
      }),
      annotations: write,
      run: (body) => invoke(report, { method: 'POST', body }),
    });
  if (hasScope('messages.read')) {
    add('list_my_conversations', {
      description: 'List private conversations for the authenticated account.',
      inputSchema: z.strictObject({ page }),
      annotations: read,
      run: ({ page }) => invoke(listMessages, { query: { page: String(page) } }),
    });
    add('read_my_conversation', {
      description: 'Read an account conversation without changing its read state.',
      inputSchema: z.strictObject({
        conversationId: uid,
        before: z.iso.datetime().optional(),
        limit: z.number().int().min(1).max(25).default(10),
      }),
      annotations: read,
      run: ({ conversationId, before, limit }) =>
        invoke(readMessages, {
          params: { id: conversationId },
          query: { limit: String(limit), ...(before ? { before } : {}) },
        }),
    });
  }
  if (hasScope('messages.send')) {
    add('send_private_message', {
      description: 'Send a private message.',
      inputSchema: z.strictObject({ to: z.string().trim().min(1).max(50), body: message }),
      annotations: write,
      run: (body) => invoke(sendMessage, { method: 'POST', body }),
    });
    add('reply_to_private_message', {
      description: 'Reply to a private conversation.',
      inputSchema: z.strictObject({ conversationId: uid, body: message }),
      annotations: write,
      run: ({ conversationId, body }) =>
        invoke(replyMessage, { method: 'POST', params: { id: conversationId }, body: { body } }),
    });
  }
  if (hasScope('shoutbox.read')) {
    add('list_shoutbox_channels', {
      description: 'List shoutbox channels visible to the account.',
      inputSchema: z.strictObject({}),
      annotations: read,
      run: () => invoke(listChannels),
    });
    add('read_shoutbox_channel', {
      description: 'Read one page of shoutbox messages.',
      inputSchema: z.strictObject({ channelId: uid, before: z.iso.datetime().optional() }),
      annotations: read,
      run: ({ channelId, before }) =>
        invoke(readChannel, { params: { id: channelId }, query: before ? { before } : {} }),
    });
  }
  if (hasScope('shoutbox.write'))
    add('post_shoutbox_message', {
      description: 'Post in a shoutbox channel.',
      inputSchema: z.strictObject({ channelId: uid, body: z.string().trim().min(1).max(MAX_SHOUT_LENGTH) }),
      annotations: write,
      run: ({ channelId, body }) =>
        invoke(postShout, { method: 'POST', params: { id: channelId }, body: { body } }),
    });
}
