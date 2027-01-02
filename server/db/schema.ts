import {
  pgTable,
  text,
  timestamp,
  integer,
  bigint,
  boolean,
  date,
  index,
  uniqueIndex,
  type AnyPgColumn,
  customType,
  doublePrecision,
  jsonb,
  uuid,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import type { PartialProfilePrivacy } from '../../shared/utils/profilePrivacy';

// Custom type for bytea (binary data)
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

// Shared by every application replica connected to this site's database.
export const federationCapacity = pgTable('federation_capacity', {
  id: integer('id').primaryKey(),
  policy: jsonb('policy').$type<unknown>().notNull(),
  ledger: jsonb('ledger').$type<unknown>().notNull(),
  usedBytes: bigint('used_bytes',{mode:'number'}).notNull().default(0),
  revision: integer('revision').notNull().default(0),
});

// A pair is identified by its local configuration fingerprint. No federation
// secret or personal announce is stored here.
export const federationLinks = pgTable('federation_links', {
  id: text('id').primaryKey(),
  generation: text('generation').notNull(),
  state: text('state').notNull(),
  exports: jsonb('exports').$type<string[]>().notNull(),
  destination: text('destination'),
  cursor: text('cursor').notNull().default(''),
  auditCursor: text('audit_cursor').notNull().default(''),
  inventoryPage: jsonb('inventory_page').$type<unknown>(),
  journalCursor: text('journal_cursor').notNull().default(''),
  leaseToken: text('lease_token'),
  leaseUntil: timestamp('lease_until'),
  nextCheckAt: timestamp('next_check_at'),
  retryAt: timestamp('retry_at'),
  failureCount: integer('failure_count').notNull().default(0),
  failureKind: text('failure_kind'),
  appliedPages: integer('applied_pages').notNull().default(0),
  remoteEpoch: text('remote_epoch'),
  canaryUntil: timestamp('canary_until'),
  syncedAt: timestamp('synced_at'),
  scanAt: timestamp('scan_at'),
  receivedBytes: bigint('received_bytes',{mode:'number'}).notNull().default(0),
  sentBytes: bigint('sent_bytes',{mode:'number'}).notNull().default(0),
  failedAt: timestamp('failed_at'),
  skipped: integer('skipped').notNull().default(0),
});

// A consumed remote code leaves only its id and expiry until the replay window closes.
export const federationInvitations = pgTable('federation_invitations', {
  id: text('id').primaryKey(),
  expiresAt: timestamp('expires_at').notNull(),
  sealed: text('sealed'),
});

export const federationCredentials = pgTable('federation_credentials', {
  linkId: text('link_id').primaryKey(),
  channel: text('channel').notNull().unique(),
  sealed: text('sealed').notNull(),
});

// One compacted publication per partner and info hash. Withdrawal survives
// deletion of the local torrent. No payload or category is duplicated here.
export const federationOutbox = pgTable('federation_outbox', {
  linkId: text('link_id').notNull(),
  infoHash: text('info_hash').notNull(),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(sql`1`),
  epoch: text('epoch').notNull(),
  offered: boolean('offered').notNull(),
}, table => [
  uniqueIndex('federation_offer_key').on(table.linkId, table.infoHash),
  index('federation_offer_hash').on(table.infoHash),
]);

// One signing identity across all HA workers. A grant never contains a torrent
// body or user data. The signed decision fixes both successor slots together.
export const successionIdentity = pgTable('succession_identity', {
  id: integer('id').primaryKey(),
  publicKey: text('public_key').notNull(),
  sealed: text('sealed').notNull(),
});

export const successionCases = pgTable('succession_cases', {
  id: text('id').primaryKey(),
  mandate: text('mandate').notNull(),
  custodyLink: text('custody_link'),
  incidentAt: timestamp('incident_at'),
  decision: text('decision'),
  evidence: text('evidence'),
  withdrawal: text('withdrawal'),
});

// Two independent channels per origin mandate. Last success is historical,
// whereas only current, verified receipts count towards publication.
export const federationWatches = pgTable('federation_watches', {
  id: text('id').primaryKey(),
  caseId: text('case_id').notNull(),
  linkId: text('link_id').notNull(),
  slot: integer('slot').notNull(),
  operator: text('operator').notNull(),
  zone: text('zone').notNull(),
  due: timestamp('due').notNull(),
  checked: timestamp('checked'),
  generation: text('generation'),
  receipt: text('receipt'),
}, table => [
  uniqueIndex('watch_slot').on(table.caseId,table.slot),
  index('watch_due').on(table.linkId,table.due),
]);

export const federationCoverage = pgTable('federation_coverage', {
  id: text('id').primaryKey(),
  caseId: text('case_id').notNull(),
  hash: text('hash').notNull(),
  revision: text('revision').notNull(),
  created: timestamp('created').notNull(),
  confirmed: timestamp('confirmed'),
  validUntil: timestamp('valid_until'),
  diagnosis: text('diagnosis').notNull().default('waiting'),
  mandateUntil: timestamp('mandate_until'),
  copies: integer('copies').notNull().default(0),
  closed: boolean('closed').notNull().default(false),
}, table => [
  index('coverage_history').on(table.hash,table.confirmed),
  index('coverage_case').on(table.caseId),
  index('coverage_page').on(table.hash,table.caseId),
]);

// Sealed pre-publication deposits are never catalogue sources.
export const federationVault = pgTable('federation_vault', {
  id: text('id').primaryKey(),
  mandate: text('mandate').notNull(),
  custodyLink: text('custody_link'),
  packet: text('packet'),
  torrentId: text('torrent_id'),
  released: timestamp('released'),
  withdrawal: text('withdrawal'),
});

export const successionSeats = pgTable('succession_seats', {
  origin: text('origin').primaryKey(),
  targets: text('targets').notNull(),
});

export const federationSources = pgTable('federation_sources', {
  id: text('id').primaryKey(),
  linkId: text('link_id').notNull(),
  infoHash: text('info_hash').notNull(),
  torrentId: text('torrent_id').notNull(),
  offerEpoch: text('offer_epoch'),
  available: boolean('available').notNull().default(true),
}, table => [
  uniqueIndex('federation_link_hash').on(table.linkId, table.infoHash),
  index('federation_torrent').on(table.torrentId),
  index('federation_hash').on(table.infoHash),
]);

// ============================================================================
// Users
// ============================================================================
export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(), // UUID
    username: text('username').notNull().unique(),
    // ZKE fields - server never sees password
    authSalt: text('auth_salt'), // Client-generated salt (base64) - nullable for migration
    authVerifier: text('auth_verifier'), // Derived verifier (base64) - nullable for migration
    passkey: text('passkey').notNull().unique(), // For private tracker auth
    // Torznab key for Prowlarr & co, rotated without touching the passkey
    apiKey: text('api_key').unique(),
    isAdmin: boolean('is_admin').default(false).notNull(),
    isModerator: boolean('is_moderator').default(false).notNull(),
    isBanned: boolean('is_banned').default(false).notNull(),
    // Paid registration: locked until the sign-up payment is confirmed on-chain
    // UTC milliseconds. Null for accounts created outside pre-registration.
    reservedUntil: bigint('reserved_until', { mode: 'number' }),
    paymentPending: boolean('payment_pending').default(false).notNull(),
    // Multi-account guard: held while sharing an IP with another account,
    // until staff approve an appeal (then exempt from the check)
    ipHold: boolean('ip_hold').default(false).notNull(),
    ipExempt: boolean('ip_exempt').default(false).notNull(),
    // Bumped to revoke every sealed session cookie issued before (ban, sign out everywhere)
    sessionVersion: integer('session_version').default(0).notNull(),
    // Two-factor authentication (server/utils/totp.ts). The secret (base32) is
    // written at setup and only counts once a first code confirmed it: until
    // then totp_enabled stays false and the password alone signs in
    totpSecret: text('totp_secret'),
    totpEnabled: boolean('totp_enabled').default(false).notNull(),
    // Last 30 second step a code was accepted for: a code never works twice
    totpLastStep: integer('totp_last_step').default(0).notNull(),
    // SHA-256 of the unused recovery codes: one is removed when it is used
    totpRecoveryCodes: text('totp_recovery_codes').array().default(sql`'{}'::text[]`).notNull(),
    roleId: text('role_id'),
    roleManual: boolean('role_manual').default(false).notNull(),
    // Role received at sign-up (#387): automatic rules fall back to it
    defaultRoleId: text('default_role_id'),
    lastIp: text('last_ip'),
    // Address whose IP ban this account's ban created: unban uses it after
    // last_ip is cleared under STORE_LAST_LOGIN_IP=false
    bannedIp: text('banned_ip'),
    uploaded: bigint('uploaded', { mode: 'number' }).default(0).notNull(),
    downloaded: bigint('downloaded', { mode: 'number' }).default(0).notNull(),
    invitesRemaining: integer('invites_remaining').default(0).notNull(),
    panicPasswordHash: text('panic_password_hash'), // Only set for first admin
    // Bonus points & profile (issue #48)
    bonusPoints: doublePrecision('bonus_points').default(0).notNull(),
    // Personal freeleech tokens (server/utils/freeleechTokens.ts)
    freeleechTokens: integer('freeleech_tokens').default(0).notNull(),
    avatarUrl: text('avatar_url'),
    canUseGifAvatar: boolean('can_use_gif_avatar').default(false).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    lastSeen: timestamp('last_seen').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('users_passkey_idx').on(table.passkey),
    // Multi-account guard: accounts seen on the same IP
    index('users_last_ip_idx').on(table.lastIp),
  ]
);

