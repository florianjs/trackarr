/**
 * Update from the admin panel. The app never updates itself: it has no access
 * to Docker or to the host. It drops a request (one line: release and request
 * id) in a folder, and an agent running on the host (scripts/update-agent.sh,
 * opt-in at install) picks it up, checks it and runs the same install.sh as
 * an update over SSH. The agent answers in a status file the app can only
 * read.
 *
 * Both files cross a trust boundary, so both are read strictly: the agent
 * trusts nothing in a request, and the app shows nothing from a status file
 * that is not one of the values below.
 */

import type { ReleaseStatus } from './releases';

/** A release tag, as the agent accepts it (scripts/update-agent.sh) */
export const RELEASE_TAG_RE = /^v\d{1,5}\.\d{1,5}\.\d{1,5}$/;
export const REQUEST_ID_RE = /^[a-f0-9]{16}$/;
/** Format of the status file: the app ignores an agent that speaks another one */
export const AGENT_PROTOCOL = 1;
/** A status file is a few hundred bytes: anything larger is not read */
export const MAX_STATUS_BYTES = 4096;

export const AGENT_STATES = ['idle', 'running', 'done', 'failed'] as const;
export type AgentState = (typeof AGENT_STATES)[number];

export const AGENT_STEPS = ['checking', 'installing', 'rolling-back'] as const;
export type AgentStep = (typeof AGENT_STEPS)[number];

/**
 * Why an update did not happen:
 * - invalid: the request was malformed or too old
 * - cooldown: another update ran a few minutes ago
 * - fetch: the releases could not be downloaded
 * - unknown-release: no such release on the main branch
 * - not-newer: the release is not newer than the running version
 * - local-state: the copy on the server is not a clean checkout
 * - unchanged: the update failed before anything was replaced
 * - rolled-back: the update failed, the previous version was put back
 * - broken: the update failed and the previous version could not be put back
 * - interrupted: the agent was stopped while updating
 */
export const AGENT_FAILURES = [
  'invalid',
  'cooldown',
  'fetch',
  'unknown-release',
  'not-newer',
  'local-state',
  'unchanged',
  'rolled-back',
  'broken',
  'interrupted',
] as const;
export type AgentFailure = (typeof AGENT_FAILURES)[number];

export interface AgentStatus {
  state: AgentState;
  /** The request this status answers, null before the first one */
  requestId: string | null;
  /** Version running before the update */
  from: string | null;
  target: string | null;
  step: AgentStep | null;
  failure: AgentFailure | null;
  startedAt: string | null;
  finishedAt: string | null;
}

const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

const nullable = <T extends string>(value: unknown, accept: (text: string) => text is T): T | null | undefined => {
  if (value === null) return null;
  return typeof value === 'string' && accept(value) ? value : undefined;
};
const oneOf =
  <T extends string>(values: readonly T[]) =>
  (text: string): text is T =>
    (values as readonly string[]).includes(text);
const matching =
  (pattern: RegExp) =>
  (text: string): text is string =>
    pattern.test(text);

/**
 * The status file written by the agent. Null for anything that is not exactly
 * what the agent writes: the panel then behaves as if there were no agent.
 */
export function parseAgentStatus(text: string): AgentStatus | null {
  if (text.length > MAX_STATUS_BYTES) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const data = raw as Record<string, unknown>;
  if (data.agent !== AGENT_PROTOCOL) return null;
  if (typeof data.state !== 'string' || !oneOf(AGENT_STATES)(data.state)) return null;

  const status = {
    state: data.state,
    requestId: nullable(data.requestId, matching(REQUEST_ID_RE)),
    from: nullable(data.from, matching(RELEASE_TAG_RE)),
    target: nullable(data.target, matching(RELEASE_TAG_RE)),
    step: nullable(data.step, oneOf(AGENT_STEPS)),
    failure: nullable(data.failure, oneOf(AGENT_FAILURES)),
    startedAt: nullable(data.startedAt, matching(TIMESTAMP_RE)),
    finishedAt: nullable(data.finishedAt, matching(TIMESTAMP_RE)),
  };
  if (Object.values(status).includes(undefined)) return null;
  return status as AgentStatus;
}

