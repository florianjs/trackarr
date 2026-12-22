import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { z } from 'zod';

const number=z.number().int().nonnegative();
const id=z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/);
const reportSchema=z.object({
  at:number,
  volumes:z.array(z.object({
    id,quota:number.positive(),used:number,rate:number.positive(),
    status:z.enum(['ready','closed','offline','draining']),
  }).strict()).max(32),
  proofs:z.array(z.object({
    hash:z.string().regex(/^[a-f0-9]{40}$/),volume:id,size:number.positive(),checked:number,expires:number,
  }).strict()).max(16000),
}).strict();

type Entry={size:number; count:number; checked:number};
const stale=()=>({volumes:null,entries:{} as Record<string,Entry>});

// The agent is an explicitly trusted local observer. The browser receives
// only quota totals and the counts for the current page of eligible listings.
export function parseReport(data:unknown,now:number) {
  const report=reportSchema.safeParse(data);
  if (!report.success || report.data.at>now || now-report.data.at>150_000) return stale();
  const {volumes,proofs,at}=report.data;
  const byId=new Map(volumes.map(v=>[v.id,v]));
  if (byId.size!==volumes.length) return stale();
  const seen=new Set<string>();
  const entries:Record<string,Entry>={};
  for (const proof of proofs) {
    const volume=byId.get(proof.volume);
    const key=proof.hash+'-'+proof.volume;
    if (!volume || volume.status!=='ready' || volume.used<proof.size ||
        proof.checked>at || seen.has(key)) return stale();
    seen.add(key);
    if (proof.expires<=now || now-proof.checked>=86_400_000) continue;
    const entry=entries[proof.hash]??={size:proof.size,count:0,checked:proof.checked};
    if (entry.size!==proof.size) return stale();
    entry.count++;
    entry.checked=Math.min(entry.checked,proof.checked);
  }
  return {volumes,entries};
}

export async function readPreservation(now:number) {
  const path=process.env.TRACKARR_PRESERVATION_REPORT;
  if (!path) return;
  try {
    const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try {
      const stats=await file.stat();
      if (!stats.isFile() || stats.size>4*1024*1024) return stale();
      return parseReport(JSON.parse(await file.readFile('utf8')),now);
    } finally { await file.close(); }
  } catch { return stale(); }
}