// ============================================================================
// Banned IPs
// ============================================================================
export const bannedIps = pgTable('banned_ips', {
  ip: text('ip').primaryKey(),
  reason: text('reason'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// ============================================================================
// IP appeals (multi-account guard: a held account explains a shared IP)
// ============================================================================
export const ipAppeals = pgTable(
  'ip_appeals',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    message: text('message').notNull(),
    status: text('status').default('pending').notNull(), // pending | approved | rejected
    staffNote: text('staff_note'),
    reviewedBy: text('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('ip_appeals_user_idx').on(table.userId, table.createdAt)]
);

// ============================================================================
// IP hold peers (accounts seen on the address when a hold was placed)
// Keeps the shared-IP context in moderation after users.last_ip is cleared
// ============================================================================
export const ipHoldPeers = pgTable(
  'ip_hold_peers',
  {
    heldUserId: text('held_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    peerUserId: text('peer_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('ip_hold_peers_pk').on(table.heldUserId, table.peerUserId),
    index('ip_hold_peers_peer_idx').on(table.peerUserId),
  ]
);

// ============================================================================
// Roles (Flexible permission management)
// ============================================================================
export const roles = pgTable('roles', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  color: text('color').default('#6b7280').notNull(),
  canUpload: boolean('can_upload').default(true).notNull(),
  canInvite: boolean('can_invite').default(true).notNull(),
  canCreateTopics: boolean('can_create_topics').default(true).notNull(),
  canReply: boolean('can_reply').default(true).notNull(),
  canComment: boolean('can_comment').default(true).notNull(),
  canCreateBounties: boolean('can_create_bounties').default(true).notNull(),
  canWatch: boolean('can_watch').default(true).notNull(),
  canMergeTorrents: boolean('can_merge_torrents').default(false).notNull(),
  minUploads: integer('min_uploads').default(0).notNull(),
  minGib: integer('min_gib').default(0).notNull(),
  priority: integer('priority').default(0).notNull(),
  canUploadWithoutModeration: boolean('can_upload_without_moderation')
    .default(false)
    .notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// ============================================================================
// Categories (with subcategories support via parentId)
// ============================================================================
export const categories = pgTable(
  'categories',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    parentId: text('parent_id'),
    newznabId: integer('newznab_id'), // Newznab/Torznab category ID for *arr integration
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('categories_parent_idx').on(table.parentId)]
);

// ============================================================================
// Peer discovery pilot
// ============================================================================
export const federationPeerScopes = pgTable('federation_peer_scopes', {
  id: text('id').primaryKey(),
  linkId: text('link_id').notNull().references(()=>federationLinks.id,{onDelete:'cascade'}),
  generation: text('generation').notNull(),
  categoryId: text('category_id').notNull().references(()=>categories.id,{onDelete:'cascade'}),
}, table=>[uniqueIndex('peer_scope_pair').on(table.linkId,table.categoryId)]);

export const federationPeerChoices = pgTable('federation_peer_choices', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}),
  scopeId: text('scope_id').notNull().references(()=>federationPeerScopes.id,{onDelete:'cascade'}),
  notice: integer('notice').notNull(),
  acceptedAt: timestamp('accepted_at').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
}, table=>[
  uniqueIndex('peer_choice_pair').on(table.userId,table.scopeId),
  index('peer_choice_scope').on(table.scopeId),
  index('peer_choice_expiry').on(table.expiresAt),
]);

// Torrents
export const torrents = pgTable(
  'torrents',
  {
    id: text('id').primaryKey(), // UUID
    infoHash: text('info_hash').notNull().unique(), // 40-char hex
    name: text('name').notNull(),
    size: bigint('size', { mode: 'number' }).notNull(), // Bytes
    description: text('description'), // Rich text/Markdown description
    storageHold: text('storage_hold'),
    torrentData: bytea('torrent_data'), // Raw .torrent file for download
    uploaderId: text('uploader_id').references(() => users.id),
    categoryId: text('category_id').references(() => categories.id),
    isActive: boolean('is_active').default(true).notNull(),
    isApproved: boolean('is_approved').default(false).notNull(),
    versionGroup: text('version_group'),
    // Id of the main release this one is merged under, itself included (#405)
    mergeGroup: text('merge_group'),
    // External media database IDs (Sonarr/Radarr matching, issue #47)
    imdbId: text('imdb_id'), // e.g. tt0133093
    tmdbId: integer('tmdb_id'),
    tvdbId: integer('tvdb_id'),
    // Roles allowed to download the .torrent; empty means everyone (#380)
    downloadRoleIds: text('download_role_ids').array().default(sql`'{}'::text[]`).notNull(),
    // Upload name of the poster (poster-<hex>.webp), issue #168
    poster: text('poster'),
    banner: text('banner'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    // Set when a pending torrent is approved, empty when published on upload
    approvedAt: timestamp('approved_at'),
  },
  (table) => [
    uniqueIndex('torrents_info_hash_idx').on(table.infoHash),
    index('torrents_poster_idx').on(table.poster),
    index('torrents_banner_idx').on(table.banner),
    index('torrents_version_group_idx').on(table.versionGroup),
    index('torrents_merge_group_idx').on(table.mergeGroup).where(sql`${table.mergeGroup} is not null`),
    index('torrents_imdb_idx').on(table.imdbId),
    index('torrents_tmdb_idx').on(table.tmdbId),
    index('torrents_tvdb_idx').on(table.tvdbId),
    index('torrents_uploader_idx').on(table.uploaderId),
    // Lists and Torznab sort by date with a LIMIT
    index('torrents_created_idx').on(table.createdAt),
    index('torrents_uploader_approved_idx').on(table.uploaderId, table.isApproved),
    index('torrents_category_idx').on(table.categoryId),
    index('torrents_name_trgm_idx').using(
      'gist',
      sql`${table.name} gist_trgm_ops`
    ),
  ]
);

/**
 * A member or staff member explicitly left this artwork slot empty. The
 * background enrichment worker must not fill it again until somebody resumes
 * enrichment for the same torrent and slot.
 */
export const torrentArtworkHolds = pgTable(
  'torrent_artwork_holds',
  {
    torrentId: text('torrent_id').notNull().references(() => torrents.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull().$type<'poster' | 'banner'>(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    revision: uuid('revision').defaultRandom().notNull(),
  },
  table => [
    uniqueIndex('torrent_artwork_holds_pk').on(table.torrentId, table.kind),
  ],
);

/**
 * Durable hourly artwork budget. Redis coordinates the short worker lease,
 * while this ledger keeps the administrator's quota intact when cache entries
 * are evicted or a process restarts.
 */
export const artworkEnrichmentBudgetReservations = pgTable(
  'artwork_enrichment_budget_reservations',
  {
    windowStart: bigint('window_start', { mode: 'number' }).notNull(),
    torrentId: text('torrent_id').notNull(),
    position: bigint('position', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  table => [
    uniqueIndex('artwork_enrichment_budget_reservations_pk').on(table.windowStart, table.torrentId),
    uniqueIndex('artwork_enrichment_budget_reservations_position').on(table.windowStart, table.position),
  ],
);

// ============================================================================
// Torrent Stats (Aggregated, updated periodically from Redis)
// ============================================================================
export const sourceWatch = pgTable('source_watch', {
  torrentId: text('torrent_id').primaryKey().references(() => torrents.id, { onDelete: 'cascade' }),
  measured: bigint('measured', { mode: 'number' }).notNull(),
  history: text('history').notNull(),
  alert: boolean('alert').notNull(),
  lastSeen: bigint('last_seen', { mode: 'number' }),
  completed: integer('completed').notNull(),
  lastCompletion: bigint('last_completion', { mode: 'number' }),
  callUntil: bigint('call_until', { mode: 'number' }),
}, table => [index('watch_calls').on(table.callUntil).where(sql`${table.callUntil} is not null`)]);

export const torrentStats = pgTable('torrent_stats', {
  infoHash: text('info_hash')
    .primaryKey()
    .references(() => torrents.infoHash, { onDelete: 'cascade' }),
  seeders: integer('seeders').default(0).notNull(),
  leechers: integer('leechers').default(0).notNull(),
  completed: integer('completed').default(0).notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// ============================================================================
// Announce Log (For tracking/debugging, optional)
// ============================================================================
export const announceLog = pgTable(
  'announce_log',
  {
    id: text('id').primaryKey(),
    infoHash: text('info_hash').notNull(),
    peerId: text('peer_id').notNull(),
    event: text('event'), // started, stopped, completed, or null
    ipHash: text('ip_hash').notNull(), // SHA256 hash of IP (privacy)
    port: integer('port').notNull(),
    uploaded: bigint('uploaded', { mode: 'number' }).default(0).notNull(),
    downloaded: bigint('downloaded', { mode: 'number' }).default(0).notNull(),
    left: bigint('left', { mode: 'number' }).default(0).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('announce_log_info_hash_idx').on(table.infoHash),
    index('announce_log_created_at_idx').on(table.createdAt),
  ]
);

// ============================================================================
// Forum
// ============================================================================
export const forumCategories = pgTable('forum_categories', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description'),
  order: integer('order').default(0).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const forumTopics = pgTable(
  'forum_topics',
  {
    id: text('id').primaryKey(),
    categoryId: text('category_id')
      .notNull()
      .references(() => forumCategories.id, { onDelete: 'cascade' }),
    authorId: text('author_id')
      .notNull()
      .references(() => users.id),
    title: text('title').notNull(),
    isPinned: boolean('is_pinned').default(false).notNull(),
    isLocked: boolean('is_locked').default(false).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    // "Latest on the forum" (home page): newest first with a LIMIT. Without
    // it every topic was read and sorted on each visit (79 ms at 20,000 topics)
    index('forum_topics_updated_idx').on(table.updatedAt),
    // Topics of a category, pinned first
    index('forum_topics_category_idx').on(table.categoryId, table.isPinned, table.updatedAt),
  ]
);

export const forumPosts = pgTable(
  'forum_posts',
  {
    id: text('id').primaryKey(),
    topicId: text('topic_id')
      .notNull()
      .references(() => forumTopics.id, { onDelete: 'cascade' }),
    authorId: text('author_id')
      .notNull()
      .references(() => users.id),
    content: text('content').notNull(),
    // The post this one answers, in the same topic
    replyTo: text('reply_to').references((): AnyPgColumn => forumPosts.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  // Posts of a topic in order, their count, the last post of each topic
  (table) => [index('forum_posts_reply_idx').on(table.replyTo).where(sql`${table.replyTo} is not null`), index('forum_posts_topic_idx').on(table.topicId, table.createdAt), index('forum_posts_author_idx').on(table.authorId)]
);

// ============================================================================
// Torrent thanks and comments
// ============================================================================
export const torrentThanks = pgTable(
  'torrent_thanks',
  {
    torrentId: text('torrent_id').notNull().references(() => torrents.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  },
  (table) => [
    uniqueIndex('torrent_thanks_pk').on(table.torrentId, table.userId),
    index('torrent_thanks_user_idx').on(table.userId),
  ]
);

export const torrentComments = pgTable(
  'torrent_comments',
  {
    id: text('id').primaryKey(),
    torrentId: text('torrent_id')
      .notNull()
      .references(() => torrents.id, { onDelete: 'cascade' }),
    authorId: text('author_id')
      .notNull()
      .references(() => users.id),
    content: text('content').notNull(),
    // The comment this one answers, on the same torrent
    replyTo: text('reply_to').references((): AnyPgColumn => torrentComments.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  // Comments of a torrent, in order
  (table) => [index('torrent_comments_reply_idx').on(table.replyTo).where(sql`${table.replyTo} is not null`), index('torrent_comments_author_idx').on(table.authorId), index('torrent_comments_torrent_idx').on(table.torrentId, table.createdAt)]
);

// ============================================================================
// Relations
// ============================================================================
export const usersRelations = relations(users, ({ one, many }) => ({
  role: one(roles, {
    fields: [users.roleId],
    references: [roles.id],
  }),
  torrents: many(torrents),
  forumTopics: many(forumTopics),
  forumPosts: many(forumPosts),
  torrentComments: many(torrentComments),
  hnrTracking: many(hnrTracking),
  invitesCreated: many(invitations, { relationName: 'invitesCreated' }),
  reportsCreated: many(reports, { relationName: 'reportsCreated' }),
}));

export const rolesRelations = relations(roles, ({ many }) => ({
  users: many(users),
}));

export const categoriesRelations = relations(categories, ({ one, many }) => ({
  torrents: many(torrents),
  parent: one(categories, {
    fields: [categories.parentId],
    references: [categories.id],
    relationName: 'subcategories',
  }),
  subcategories: many(categories, { relationName: 'subcategories' }),
}));

export const forumCategoriesRelations = relations(
  forumCategories,
  ({ many }) => ({
    topics: many(forumTopics),
  })
);

export const forumTopicsRelations = relations(forumTopics, ({ one, many }) => ({
  category: one(forumCategories, {
    fields: [forumTopics.categoryId],
    references: [forumCategories.id],
  }),
  author: one(users, {
    fields: [forumTopics.authorId],
    references: [users.id],
  }),
  posts: many(forumPosts),
}));

export const forumPostsRelations = relations(forumPosts, ({ one }) => ({
  topic: one(forumTopics, {
    fields: [forumPosts.topicId],
    references: [forumTopics.id],
  }),
  author: one(users, {
    fields: [forumPosts.authorId],
    references: [users.id],
  }),
}));

export const torrentCommentsRelations = relations(
  torrentComments,
  ({ one }) => ({
    torrent: one(torrents, {
      fields: [torrentComments.torrentId],
      references: [torrents.id],
    }),
    author: one(users, {
      fields: [torrentComments.authorId],
      references: [users.id],
    }),
  })
);

export const torrentsRelations = relations(torrents, ({ one, many }) => ({
  uploader: one(users, {
    fields: [torrents.uploaderId],
    references: [users.id],
  }),
  category: one(categories, {
    fields: [torrents.categoryId],
    references: [categories.id],
  }),
  stats: one(torrentStats, {
    fields: [torrents.infoHash],
    references: [torrentStats.infoHash],
  }),
  comments: many(torrentComments),
  torrentTags: many(torrentTags),
}));

// ============================================================================
// Settings (Key-Value store for tracker configuration)
// ============================================================================
export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const mcpOAuthRecords = pgTable('mcp_oauth_records', {
  key: text('key').primaryKey(),
  model: text('model').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  grantId: text('grant_id'),
  sessionUid: text('session_uid'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
}, table => [
  index('mcp_oauth_records_grant_idx').on(table.grantId),
  index('mcp_oauth_records_session_idx').on(table.sessionUid),
  index('mcp_oauth_records_expiry_idx').on(table.expiresAt),
]);

export const mcpConnections = pgTable('mcp_connections', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  clientId: text('client_id').notNull(),
  surface: text('surface').$type<'rest' | 'mcp'>().default('mcp').notNull(),
  scopes: jsonb('scopes').$type<string[]>().notNull(),
  sessionVersion: integer('session_version').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
}, table => [index('mcp_connections_owner_idx').on(table.userId, table.expiresAt)]);

/** Administrator-held MCP suspension. The user keeps their account and can
 * still use the site. MCP checks this row before every tool call. */
export const mcpBlockedAccounts = pgTable('mcp_blocked_accounts', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  blockedAt: timestamp('blocked_at', { withTimezone: true }).defaultNow().notNull(),
  blockedBy: text('blocked_by').references(() => users.id, { onDelete: 'set null' }),
});

/** Per-account API activity retained for thirty days. It deliberately stores
 * counters only, never request arguments, tokens, addresses or responses. */
export const mcpActivityStats = pgTable('mcp_activity_stats', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  requests: integer('requests').notNull().default(0),
  reads: integer('reads').notNull().default(0),
  writes: integer('writes').notNull().default(0),
  errors: integer('errors').notNull().default(0),
  limited: integer('limited').notNull().default(0),
  durationTotalMs: bigint('duration_total_ms', { mode: 'number' }).notNull().default(0),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [index('mcp_activity_stats_last_used_idx').on(table.lastUsedAt)]);

/** Bounded global diagnostic journal. Each entry expires after seven days. */
export const mcpActivityLogs = pgTable('mcp_activity_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  clientId: text('client_id').notNull(),
  surface: text('surface').$type<'rest' | 'mcp'>().notNull(),
  kind: text('kind').$type<'read' | 'write' | 'other'>().notNull(),
  outcome: text('outcome').$type<'ok' | 'error' | 'limited'>().notNull(),
  tool: text('tool'),
  durationMs: integer('duration_ms').notNull(),
}, table => [index('mcp_activity_logs_at_idx').on(table.at, table.id)]);

// ============================================================================
// Panic State (Emergency database encryption status)
// ============================================================================
export const panicState = pgTable('panic_state', {
  id: text('id').primaryKey().default('singleton'), // Always one row
  isEncrypted: boolean('is_encrypted').default(false).notNull(),
  encryptedAt: timestamp('encrypted_at'),
  encryptionSalt: text('encryption_salt'), // For key derivation (base64)
  encryptionIv: text('encryption_iv'), // AES-GCM IV (base64)
  // Remote trigger only (server/utils/panicEnvelope.ts): the random data key
  // sealed with the public key, and the private key encrypted under the panic
  // password (its salt is encryptionSalt). Null: the key is derived from the
  // panic password and encryptionSalt.
  sealedKey: text('sealed_key'),
  sealedPrivateKey: text('sealed_private_key'),
});

// Armed remote panic trigger (one row). Nothing here decrypts anything: a
// token hash, a public key, and a private key only the panic password opens.
// A trigger consumes the row.
export const panicRemote = pgTable('panic_remote', {
  id: text('id').primaryKey().default('singleton'), // Always one row
  tokenHash: text('token_hash').notNull(), // SHA-256 of the link's token (hex)
  publicKey: text('public_key').notNull(), // X25519, SPKI DER (base64)
  sealedPrivateKey: text('sealed_private_key').notNull(), // iv:ct:tag
  salt: text('salt').notNull(), // scrypt salt of the private key's key (base64)
  armedAt: timestamp('armed_at').defaultNow().notNull(),
});

// ============================================================================
// Tags (Flexible labels for torrents: resolution, codec, source, etc.)
// ============================================================================
export const tags = pgTable('tags', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  slug: text('slug').notNull().unique(),
  color: text('color').default('#6b7280').notNull(), // Tailwind gray-500 default
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const torrentTags = pgTable(
  'torrent_tags',
  {
    torrentId: text('torrent_id')
      .notNull()
      .references(() => torrents.id, { onDelete: 'cascade' }),
    tagId: text('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('torrent_tags_torrent_idx').on(table.torrentId),
    index('torrent_tags_tag_idx').on(table.tagId),
  ]
);

// ============================================================================
// Hit and Run Tracking
// ============================================================================
export const hnrTracking = pgTable(
  'hnr_tracking',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    torrentId: text('torrent_id')
      .notNull()
      .references(() => torrents.id, { onDelete: 'cascade' }),
    downloadedAt: timestamp('downloaded_at').defaultNow().notNull(),
    seedTime: integer('seed_time').default(0).notNull(), // Seconds seeded
    requiredSeedTime: integer('required_seed_time').default(86400).notNull(), // 24h default
    isHnr: boolean('is_hnr').default(false).notNull(),
    isExempt: boolean('is_exempt').default(false).notNull(), // Manual exemption
    completedAt: timestamp('completed_at'), // When requirement was met
  },
  (table) => [
    index('hnr_user_idx').on(table.userId),
    index('hnr_torrent_idx').on(table.torrentId),
    index('hnr_status_idx').on(table.isHnr),
    uniqueIndex('hnr_user_torrent_idx').on(table.userId, table.torrentId),
  ]
);

// ============================================================================
// Invitations
// ============================================================================
export const invitations = pgTable(
  'invitations',
  {
    id: text('id').primaryKey(),
    code: text('code').notNull().unique(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    usedBy: text('used_by').references(() => users.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    usedAt: timestamp('used_at'),
    expiresAt: timestamp('expires_at'), // Optional expiration
  },
  (table) => [
    index('invitations_created_by_idx').on(table.createdBy),
    index('invitations_code_idx').on(table.code),
  ]
);

// ============================================================================
// Registration payments (paid sign-up, shared/utils/paidRegistration.ts)
// ============================================================================
export const registrationPayments = pgTable(
  'registration_payments',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    currency: text('currency').notNull(), // btc | xmr | sol | xno
    // Where to pay: unique per invoice for BTC/XMR, the shop address for SOL/XNO
    address: text('address').notNull(),
    btcIndex: integer('btc_index'), // BIP84 receive index
    xmrIndex: integer('xmr_index'), // Subaddress index (account 0)
    solReference: text('sol_reference'), // Solana Pay reference key
    // Amounts in the smallest unit (satoshi, piconero, lamport, raw) as decimal text
    amount: text('amount').notNull(),
    received: text('received').default('0').notNull(),
    unconfirmed: text('unconfirmed').default('0').notNull(),
    status: text('status').default('pending').notNull(), // pending | confirming | paid | cancelled
    txids: text('txids').array().default(sql`ARRAY[]::text[]`).notNull(),
    approvedBy: text('approved_by'), // Admin who unlocked the account by hand
    createdAt: timestamp('created_at').defaultNow().notNull(),
    checkedAt: timestamp('checked_at'),
    paidAt: timestamp('paid_at'),
  },
  (table) => [
    index('registration_payments_user_idx').on(table.userId),
    index('registration_payments_status_idx').on(table.status),
    uniqueIndex('registration_payments_btc_idx').on(table.btcIndex),
    // Not unique: a wallet restored from scratch numbers subaddresses again
    index('registration_payments_xmr_idx').on(table.xmrIndex),
    uniqueIndex('registration_payments_sol_idx').on(table.solReference),
    // One open invoice per account and coin (created by migration 0022, which
    // first closes the duplicates parallel requests could leave)
    uniqueIndex('registration_payments_open_idx')
      .on(table.userId, table.currency)
      .where(sql`${table.status} in ('pending', 'confirming')`),
  ]
);

// ============================================================================
// Reports
// ============================================================================
export const reports = pgTable(
  'reports',
  {
    id: text('id').primaryKey(),
    reporterId: text('reporter_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    targetType: text('target_type').notNull(), // 'torrent' | 'user' | 'post' | 'comment'
    targetId: text('target_id').notNull(),
    reason: text('reason').notNull(),
    details: text('details'), // Additional context
    status: text('status').default('pending').notNull(), // pending | resolved | dismissed
    resolvedBy: text('resolved_by').references(() => users.id),
    resolvedAt: timestamp('resolved_at'),
    resolution: text('resolution'), // Action taken
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('reports_reporter_idx').on(table.reporterId),
    index('reports_target_idx').on(table.targetType, table.targetId),
    index('reports_status_idx').on(table.status),
  ]
);

// ============================================================================
// Site Stats (Historical data for charts)
// ============================================================================
export const siteStats = pgTable(
  'site_stats',
  {
    id: text('id').primaryKey(),
    usersCount: integer('users_count').notNull(),
    torrentsCount: integer('torrents_count').notNull(),
    peersCount: integer('peers_count').notNull(),
    seedersCount: integer('seeders_count').notNull(),
    redisMemoryUsage: bigint('redis_memory_usage', {
      mode: 'number',
    }).notNull(),
    dbSize: bigint('db_size', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('site_stats_created_at_idx').on(table.createdAt)]
);

// ============================================================================
// Relations for new tables
// ============================================================================
export const tagsRelations = relations(tags, ({ many }) => ({
  torrentTags: many(torrentTags),
}));

export const torrentTagsRelations = relations(torrentTags, ({ one }) => ({
  torrent: one(torrents, {
    fields: [torrentTags.torrentId],
    references: [torrents.id],
  }),
  tag: one(tags, {
    fields: [torrentTags.tagId],
    references: [tags.id],
  }),
}));

export const hnrTrackingRelations = relations(hnrTracking, ({ one }) => ({
  user: one(users, {
    fields: [hnrTracking.userId],
    references: [users.id],
  }),
  torrent: one(torrents, {
    fields: [hnrTracking.torrentId],
    references: [torrents.id],
  }),
}));

export const invitationsRelations = relations(invitations, ({ one }) => ({
  creator: one(users, {
    fields: [invitations.createdBy],
    references: [users.id],
    relationName: 'invitesCreated',
  }),
  usedByUser: one(users, {
    fields: [invitations.usedBy],
    references: [users.id],
    relationName: 'inviteUsed',
  }),
}));

export const reportsRelations = relations(reports, ({ one }) => ({
  reporter: one(users, {
    fields: [reports.reporterId],
    references: [users.id],
    relationName: 'reportsCreated',
  }),
  resolver: one(users, {
    fields: [reports.resolvedBy],
    references: [users.id],
    relationName: 'reportsResolved',
  }),
}));

// ============================================================================
// Types
// ============================================================================
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Role = typeof roles.$inferSelect;
export type NewRole = typeof roles.$inferInsert;
export type BannedIp = typeof bannedIps.$inferSelect;
export type NewBannedIp = typeof bannedIps.$inferInsert;
export type Category = typeof categories.$inferSelect;
export type NewCategory = typeof categories.$inferInsert;
export type Torrent = typeof torrents.$inferSelect;
export type NewTorrent = typeof torrents.$inferInsert;
export type TorrentStats = typeof torrentStats.$inferSelect;
export type AnnounceLogEntry = typeof announceLog.$inferSelect;
export type Setting = typeof settings.$inferSelect;

export type ForumCategory = typeof forumCategories.$inferSelect;
export type NewForumCategory = typeof forumCategories.$inferInsert;
export type ForumTopic = typeof forumTopics.$inferSelect;
export type NewForumTopic = typeof forumTopics.$inferInsert;
export type ForumPost = typeof forumPosts.$inferSelect;
export type NewForumPost = typeof forumPosts.$inferInsert;

export type TorrentComment = typeof torrentComments.$inferSelect;
export type NewTorrentComment = typeof torrentComments.$inferInsert;

export type Tag = typeof tags.$inferSelect;
export type NewTag = typeof tags.$inferInsert;
export type TorrentTag = typeof torrentTags.$inferSelect;
export type NewTorrentTag = typeof torrentTags.$inferInsert;

export type HnrTracking = typeof hnrTracking.$inferSelect;
export type NewHnrTracking = typeof hnrTracking.$inferInsert;

// ============================================================================
// Bonus points, shop & bounties (issue #48)
// ============================================================================

/**
 * Ledger of every non-seeding bonus point movement (seeding accrues on each
 * announce and is not logged row by row).
 */
export const bonusTransactions = pgTable(
  'bonus_transactions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    amount: doublePrecision('amount').notNull(), // Positive = credit
    type: text('type').notNull(), // upload | purchase | bounty_* | donation_* | admin
    description: text('description'),
    refId: text('ref_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('bonus_tx_user_idx').on(table.userId, table.createdAt)]
);

/** Ledger of every freeleech token movement */
export const freeleechTokenTransactions = pgTable(
  'freeleech_token_transactions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    amount: integer('amount').notNull(), // Positive = received
    type: text('type').notNull(), // admin | quest_reward | streak_milestone | purchase | use
    description: text('description'),
    refId: text('ref_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('freeleech_token_tx_user_idx').on(table.userId, table.createdAt)]
);

/**
 * Torrents a member spent a token on. The tracker reads the rows still running
 * and does not count what that member downloads there (tracker/src/lookups.rs).
 */
export const freeleechTokenUses = pgTable(
  'freeleech_token_uses',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    torrentId: text('torrent_id')
      .notNull()
      .references(() => torrents.id, { onDelete: 'cascade' }),
    expiresAt: bigint('expires_at', { mode: 'number' }).notNull(), // UTC milliseconds
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('freeleech_token_uses_pk').on(table.userId, table.torrentId),
    index('freeleech_token_uses_torrent_idx').on(table.torrentId),
  ]
);

/**
 * Admin corrections of a member's uploaded/downloaded totals, with who and why.
 * Deltas are the amounts actually applied (totals never go below 0).
 */
export const statAdjustments = pgTable(
  'stat_adjustments',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    adminId: text('admin_id').references(() => users.id, { onDelete: 'set null' }),
    uploadedDelta: bigint('uploaded_delta', { mode: 'number' }).notNull(),
    downloadedDelta: bigint('downloaded_delta', { mode: 'number' }).notNull(),
    reason: text('reason').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('stat_adjustments_user_idx').on(table.userId, table.createdAt)]
);

/**
 * Audit trail of admin and moderator actions (server/utils/adminLog.ts).
 * `summary` and `metadata` never hold a secret, and panic mode encrypts both.
 */
export const adminActions = pgTable(
  'admin_actions',
  {
    id: text('id').primaryKey(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    // Null: no session (panic restore), or the account was removed since
    actorId: text('actor_id').references(() => users.id, { onDelete: 'set null' }),
    actorRole: text('actor_role').notNull(), // admin | moderator | member | anonymous
    action: text('action').notNull(), // Dotted code: user.ban, settings.payments.update
    targetType: text('target_type'),
    targetId: text('target_id'),
    summary: text('summary').notNull(),
    ipHash: text('ip_hash'), // hashIP(): comparable within one day only
    // Object in normal use; a JSON string holding ciphertext while panic mode is on
    metadata: jsonb('metadata'),
  },
  (table) => [
    index('admin_actions_created_idx').on(table.createdAt),
    index('admin_actions_actor_idx').on(table.actorId),
  ]
);

export const shopItems = pgTable('shop_items', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description'),
  type: text('type').notNull(), // upload_credit | gif_avatar | username_change | invite | freeleech_token
  price: integer('price').notNull(),
  // upload_credit: bytes; invite, freeleech_token: how many; gif_avatar, username_change: unused
  value: bigint('value', { mode: 'number' }).default(0).notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  sortOrder: integer('sort_order').default(0).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const bounties = pgTable(
  'bounties',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    description: text('description'),
    imdbId: text('imdb_id'),
    categoryId: text('category_id').references(() => categories.id, {
      onDelete: 'set null',
    }),
    requesterId: text('requester_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: text('status').default('open').notNull(), // open | claimed | filled | cancelled
    totalPoints: doublePrecision('total_points').default(0).notNull(),
    filledTorrentId: text('filled_torrent_id').references(() => torrents.id, {
      onDelete: 'set null',
    }),
    filledById: text('filled_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    claimedAt: timestamp('claimed_at'),
    filledAt: timestamp('filled_at'),
    // Torrents refused for this bounty: their uploader cannot propose them again
    rejectedTorrentIds: text('rejected_torrent_ids').array().default(sql`'{}'::text[]`).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('bounties_status_idx').on(table.status, table.createdAt)]
);

export const bountyContributions = pgTable(
  'bounty_contributions',
  {
    id: text('id').primaryKey(),
    bountyId: text('bounty_id')
      .notNull()
      .references(() => bounties.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    amount: doublePrecision('amount').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('bounty_contrib_bounty_idx').on(table.bountyId)]
);

export const bountiesRelations = relations(bounties, ({ one, many }) => ({
  requester: one(users, {
    fields: [bounties.requesterId],
    references: [users.id],
    relationName: 'bountyRequester',
  }),
  filledBy: one(users, {
    fields: [bounties.filledById],
    references: [users.id],
    relationName: 'bountyFiller',
  }),
  filledTorrent: one(torrents, {
    fields: [bounties.filledTorrentId],
    references: [torrents.id],
  }),
  category: one(categories, {
    fields: [bounties.categoryId],
    references: [categories.id],
  }),
  contributions: many(bountyContributions),
}));

export const bountyContributionsRelations = relations(
  bountyContributions,
  ({ one }) => ({
    bounty: one(bounties, {
      fields: [bountyContributions.bountyId],
      references: [bounties.id],
    }),
    user: one(users, {
      fields: [bountyContributions.userId],
      references: [users.id],
    }),
  })
);

export type BonusTransaction = typeof bonusTransactions.$inferSelect;
export type ShopItem = typeof shopItems.$inferSelect;
export type Bounty = typeof bounties.$inferSelect;
export type BountyContribution = typeof bountyContributions.$inferSelect;

// ============================================================================
// Private messages
// ============================================================================

/** One conversation per pair of users (pairKey = sorted ids) */
export const conversations = pgTable('conversations', {
  id: text('id').primaryKey(),
  pairKey: text('pair_key').notNull().unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  lastMessageAt: timestamp('last_message_at').defaultNow().notNull(),
});

export const conversationMembers = pgTable(
  'conversation_members',
  {
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    lastReadAt: timestamp('last_read_at'),
    // Hidden for this member until a newer message arrives
    hiddenAt: timestamp('hidden_at'),
  },
  (table) => [
    uniqueIndex('conversation_members_pk').on(table.conversationId, table.userId),
    index('conversation_members_user_idx').on(table.userId),
  ]
);

export const privateMessages = pgTable(
  'private_messages',
  {
    id: text('id').primaryKey(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    senderId: text('sender_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('private_messages_conv_idx').on(table.conversationId, table.createdAt)]
);

export const userBlocks = pgTable(
  'user_blocks',
  {
    blockerId: text('blocker_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    blockedId: text('blocked_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('user_blocks_pk').on(table.blockerId, table.blockedId)]
);

export type Conversation = typeof conversations.$inferSelect;
export type PrivateMessage = typeof privateMessages.$inferSelect;

// ============================================================================
// Uploads (logos, favicons, avatars)
// Kept in the database so replication carries them to every node
// ============================================================================
export const uploads = pgTable('uploads', {
  name: text('name').primaryKey(),
  contentType: text('content_type').notNull(),
  data: bytea('data').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// ============================================================================
// Shoutbox
// ============================================================================
export const shoutChannels = pgTable('shout_channels', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  description: text('description'),
  position: integer('position').default(0).notNull(),
  // Who can read: 'all' members, listed 'roles', or 'staff' (staff always can)
  readAccess: text('read_access').default('all').notNull(),
  roleIds: text('role_ids').array().default(sql`'{}'::text[]`).notNull(),
  // Who can post among readers: 'members', 'staff' or 'admins'
  writeAccess: text('write_access').default('members').notNull(),
  reactionsEnabled: boolean('reactions_enabled').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const shoutMessages = pgTable(
  'shout_messages',
  {
    id: text('id').primaryKey(),
    channelId: text('channel_id')
      .notNull()
      .references(() => shoutChannels.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    // The message this one answers, in the same channel
    replyTo: text('reply_to').references((): AnyPgColumn => shoutMessages.id, { onDelete: 'set null' }),
    // Announcement of a new torrent: its name and uploader are read when shown
    torrentId: text('torrent_id').references(() => torrents.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    // Soft delete: the line stays, the text is never sent again
    deletedAt: timestamp('deleted_at'),
    deletedBy: text('deleted_by'),
  },
  (table) => [uniqueIndex('shout_messages_torrent_idx').on(table.torrentId).where(sql`${table.torrentId} is not null`), index('shout_messages_reply_idx').on(table.replyTo).where(sql`${table.replyTo} is not null`), index('shout_messages_channel_idx').on(table.channelId, table.createdAt)]
);

export const shoutReactions = pgTable(
  'shout_reactions',
  {
    messageId: text('message_id')
      .notNull()
      .references(() => shoutMessages.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    emoji: text('emoji').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('shout_reactions_pk').on(table.messageId, table.userId, table.emoji)]
);

export const shoutMutes = pgTable('shout_mutes', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  until: timestamp('until').notNull(),
  reason: text('reason'),
  mutedBy: text('muted_by').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export type ShoutChannel = typeof shoutChannels.$inferSelect;
export type ShoutMessage = typeof shoutMessages.$inferSelect;

export type Invitation = typeof invitations.$inferSelect;
export type NewInvitation = typeof invitations.$inferInsert;

export type Report = typeof reports.$inferSelect;
export type NewReport = typeof reports.$inferInsert;

export type SiteStats = typeof siteStats.$inferSelect;
export type NewSiteStats = typeof siteStats.$inferInsert;

export type PanicState = typeof panicState.$inferSelect;
export type NewPanicState = typeof panicState.$inferInsert;

/**
 * Mentions in shouts and comments (server/utils/mentions.ts). Ids only: the
 * text is read, with its access checks, when the list is opened.
 */
export const memberMentions = pgTable(
  'member_mentions',
  {
    id: text('id').primaryKey(),
    // Null: @all. One row, not one per member
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    authorId: text('author_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    shoutId: text('shout_id').references(() => shoutMessages.id, { onDelete: 'cascade' }),
    commentId: text('comment_id').references(() => torrentComments.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('member_mentions_user_idx').on(table.userId, table.createdAt),
    uniqueIndex('member_mentions_shout_idx').on(table.shoutId, table.userId),
    uniqueIndex('member_mentions_comment_idx').on(table.commentId, table.userId),
  ]
);

export const memberPreferences = pgTable('member_preferences', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  privateProfile: boolean('private_profile').notNull().default(false),
  profilePrivacy: jsonb('profile_privacy').$type<PartialProfilePrivacy>().notNull().default({}),
  bio: text('bio').notNull().default(''),
  titleId: text('title_id'),
  frameId: text('frame_id'),
  profileScene: text('profile_scene').$type<import('../../shared/utils/profileScenes').SceneChoice>().notNull().default('auto'),
  dismissedAt: timestamp('dismissed_at'),
  mentionsReadAt: timestamp('mentions_read_at'),
  dismissedSite: text('dismissed_site'),
  filters: jsonb('filters').notNull().default([]),
});

export const trophies = pgTable('trophies', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  icon: integer('icon').notNull(),
  metric: text('metric').$type<import('../../shared/utils/trophies').Metric>().notNull(),
  target: doublePrecision('target').notNull(),
  image: text('image'),
  secret: boolean('secret').notNull().default(false),
  enabled: boolean('enabled').notNull().default(true),
  deleted: boolean('deleted').notNull().default(false),
});

export const memberTrophies = pgTable('member_trophies', {
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  trophyId: text('trophy_id').notNull().references(() => trophies.id, { onDelete: 'cascade' }),
  acquiredAt: timestamp('acquired_at').notNull().defaultNow(),
}, table => [uniqueIndex('member_trophy_idx').on(table.userId, table.trophyId)]);

export const torrentScreenshots = pgTable('torrent_screenshots', {
  name: text('name').primaryKey(),
  torrentId: text('torrent_id').notNull().references(() => torrents.id, { onDelete: 'cascade' }),
  data: bytea('data').notNull(),
}, table => [index('torrent_screenshots_torrent_idx').on(table.torrentId)]);

export const memberCosmetics = pgTable('member_cosmetics', {
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  type: text('type').$type<import('../../shared/utils/cosmetics').CosmeticType>().notNull(),
  variant: integer('variant').notNull(),
  equipped: boolean('equipped').notNull().default(false),
}, table => [uniqueIndex('cosmetic_owner_idx').on(table.userId, table.type, table.variant)]);

// ============================================================================
// Seed streaks & quests (issue #265)
// ============================================================================

export const memberDailyActivity = pgTable('member_daily_activity', {
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  day: date('day', { mode: 'string' }).notNull(),
  seedSeconds: bigint('seed_seconds', { mode: 'number' }).notNull().default(0),
  approvedUploads: integer('approved_uploads').notNull().default(0),
  reseedAnswers: integer('reseed_answers').notNull().default(0),
}, table => [uniqueIndex('member_daily_activity_pk').on(table.userId, table.day)]);

export const reseedAnswers = pgTable('reseed_answers', {
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  torrentId: text('torrent_id').notNull().references(() => torrents.id, { onDelete: 'cascade' }),
  callUntil: bigint('call_until', { mode: 'number' }).notNull(),
  day: date('day', { mode: 'string' }).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, table => [uniqueIndex('reseed_answers_pk').on(table.userId, table.torrentId, table.callUntil)]);

export const quests = pgTable('quests', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  cadence: text('cadence').$type<import('../../shared/utils/quests').QuestCadence>().notNull(),
  metric: text('metric').$type<import('../../shared/utils/quests').QuestMetric>().notNull(),
  target: doublePrecision('target').notNull(),
  rewardPoints: integer('reward_points').notNull().default(0),
  rewardTokens: integer('reward_tokens').notNull().default(0),
  rewardTrophyId: text('reward_trophy_id').references(() => trophies.id, { onDelete: 'set null' }),
  enabled: boolean('enabled').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, table => [index('quests_enabled_idx').on(table.enabled, table.cadence, table.sortOrder)]);

export const questClaims = pgTable('quest_claims', {
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  questId: text('quest_id').notNull().references(() => quests.id, { onDelete: 'cascade' }),
  periodStart: date('period_start', { mode: 'string' }).notNull(),
  claimedAt: timestamp('claimed_at').defaultNow().notNull(),
}, table => [uniqueIndex('quest_claims_pk').on(table.userId, table.questId, table.periodStart)]);

export const streakMilestoneGrants = pgTable('streak_milestone_grants', {
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  days: integer('days').notNull(),
  grantedAt: timestamp('granted_at').defaultNow().notNull(),
}, table => [uniqueIndex('streak_milestone_grants_pk').on(table.userId, table.days)]);

export type MemberDailyActivity = typeof memberDailyActivity.$inferSelect;
export type ReseedAnswer = typeof reseedAnswers.$inferSelect;
export type Quest = typeof quests.$inferSelect;
export type QuestClaim = typeof questClaims.$inferSelect;
export type StreakMilestoneGrant = typeof streakMilestoneGrants.$inferSelect;

// Separate from the release so catalogue queries never return this index.
export const seedFingerprints = pgTable('seed_fingerprints', {
  infoHash: text('info_hash').primaryKey().references(() => torrents.infoHash, { onDelete: 'cascade' }),
  fingerprint: text('fingerprint').notNull(),
}, table => [index('seed_fingerprints_lookup_idx').on(table.fingerprint)]);

// Private to its owner. Exactly one of torrentId and uploaderId is set.
export const watchlist = pgTable('watchlist', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  torrentId: text('torrent_id').references(() => torrents.id, { onDelete: 'cascade' }),
  uploaderId: text('uploader_id').references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  lastViewedAt: timestamp('last_viewed_at'),
}, table => [
  uniqueIndex('watchlist_torrent_idx').on(table.userId, table.torrentId),
  uniqueIndex('watchlist_uploader_idx').on(table.userId, table.uploaderId),
  index('watchlist_torrent_ref_idx').on(table.torrentId),
  index('watchlist_uploader_ref_idx').on(table.uploaderId),
]);

export const sitePages = pgTable('site_pages', {
  id: text('id').primaryKey(),
  revision: integer('revision').notNull(),
  archived: boolean('archived').default(false).notNull(),
  draft: jsonb('draft').notNull(),
  published: jsonb('published'),
});

export const sitePlugins = pgTable('site_plugins', {
  id: text('id').primaryKey(),
  enabled: boolean('enabled').notNull().default(false),
  revision: integer('revision').notNull(),
  config: jsonb('config').notNull(),
});

export const pollVotes = pgTable('poll_votes', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  choice: text('choice').notNull(),
});
