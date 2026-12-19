/**
 * Update from the admin panel, app side (see shared/utils/webUpdate.ts for
 * the whole picture). Two folders are mounted from the host:
 *
 *   request/   the app writes one file there, the agent takes it
 *   status/    written by the agent, read-only here
 *
 * Nothing else links the app to the host. Without those folders (development,
 * or an install that did not opt in) there is no agent, and the panel shows
 * the SSH commands.
 */

import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { open, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  MAX_STATUS_BYTES,
  REQUEST_MAX_AGE_MS,
  type PendingRequest,
  type WebUpdateStatus,
  formatUpdateRequest,
  parseAgentStatus,
  parseUpdateRequest,
  webUpdateStatus,
} from '../../shared/utils/webUpdate';

/** UPDATE_AGENT_DIR: tests point it at a temporary folder */
const agentDir = () => process.env.UPDATE_AGENT_DIR || '/run/trackarr-update';
const statusPath = () => join(agentDir(), 'status', 'status.json');
const requestDir = () => join(agentDir(), 'request');
const requestPath = () => join(requestDir(), 'request');

/** A small plain file (never a link), null when there is none */
async function readSmallFile(path: string, maxBytes: number): Promise<{ text: string; mtimeMs: number } | null> {
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxBytes) return null;
    return { text: await handle.readFile('utf8'), mtimeMs: stat.mtimeMs };
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

/** The request the agent has not taken yet */
async function readPendingRequest(now: number): Promise<PendingRequest | null> {
  const file = await readSmallFile(requestPath(), 64);
  if (!file) return null;
  const request = parseUpdateRequest(file.text);
  // Never taken, or not a request: counted as nothing. It is left there (a
  // delete decided on this read could remove a request written since): the
  // agent refuses it and removes it, and the next request replaces it.
  if (!request || now - file.mtimeMs > REQUEST_MAX_AGE_MS) return null;
  return { ...request, at: file.mtimeMs };
}

export async function getWebUpdateStatus(now: number = Date.now()): Promise<WebUpdateStatus> {
  // The request first, then the status: the agent writes its answer before
  // it removes the request, so a request that is gone means the status read
  // after it is the answer to it, not the result of an older update
  const pending = await readPendingRequest(now);
  const status = await readSmallFile(statusPath(), MAX_STATUS_BYTES);
  return webUpdateStatus(status ? parseAgentStatus(status.text) : null, pending, now);
}

/**
 * Ask the agent to install `version` (a release tag, checked again here and
 * by the agent). The file appears in one move: the agent never reads half a
 * request.
 */
export async function writeUpdateRequest(version: string): Promise<void> {
  const id = randomBytes(8).toString('hex');
  const line = formatUpdateRequest(version, id);
  const temporary = join(requestDir(), `.request-${id}`);
  // wx: a new file, never one that is already there
  await writeFile(temporary, line, { flag: 'wx', mode: 0o600 });
  try {
    await rename(temporary, requestPath());
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}
