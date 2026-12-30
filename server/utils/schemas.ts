/**
 * Zod Validation Schemas
 * Centralized request validation schemas for all API endpoints
 */

import { BlockList, isIP } from 'net';
import { z } from 'zod/v4';
import { sortFields, sortOptions } from '../../shared/utils/catalogFilters';
import { replyToSchema } from '../../shared/utils/replies';
import { isReservedUsername } from '../../shared/utils/userModeration';

// ============================================================================
// Base Schemas
// ============================================================================

export const uuidSchema = z
  .uuid('Invalid UUID format')
  .transform((val) => val.toLowerCase());

export const infoHashSchema = z
  .string()
  .regex(
    /^[a-fA-F0-9]{40}$/,
    'Invalid info hash format. Expected 40 hex characters'
  )
  .transform((val) => val.toLowerCase());

export const paginationSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
});

export const passkeySchema = z
  .string()
  .length(40, 'Passkey must be exactly 40 characters')
  .regex(/^[a-f0-9]{40}$/, 'Invalid passkey format');

// ============================================================================
// Auth Schemas (Zero Knowledge Encryption)
// ============================================================================

export const loginSchema = z.object({
  username: z.string().min(1, 'Username is required').max(100),
  challenge: z.string().length(64, 'Invalid challenge'),
  // Base64 of a SHA-256: 44 chars. Optional so pages loaded before the
  // protocol change get a "reload" message instead of a validation error
  verifier: z.string().min(40, 'Invalid verifier').max(100).optional(),
  proof: z.string().optional(),
  // Two-factor: sent on the second submit, once the server asked for it
  // (code of the authenticator, or a recovery code)
  code: z.string().trim().max(32, 'Invalid code').optional(),
  // Honeypot (server/utils/honeypot.ts): hidden, must stay empty
  hpot_field: z.string().max(500).optional(),
});

// Code of the authenticator (6 digits) or a recovery code (XXXX-XXXX-XXXX)
export const twoFactorCodeSchema = z.object({
  code: z.string().trim().min(6, 'Invalid code').max(32, 'Invalid code'),
});

/** Proof of password by a signed-in member (server/utils/passwordProof.ts) */
export const passwordProofSchema = z.object({
  challenge: z.string().length(64, 'Invalid challenge'),
  verifier: z.string().min(40, 'Invalid verifier').max(100),
});

export const registerSchema = z.object({
  username: z
    .string()
    .min(3, 'Username must be at least 3 characters')
    .max(20, 'Username must be at most 20 characters')
    .regex(
      /^[a-zA-Z0-9_-]+$/,
      'Username can only contain letters, numbers, underscores, and hyphens'
    )
    // The setup exception is checked against the database in register.post.
    .refine((name) => !isReservedUsername(name, true), 'This username is reserved'),
  // ZKE fields - server never sees password
  // Base64 of 32 bytes: 44 chars. Bounded: the salt is stored and handed
  // back to anyone asking for a login challenge
  authSalt: z.string().min(40, 'Invalid salt').max(100, 'Invalid salt'),
  authVerifier: z.string().min(40, 'Invalid verifier').max(100, 'Invalid verifier'),
  // Proof of Work
  powChallenge: z.string().length(64, 'Invalid PoW challenge'),
  powNonce: z.string().min(1, 'Invalid PoW nonce').max(32, 'Invalid PoW nonce'),
  powHash: z.string().length(64, 'Invalid PoW hash'),
  // Optional
  inviteCode: z
    .string()
    .transform((val) => (val === '' ? undefined : val))
    .pipe(z.string().length(32).optional())
    .optional(),
  panicPassword: z
    .string()
    .min(12, 'Panic password must be at least 12 characters')
    .max(128)
    .optional(),
  // Honeypot (server/utils/honeypot.ts): hidden, must stay empty
  hpot_field: z.string().max(500).optional(),
}).strict();

// ============================================================================
// Torrent Schemas
// ============================================================================

export const torrentUploadSchema = z.object({
  categoryId: z.uuid('Invalid category ID').optional(),
  description: z.string().max(50000, 'Description too long').optional(),
});

const countFilter = z.coerce.number().int().nonnegative().optional();
const ageFilter = z.coerce.number().min(0).max(36500).optional();
const sizeFilter = z.coerce.number().min(0).max(2 ** 32).optional();
const torrentFilters = z.object({
  categoryId: z.uuid().optional(),
  search: z.string().max(255).optional(),
  pending: z.literal('1').optional(),
  uploader: z.string().trim().max(100).optional(),
  minAge: ageFilter, maxAge: ageFilter,
  minSize: sizeFilter, maxSize: sizeFilter,
  minSeeders: countFilter, maxSeeders: countFilter,
  minLeechers: countFilter, maxLeechers: countFilter,
  minCompleted: countFilter, maxCompleted: countFilter,
});

export const torrentQuerySchema = torrentFilters.extend({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  sortBy: z.enum(sortFields).default('uploaded'),
  order: z.enum(['asc', 'desc']).default('desc'),
});

