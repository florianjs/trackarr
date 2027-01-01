import { randomUUID } from 'crypto';
import type { H3Event } from 'h3';
import { db, schema } from '../db';
import { getClientIPOptions, resolveClientIP } from './clientIp';
import { hashIP } from './crypto';

/**
 * Audit trail of admin and moderator actions (table admin_actions): who did
 * what, to whom, from which address (hashed). Read in Admin → Security.
 *
 * A row never holds a secret. Call sites write "changed" instead of a
 * passkey, API key, payment key, password or URL, and the helpers below
 * redact whatever still looks like one.
 */

export type AdminActorRole = 'admin' | 'moderator' | 'member' | 'anonymous';

/** The staff member acting: the session user, or null without a session */
export interface AdminActor {
  id: string;
  isAdmin?: boolean;
  isModerator?: boolean;
}

export interface AdminLogEntry {
  /** Dotted code: user.ban, settings.payments.update */
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  /** Short English sentence, without any secret */
  summary: string;
  /** Small non-secret details: old and new role, amounts */
  metadata?: Record<string, unknown> | null;
}

export interface AdminLogRow {
  id: string;
  createdAt: Date;
  actorId: string | null;
  actorRole: AdminActorRole;
  action: string;
  targetType: string | null;
  targetId: string | null;
  summary: string;
  ipHash: string | null;
  metadata: Record<string, unknown> | null;
}

export const REDACTED = '[redacted]';
export const MAX_SUMMARY_LENGTH = 300;
const MAX_TARGET_LENGTH = 100;
const MAX_STRING_LENGTH = 200;
const MAX_DEPTH = 3;
const MAX_ITEMS = 25;

const ACTION_RE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;

/** Keys whose value is a credential or a place holding one, whatever it is */
const SECRET_KEY_RE =
  /pass(word|key|phrase)|api_?key|private_?key|view_?key|secret|token|xpub|webhook|verifier|salt|cookie|authorization|url$|codes?$/i;
/** Keys whose value is a public hash, not a credential */
const HASH_KEY_RE = /^info_?hash(es)?$/i;

// Values that are secrets wherever they show up
const API_KEY_RE = /\btk_[A-Za-z0-9_-]{8,}/g;
const EXTENDED_KEY_RE = /\b[xyztuv]p(ub|rv)[1-9A-HJ-NP-Za-km-z]{20,}/g;
const URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi;
// Passkeys, invite codes, view keys. Info hashes look the same: they belong
// in target_id or under an infoHash key
const LONG_HEX_RE = /\b[0-9a-f]{32,}\b/gi;

export function isActionCode(code: string): boolean {
  return code.length <= 80 && ACTION_RE.test(code);
}

export function actorRole(actor: AdminActor | null | undefined): AdminActorRole {
  if (!actor) return 'anonymous';
  if (actor.isAdmin) return 'admin';
  if (actor.isModerator) return 'moderator';
  return 'member';
}

function redactText(text: string, keepHex = false): string {
  let out = text.replace(URL_RE, REDACTED).replace(API_KEY_RE, REDACTED).replace(EXTENDED_KEY_RE, REDACTED);
  if (!keepHex) out = out.replace(LONG_HEX_RE, REDACTED);
  return out;
}

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** One line, bounded, with anything shaped like a credential or a URL removed */
export function cleanSummary(summary: string): string {
  return cut(redactText(String(summary).replace(/\s+/g, ' ').trim()), MAX_SUMMARY_LENGTH);
}

function redactValue(value: unknown, key: string, depth: number): unknown {
  if (value === null) return null;
  if (SECRET_KEY_RE.test(key)) return REDACTED;
  switch (typeof value) {
    case 'string':
      return cut(redactText(value, HASH_KEY_RE.test(key)), MAX_STRING_LENGTH);
    case 'number':
      return Number.isFinite(value) ? value : null;
    case 'boolean':
      return value;
    case 'bigint':
      return value.toString();
    case 'object':
      break;
    default:
      return undefined; // undefined, functions, symbols
  }
  if (value instanceof Date) return value.toISOString();
  if (depth >= MAX_DEPTH) return undefined;
  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_ITEMS)
      .map((item) => redactValue(item, key, depth + 1))
      .filter((item) => item !== undefined);
  }
  const out: Record<string, unknown> = {};
  for (const [name, item] of Object.entries(value as Record<string, unknown>).slice(0, MAX_ITEMS)) {
    const safe = redactValue(item, name, depth + 1);
    if (safe !== undefined) out[name] = safe;
  }
  return out;
}

/**
 * Metadata safe to store: secrets replaced by "[redacted]" (by key name, and
 * by shape for URLs, API keys, extended public keys and long hex strings),
 * long strings cut, depth and size bounded. Null when nothing is left.
 */
export function redactMetadata(
  metadata: Record<string, unknown> | null | undefined
): Record<string, unknown> | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null;
  const out = redactValue(metadata, '', 0) as Record<string, unknown>;
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Names of the fields that differ between two flat objects, sorted: what a
 * settings change logs instead of the values themselves
 */
