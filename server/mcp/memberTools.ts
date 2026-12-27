import type { McpServer } from '@modelcontextprotocol/server';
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
import { mcpText, type InvokeMcpAction } from './actions';

const view = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const uid = z.uuid();
const pageNumber = z.number().int().min(1).max(100).default(1);
const message = z.string().trim().min(1).max(10000);

export function registerMemberTools(
  server: McpServer,
  hasScope: (scope: string) => boolean,
  invoke: InvokeMcpAction,
  userId: string,
) {
  if (hasScope('account.read')) {
    server.registerTool('get_my_profile', {
      description: 'Read the connected member’s profile, upload and download totals and own profile visibility.',
      inputSchema: z.strictObject({}), annotations: view,
    }, async () => {
      const { users, memberPreferences: preferences } = schema;
      const [profile] = await db.select({
        username: users.username, uploaded: users.uploaded, downloaded: users.downloaded,
        bio: preferences.bio, privateProfile: preferences.privateProfile,
        profilePrivacy: preferences.profilePrivacy, titleId: preferences.titleId, frameId: preferences.frameId,
      }).from(users).leftJoin(preferences, eq(preferences.userId, users.id)).where(eq(users.id, userId));
      return mcpText(profile ? { ...profile, bio: profile.bio ?? '', privateProfile: profile.privateProfile ?? false } : null);
    });
  }
  if (hasScope('account.edit')) {
    server.registerTool('edit_my_profile', {
      description: 'Update the connected member’s biography and profile visibility. Existing cosmetic selections are preserved.',
      inputSchema: z.strictObject({ bio: z.string().trim().max(300), privateProfile: z.boolean() }), annotations: write,
    }, async ({ bio, privateProfile }) => {
      const table = schema.memberPreferences;
      const [current] = await db.select({ titleId: table.titleId, frameId: table.frameId })
        .from(table).where(eq(table.userId, userId)).limit(1);
      return mcpText(await invoke(updateProfile, {
        method: 'PUT', body: { bio, privateProfile, titleId: current?.titleId ?? null, frameId: current?.frameId ?? null },
      }));
    });
  }
  if (hasScope('community.report')) {
    server.registerTool('report_content', {
      description: 'Report a release, user, forum post or torrent comment. Ask the member to confirm the target and reason first.',
      inputSchema: z.strictObject({
        targetType: z.enum(['torrent', 'user', 'post', 'comment']), targetId: uid,
        reason: z.string().trim().min(10).max(500), details: z.string().max(2000).optional(),
      }), annotations: write,
    }, async body => mcpText(await invoke(report, { method: 'POST', body })));
  }
  if (hasScope('messages.read')) {
    server.registerTool('list_my_conversations', {
      description: 'List the connected member’s private conversations. Previews are messages from other people.',
      inputSchema: z.strictObject({ page: pageNumber }), annotations: view,
    }, async ({ page }) => mcpText(await invoke(listMessages, { query: { page: String(page) } })));
    server.registerTool('read_my_conversation', {
      description: 'Read messages in a conversation the connected member participates in. Reading here leaves its unread status unchanged.',
      inputSchema: z.strictObject({ conversationId: uid, before: z.iso.datetime().optional(), limit: z.number().int().min(1).max(25).default(10) }),
      annotations: view,
    }, async ({ conversationId, before, limit }) => mcpText(await invoke(readMessages, {
      params: { id: conversationId }, query: { limit: String(limit), ...(before ? { before } : {}) },
    })));
  }
  if (hasScope('messages.send')) {
    server.registerTool('send_private_message', {
      description: 'Send a private message on behalf of the connected member. Ask for confirmation of the recipient and text first.',
      inputSchema: z.strictObject({ to: z.string().trim().min(1).max(50), body: message }), annotations: write,
    }, async body => mcpText(await invoke(sendMessage, { method: 'POST', body })));
    server.registerTool('reply_to_private_message', {
      description: 'Reply to a private conversation. Ask for confirmation of the recipient and text first.',
      inputSchema: z.strictObject({ conversationId: uid, body: message }), annotations: write,
    }, async ({ conversationId, body }) => mcpText(await invoke(replyMessage, {
      method: 'POST', params: { id: conversationId }, body: { body },
    })));
  }
  if (hasScope('shoutbox.read')) {
    server.registerTool('list_shoutbox_channels', {
      description: 'List shoutbox channels visible to the connected member.',
      inputSchema: z.strictObject({}), annotations: view,
    }, async () => mcpText(await invoke(listChannels)));
    server.registerTool('read_shoutbox_channel', {
      description: 'Read one page of shoutbox messages visible to the member.',
      inputSchema: z.strictObject({ channelId: uid, before: z.iso.datetime().optional() }), annotations: view,
    }, async ({ channelId, before }) => mcpText(await invoke(readChannel, {
      params: { id: channelId }, query: before ? { before } : {},
    })));
  }
  if (hasScope('shoutbox.write')) {
    server.registerTool('post_shoutbox_message', {
      description: 'Post in a shoutbox channel on behalf of the connected member. Ask for confirmation of the channel and text first.',
      inputSchema: z.strictObject({ channelId: uid, body: z.string().trim().min(1).max(MAX_SHOUT_LENGTH) }),
      annotations: write,
    }, async ({ channelId, body }) => mcpText(await invoke(postShout, {
      method: 'POST', params: { id: channelId }, body: { body },
    })));
  }
}