export const catalogPresetsSchema = z.array(z.object({
  name: z.string().trim().min(1).max(50),
  query: torrentFilters.extend({ sort: z.enum(sortOptions).optional() })
    .transform(query => Object.fromEntries(Object.entries(query).map(([k, v]) => [k, String(v)]))),
})).max(30);

export const torrentCommentSchema = z.object({
  content: z
    .string()
    .trim()
    .min(1, 'Comment cannot be empty')
    .max(5000, 'Comment too long'),
  replyTo: replyToSchema,
});

// ============================================================================
// Admin Schemas
// ============================================================================

export const adminUserRoleSchema = z.object({
  role: z.enum(['user', 'moderator', 'admin']),
});

export const adminBanSchema = z.object({
  reason: z.string().min(1, 'Ban reason is required').max(500),
  duration: z.coerce.number().int().positive().optional(),
});

export const adminCategorySchema = z.object({
  name: z.string().trim().min(1, 'Category name is required').max(100),
  slug: z
    .string()
    .max(100)
    .regex(
      /^[a-z0-9-]+$/,
      'Slug can only contain lowercase letters, numbers, and hyphens'
    )
    .optional(),
  parentId: z.uuid('Invalid parent category ID').nullable().optional(),
  newznabId: z.coerce.number().int().min(1000).max(9999).nullable().optional(),
  description: z.string().max(500).optional(),
  icon: z.string().max(50).optional(),
});

// Where a server-side request must never be sent: this host, the private
// networks around it (Docker, LAN), link-local (cloud metadata) and reserved ranges
const INTERNAL_ADDRESSES = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const) {
  INTERNAL_ADDRESSES.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 127], // unspecified and loopback
  ['64:ff9b::', 96], // NAT64: an IPv4 address in disguise
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  INTERNAL_ADDRESSES.addSubnet(network, prefix, 'ipv6');
}

/**
 * Why the server may not call this URL (chain APIs of the payment settings),
 * or null when it may: https only, and no literal private, loopback or
 * link-local address nor internal host name. Checked when the setting is
 * saved; a public name resolving to a private address is not caught here.
 */
export function outboundUrlProblem(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'not a valid URL';
  }
  if (url.protocol !== 'https:') return 'must start with https://';

  // The URL parser already turned 2130706433 or 0x7f.1 into 127.0.0.1
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  const family = isIP(host);
  if (family !== 0) {
    return INTERNAL_ADDRESSES.check(host, family === 6 ? 'ipv6' : 'ipv4')
      ? 'must not point at a private, loopback or link-local address'
      : null;
  }
  if (!host.includes('.') || /(^|\.)(localhost|local|internal|lan|home\.arpa)$/.test(host)) {
    return 'must not point at an internal host name';
  }
  return null;
}

/** '' (use the default) or a URL the server may call */
export const outboundUrlSchema = z
  .string()
  .trim()
  .max(500)
  .superRefine((value, ctx) => {
    const problem = value === '' ? null : outboundUrlProblem(value);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  });

/** #rrggbb, what the colour pickers of the admin panel send */
export const hexColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Expected a colour like #1a2b3c');

/** Custom roles: `color` ends up in style attributes shown to every member */
export const adminRoleSchema = z.object({
  name: z.string().trim().min(1, 'Role name is required').max(50),
  color: hexColorSchema.optional(),
  canUpload: z.boolean().optional(),
  canInvite: z.boolean().optional(),
  canCreateTopics: z.boolean().optional(),
  canReply: z.boolean().optional(),
  canComment: z.boolean().optional(),
  canCreateBounties: z.boolean().optional(),
  canWatch: z.boolean().optional(),
  canMergeTorrents: z.boolean().optional(),
  minUploads: z.number().int().min(0).max(1000000).optional(),
  minGib: z.number().int().min(0).max(1000000).optional(),
  priority: z.number().int().min(0).max(1000000).optional(),
  canUploadWithoutModeration: z.boolean().optional(),
});