export function changedKeys(before: object | null | undefined, after: object | null | undefined): string[] {
  const a = (before ?? {}) as Record<string, unknown>;
  const b = (after ?? {}) as Record<string, unknown>;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((key) => JSON.stringify(a[key]) !== JSON.stringify(b[key]))
    .sort();
}

/** Nested settings as flat dotted keys ({ btc: { price } } → 'btc.price'), to compare them field by field */
export function flattenFields(value: object | null | undefined, prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (item && typeof item === 'object' && !Array.isArray(item) && !(item instanceof Date)) {
      Object.assign(out, flattenFields(item, path));
    } else {
      out[path] = item;
    }
  }
  return out;
}

/** "Updated settings: a, b" for a list of field names (bounded) */
export function describeFields(prefix: string, fields: string[]): string {
  if (fields.length === 0) return `${prefix}: no change`;
  const shown = fields.slice(0, 12).join(', ');
  return `${prefix}: ${shown}${fields.length > 12 ? `, and ${fields.length - 12} more` : ''}`;
}

export interface StaffFlags {
  isAdmin: boolean;
  isModerator: boolean;
}

/** admin, moderator, admin+moderator or member */
export function staffLabel(flags: StaffFlags): string {
  const roles = [flags.isAdmin && 'admin', flags.isModerator && 'moderator'].filter(Boolean);
  return roles.length > 0 ? roles.join('+') : 'member';
}

/** "Changed alice from member to admin" */
export function describeRoleChange(username: string, before: StaffFlags, after: StaffFlags): string {
  const from = staffLabel(before);
  const to = staffLabel(after);
  return from === to
    ? `Confirmed ${username} as ${to} (no change)`
    : `Changed ${username} from ${from} to ${to}`;
}

/**
 * LIKE pattern for an action prefix typed in the audit filter ("user" finds
 * user.ban, user.role…), or null when it cannot be an action code
 */
export function actionPrefixPattern(prefix: string | null | undefined): string | null {
  const value = (prefix ?? '').trim().toLowerCase().replace(/\.+$/, '');
  if (!value || !isActionCode(value)) return null;
  // "_" is a LIKE wildcard and a legal character of action codes
  return `${value.replace(/_/g, '\\_')}%`;
}

export function buildAdminLogRow(
  actor: AdminActor | null | undefined,
  entry: AdminLogEntry,
  ipHash: string | null = null,
  now: Date = new Date(),
  id: string = randomUUID()
): AdminLogRow {
  if (!isActionCode(entry.action)) {
    throw new Error(`Invalid admin action code: ${entry.action}`);
  }
  const target = (value: string | null | undefined) =>
    value === null || value === undefined || value === '' ? null : cut(String(value), MAX_TARGET_LENGTH);

  return {
    id,
    createdAt: now,
    actorId: actor?.id ?? null,
    actorRole: actorRole(actor),
    action: entry.action,
    targetType: target(entry.targetType),
    targetId: target(entry.targetId),
    summary: cleanSummary(entry.summary),
    ipHash,
    metadata: redactMetadata(entry.metadata),
  };
}

/** Hash of the caller's address, or null when it cannot be resolved */
function requestIpHash(event: H3Event | null | undefined): string | null {
  try {
    const req = event?.node?.req;
    if (!req) return null;
    const ip = resolveClientIP(
      { remoteAddress: req.socket?.remoteAddress, headers: req.headers ?? {} },
      getClientIPOptions()
    );
    return ip && ip !== 'unknown' ? hashIP(ip) : null;
  } catch {
    return null;
  }
}

/** Record a staff action with the change itself: a failed insert cancels both */
export async function recordAdminAction(
  executor: Pick<typeof db, 'insert'>,
  event: H3Event | null | undefined,
  actor: AdminActor | null | undefined,
  entry: AdminLogEntry
): Promise<void> {
  await recordAdminActions(executor, event, actor, [entry]);
}

/** Keep one audit entry per changed item, even for a single bulk request. */
export async function recordAdminActions(
  executor: Pick<typeof db, 'insert'>,
  event: H3Event | null | undefined,
  actor: AdminActor | null | undefined,
  entries: AdminLogEntry[]
): Promise<void> {
  if (!entries.length) return;
  const ipHash = requestIpHash(event);
  await executor.insert(schema.adminActions).values(entries.map(entry => buildAdminLogRow(actor, entry, ipHash)));
}

/**
 * Record a staff action. Call it once the change is done. Never throws: a
 * failed insert is reported on the console and the admin's request goes on.
 */
export async function logAdminAction(
  event: H3Event | null | undefined,
  actor: AdminActor | null | undefined,
  entry: AdminLogEntry
): Promise<void> {
  try {
    await recordAdminAction(db, event, actor, entry);
  } catch (err) {
    console.error(`[Audit] Action "${entry.action}" was not recorded:`, (err as Error).message);
  }
}