/** The line the app writes for the agent */
export function formatUpdateRequest(version: string, id: string): string {
  if (!RELEASE_TAG_RE.test(version)) throw new Error('Not a release tag');
  if (!REQUEST_ID_RE.test(id)) throw new Error('Not a request id');
  return `${version} ${id}\n`;
}

export function parseUpdateRequest(text: string): { version: string; id: string } | null {
  const match = /^(\S+) (\S+)\n?$/.exec(text);
  if (!match) return null;
  const [, version, id] = match;
  if (!version || !id || !RELEASE_TAG_RE.test(version) || !REQUEST_ID_RE.test(id)) return null;
  return { version, id };
}

/** A request waiting in the folder: what it asks, and since when (ms) */
export interface PendingRequest {
  version: string;
  id: string;
  at: number;
}

/** The agent starts within seconds: past this, it is not listening */
export const PICKUP_MS = 90 * 1000;
/** A request the agent never took is deleted after this, and refused by the agent */
export const REQUEST_MAX_AGE_MS = 10 * 60 * 1000;
/** The agent stops an update after an hour: a longer "running" is a dead agent */
export const RUNNING_MAX_MS = 75 * 60 * 1000;

export type WebUpdateState =
  /** No agent on the host: updates are done over SSH */
  | 'unavailable'
  | 'idle'
  /** Asked, the agent has not answered yet */
  | 'requested'
  /** Asked, and the agent did not answer in time */
  | 'unanswered'
  | 'running'
  | 'done'
  | 'failed';

export interface WebUpdateStatus {
  state: WebUpdateState;
  from: string | null;
  target: string | null;
  step: AgentStep | null;
  failure: AgentFailure | null;
  startedAt: string | null;
  finishedAt: string | null;
}

const NOTHING = { from: null, target: null, step: null, failure: null, startedAt: null, finishedAt: null };

/** What the panel shows: the agent's answer, or the request still waiting */
export function webUpdateStatus(
  agent: AgentStatus | null,
  pending: PendingRequest | null,
  now: number
): WebUpdateStatus {
  if (!agent) return { state: 'unavailable', ...NOTHING };

  // A request the agent has not answered: its status still tells an older story
  if (pending && agent.requestId !== pending.id) {
    return {
      state: now - pending.at <= PICKUP_MS ? 'requested' : 'unanswered',
      ...NOTHING,
      target: pending.version,
    };
  }

  const { from, target, step, failure, startedAt, finishedAt } = agent;
  const shown = { from, target, step, failure, startedAt, finishedAt };
  if (agent.state === 'running') {
    const started = startedAt ? Date.parse(startedAt) : Number.NaN;
    if (!Number.isFinite(started) || now - started > RUNNING_MAX_MS) {
      return { ...shown, state: 'failed', step: null, failure: 'interrupted' };
    }
  }
  return { ...shown, state: agent.state };
}

/** An update is on its way: no second request, and the panel keeps asking */
export function isUpdateInProgress(state: WebUpdateState): boolean {
  return state === 'requested' || state === 'running';
}

export type WebUpdateBlocker = 'no-agent' | 'in-progress' | 'not-latest' | 'action-required';

/**
 * Why `version` cannot be installed from the panel right now, null when it
 * can. Only the newest release is offered, and never one that needs a manual
 * step first (its notes say which): that one is done over SSH.
 */
export function webUpdateBlocker(
  release: Pick<ReleaseStatus, 'updateAvailable' | 'latestRelease' | 'actionRequired'>,
  version: string,
  state: WebUpdateState
): WebUpdateBlocker | null {
  if (state === 'unavailable') return 'no-agent';
  if (isUpdateInProgress(state)) return 'in-progress';
  if (!release.updateAvailable || release.latestRelease?.version !== version || !RELEASE_TAG_RE.test(version)) {
    return 'not-latest';
  }
  if (release.actionRequired) return 'action-required';
  return null;
}
