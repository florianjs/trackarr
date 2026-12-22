import { z } from 'zod';
import { cursorSchema, epoch, InvalidPage, PAGE, pageSchema } from './protocol';

// Freeze only the unprocessed part of a page. No open SQL snapshot, torrent
// bytes or partner-supplied clock. The next GET still checks live permissions.
export const WINDOW_MS = 60 * 60_000;
const descriptor = z.object({ hash:z.string().regex(/^[0-9a-f]{40}$/), epoch }).strict();
const stored = z.object({
  after:cursorSchema, expires:z.number().int().positive(), more:z.boolean(),
  items:z.array(descriptor).min(1).max(PAGE),
}).strict();
type Window = z.infer<typeof stored>;
const response = pageSchema.extend({
  manifest:z.object({
    after:cursorSchema, count:z.number().int().min(0).max(PAGE),
    more:z.boolean(), versions:z.array(epoch).max(PAGE),
  }).strict(),
}).strict();

function ordered(after:string, hashes:string[]) {
  return hashes.every((hash,i) => hash > (hashes[i-1] ?? after));
}

export function resumeWindow(value:unknown, after:string, now=Date.now()) {
  const page = stored.safeParse(value);
  if (!page.success || page.data.after !== after || page.data.expires <= now ||
      page.data.expires > now + WINDOW_MS || !ordered(after,page.data.items.map(row=>row.hash))) return null;
  return page.data;
}

// Validate the signed response before acting even on an explicit withdrawal.
export function readWindow(value:unknown, after:string, cached:Window | null, now=Date.now()) {
  const page = response.parse(value);
  const { hashes, manifest } = page;
  if (manifest.after !== after || hashes.length !== manifest.count ||
      manifest.versions.length !== hashes.length || (manifest.more && hashes.length !== PAGE) ||
      (cached && hashes.length) || !ordered(after,hashes)) {
    throw new InvalidPage('Inconsistent inventory page');
  }
  const window = cached ?? {
    after, more:manifest.more, expires:now+WINDOW_MS,
    items:hashes.map((hash,i)=>({hash,epoch:manifest.versions[i]!})),
  };
  return {page,window};
}

// Only cross descriptors explicitly handled or already known. A shortened
// byte-limited GET and a full review queue both leave a resumable suffix.
export function advanceWindow(window:Window, handled:Set<string>) {
  const next = window.items.findIndex(item=>!handled.has(item.hash));
  if (next === -1) return {
    cursor:window.more ? window.items.at(-1)!.hash : '', inventoryPage:null,
  };
  const cursor = window.items[next-1]?.hash ?? window.after;
  return { cursor, inventoryPage:{...window,after:cursor,items:window.items.slice(next)} };
}