export const adminSettingsSchema = z.object({
  registrationOpen: z.boolean().optional(),
  inviteEnabled: z.boolean().optional(),
  defaultInvites: z.coerce.number().int().min(0).max(100).optional(),
  announceInterval: z.coerce.number().int().positive().max(3600).optional(),
  minAnnounceInterval: z.coerce.number().int().positive().max(1800).optional(),
  maxPeersPerTorrent: z.coerce.number().int().positive().max(1000).optional(),
  peerTTL: z.coerce.number().int().positive().max(86400).optional(),
  minRatio: z.coerce.number().min(0).max(10).optional(),
  starterUpload: z.coerce.number().int().min(0).optional(),
  siteName: z.string().min(1).max(500).optional(),
  siteLogo: z.string().min(1).max(100).optional(),
  siteLogoImage: z
    .string()
    .max(500)
    .regex(/^(\/uploads\/[\w.-]+|https:\/\/\S+)?$/, 'Invalid logo URL')
    .optional()
    .nullable(),
  siteSubtitle: z.string().max(500).optional().nullable(),
  // Lands in a style attribute rendered on the server: a colour, nothing else
  siteNameColor: z
    .string()
    .regex(/^(#[0-9a-fA-F]{6})?$/, 'Expected a colour like #1a2b3c, or nothing')
    .optional()
    .nullable(),
  siteNameBold: z.boolean().optional(),
  // Extended branding
  authTitle: z.string().max(500).optional().nullable(),
  authSubtitle: z.string().max(1000).optional().nullable(),
  footerText: z.string().max(1000).optional().nullable(),
  pageTitleSuffix: z.string().max(100).optional().nullable(),
  welcomeMessage: z.string().max(5000).optional().nullable(),
  siteRules: z.string().max(50000).optional().nullable(),
  announcementEnabled: z.boolean().optional(),
  announcementMessage: z.string().max(500).optional(),
  announcementType: z.enum(['info', 'warning', 'error']).optional(),
  // Homepage content (rich text HTML)
  heroTitle: z.string().max(2000).optional(),
  heroSubtitle: z.string().max(5000).optional(),
  statusBadgeText: z.string().max(100).optional(),
  feature1Title: z.string().max(500).optional(),
  feature1Desc: z.string().max(2000).optional(),
  feature2Title: z.string().max(500).optional(),
  feature2Desc: z.string().max(2000).optional(),
  feature3Title: z.string().max(500).optional(),
  feature3Desc: z.string().max(2000).optional(),
});

// ============================================================================
// Forum Schemas
// ============================================================================

export const forumCategorySchema = z.object({
  name: z.string().trim().min(1, 'Category name is required').max(100),
  slug: z
    .string()
    .min(1, 'Category slug is required')
    .max(100)
    .regex(
      /^[a-z0-9-]+$/,
      'Slug can only contain lowercase letters, numbers, and hyphens'
    ),
  description: z.string().max(500).optional(),
  order: z.coerce.number().int().min(0).default(0),
});

export const forumTopicSchema = z.object({
  title: z.string().min(1, 'Title is required').max(200),
  content: z.string().min(1, 'Content is required').max(50000),
  categoryId: z.uuid('Invalid category ID'),
});

export const forumPostSchema = z.object({
  content: z.string().min(1, 'Content is required').max(50000),
  topicId: z.uuid('Invalid topic ID'),
  replyTo: replyToSchema,
});

export const forumTopicUpdateSchema = z.object({
  isPinned: z.boolean().optional(),
  isLocked: z.boolean().optional(),
});

// ============================================================================
// Tracker Schemas (for announce/scrape validation)
// ============================================================================

export const announceQuerySchema = z.object({
  info_hash: infoHashSchema,
  peer_id: z.string().length(20, 'Peer ID must be 20 characters'),
  port: z.coerce.number().int().min(1).max(65535),
  uploaded: z.coerce.number().int().min(0),
  downloaded: z.coerce.number().int().min(0),
  left: z.coerce.number().int().min(0),
  compact: z.coerce.number().int().optional(),
  no_peer_id: z.coerce.number().int().optional(),
  event: z.enum(['started', 'stopped', 'completed', '']).optional(),
  ip: z.string().optional(),
  numwant: z.coerce.number().int().min(0).max(200).optional(),
  key: z.string().optional(),
  trackerid: z.string().optional(),
});

export const scrapeQuerySchema = z.object({
  info_hash: z.union([infoHashSchema, z.array(infoHashSchema)]).optional(),
});

// ============================================================================
// Utility Functions
// ============================================================================

/**
 * Validate and parse request body with Zod schema
 * Throws HTTP 400 error with validation messages on failure
 */
export async function validateBody<T>(
  event: any,
  schema: z.ZodSchema<T>
): Promise<T> {
  try {
    const body = await readBody(event);
    return schema.parse(body);
  } catch (error) {
    if (error instanceof z.ZodError) {
      const messages = error.issues.map(
        (e: z.ZodIssue) => `${e.path.join('.')}: ${e.message}`
      );
      throw createError({
        statusCode: 400,
        message: messages.join('; '),
      });
    }
    throw error;
  }
}

/**
 * Validate and parse query parameters with Zod schema
 * Throws HTTP 400 error with validation messages on failure
 */
export function validateQuery<T>(event: any, schema: z.ZodSchema<T>): T {
  try {
    const query = getQuery(event);
    return schema.parse(query);
  } catch (error) {
    if (error instanceof z.ZodError) {
      const messages = error.issues.map(
        (e: z.ZodIssue) => `${e.path.join('.')}: ${e.message}`
      );
      throw createError({
        statusCode: 400,
        message: messages.join('; '),
      });
    }
    throw error;
  }
}

/**
 * Validate route parameter with Zod schema
 * Throws HTTP 400 error with validation messages on failure
 */
export function validateParam<T>(
  event: any,
  paramName: string,
  schema: z.ZodSchema<T>
): T {
  try {
    const param = getRouterParam(event, paramName);
    return schema.parse(param);
  } catch (error) {
    if (error instanceof z.ZodError) {
      const messages = error.issues.map((e: z.ZodIssue) => e.message);
      throw createError({
        statusCode: 400,
        message: messages.join('; '),
      });
    }
    throw error;
  }
}
