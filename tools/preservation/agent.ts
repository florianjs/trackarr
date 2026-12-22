import { randomUUID } from 'node:crypto';
import { appendFile, chmod, chown, lstat, mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { connectQbit } from '../upload-cli/qbittorrent';
import { directory, intact, InvalidData, layout, mounted, removeOwned, space, stream, type Layout, type Owned } from './files';
import { candidates, DAY, largestSet, openWindow, plan, policy, type Item, type Offer, type Policy } from './policy';

type Copy = {
  hash:string; volume:string; root:string; folder:string; size:number; files:Owned[];
  checked:number; status:'reserved'|'verified'|'unknown'|'failed'|'removing'; restore:boolean;
};
type Destination = Policy['receivers'][number] | Offer;
type Task = {action:'sync'|'check'|'inventory'} | {action:'withdraw';hash:string} |
  {action:'release';hash:string;volume:string} |
  {action:'restore';hash:string;receiver:string};

async function exists(path:string) {
  try { await lstat(path); return true; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code==='ENOENT') return false;
    throw error;
  }
}
async function atomic(path:string, data:unknown) {
  const temp=path+'.'+randomUUID();
  await writeFile(temp,JSON.stringify(data),{flag:'wx',mode:0o600});
  await rename(temp,path);
}
// The app may read the report through a group chosen by the operator. Keep
// that access when the file is replaced. Everything else stays private.
async function publish(path:string, data:unknown) {
  const temp=path+'.'+randomUUID();
  await writeFile(temp,JSON.stringify(data),{flag:'wx',mode:0o600});
  if (await exists(path)) {
    const old=await lstat(path);
    if (old.isFile() && old.mode & 0o040) {
      if ((await lstat(temp)).gid!==old.gid) await chown(temp,-1,old.gid);
      await chmod(temp,0o640);
    }
  }
  await rename(temp,path);
}

async function intake(library:string, data:Layout) {
  const address=process.env.QBITTORRENT_URL || 'http://127.0.0.1:8080';
  if (!['127.0.0.1','[::1]'].includes(new URL(address).hostname)) throw new Error('Loopback only');
  const qb=await connectQbit(address,process.env.QBITTORRENT_USERNAME||'',process.env.QBITTORRENT_PASSWORD||'');
  await qb.completed(data.seed,data.seed.torrent,library);
}

// One private control directory per pool. Only this process holds the writer
// lock. A crashed writer needs operator inspection before its lock is cleared.
export async function run(root:string, task:Task) {
  await directory(root);
  const state=join(root,'inventory.json'), config=join(root,'policy.json');
  const status=join(root,'status'), report=join(status,'report.json');
  const ban=(hash:string)=>join(root,'blocked-'+hash);
  if ('hash' in task && !/^[a-f0-9]{40}$/.test(task.hash)) throw new Error('Invalid hash');
  // Persist the veto even when another process is copying or the policy is unreadable.
  if (task.action==='withdraw') await mkdir(ban(task.hash),{recursive:true,mode:0o700});
  await mkdir(status,{recursive:true,mode:0o700});
  await directory(status);
  if (task.action==='withdraw') await publish(report,null);
  const lock=join(root,'writer.lock');
  const handle=await open(lock,'wx',0o600);
  try {
    await handle.writeFile(String(process.pid));
    const copies:Copy[] = await exists(state) ? JSON.parse(await readFile(state,'utf8')) : [];
    const save=()=>atomic(state,copies);
    const events:{hash:string;volume:string;result:string}[]=[];
    const log=async(hash:string,volume:string,result:string)=>{
      events.push({hash,volume,result});
      await appendFile(join(root,'history.jsonl'),JSON.stringify({at:Date.now(),hash,volume,result})+'\n',{mode:0o600});
    };
    if (task.action==='inventory') return {copies:copies.map(({hash,volume,size,checked,status,restore})=>
      ({hash,volume,size,checked,status,restore})),events};

    async function purge(copy:Copy) {
      copy.status='removing';
      await save();
      try {
        await mounted(copy.root,copy.volume);
        for (const file of copy.files) {
          if (!file.path.startsWith(copy.folder+'/') || !copy.folder.startsWith(copy.root+'/copy-')) throw new Error('Unmanaged');
          await removeOwned(file);
        }
      } catch {
        await log(copy.hash,copy.volume,'removal-pending');
        return;
      }
      copies.splice(copies.indexOf(copy),1);
      await save();
      await log(copy.hash,copy.volume,'removed');
    }
    for (const c of [...copies]) {
      if (c.status==='removing' || await exists(ban(c.hash))) await purge(c);
    }
    if (task.action==='withdraw') return {events,pending:copies.some(c=>c.hash===task.hash)};

    const raw=await readFile(config,'utf8');
    const {offers,items,receivers}=policy.parse(JSON.parse(raw));
    if ([...offers,...receivers].some(o=>o.root===root || root.startsWith(o.root+'/') || o.root.startsWith(root+'/')))
      throw new Error('Control directory overlaps a volume');
    if (task.action==='release' && !items.some(i=>i.hash===task.hash)) throw new Error('Unknown item');
    const online:Offer[]=[];
    const used=(o:Destination)=>copies.filter(c=>c.volume===o.id || c.root===o.root).reduce((n,c)=>n+c.size,0);
    for (const o of offers) {
      try { await mounted(o.root,o.id); online.push(o); } catch { /* fail closed */ }
    }
    const available=(o:Offer)=>online.includes(o) && openWindow(o,Date.now());
    const held=(item:Item,o:Offer)=>copies.find(c=>!c.restore && c.volume===o.id && c.root===o.root && c.hash===item.hash);
    const verified=(item:Item,o:Offer)=>{
      const c=held(item,o);
      return item.allowed.includes(o.id) && available(o) && c?.status==='verified' &&
        c.checked<=Date.now() && c.checked>Date.now()-DAY;
    };
    const counted=(item:Item)=>{
      const best=largestSet(offers.filter(o=>!o.draining && verified(item,o)));
      return offers.filter(o=>best.includes(o));
    };
    const guard=(item:Item,...volumes:Destination[])=>async()=>{
      if (await exists(ban(item.hash)) || await readFile(config,'utf8')!==raw) throw new Error('Access changed');
      for (const v of volumes) {
        if ('hours' in v && !available(v)) throw new Error('Lease or window closed');
        await mounted(v.root,v.id);
      }
    };

    async function transfer(item:Item, data:Layout, dest:Destination, from?:Offer) {
      const restore=!('hours' in dest);
      const source=from ? held(item,from)!.folder : item.library;
      if (!source || (restore && !from)) return false;
      const check=guard(item,dest,...(from?[from]:[]));
      const size=data.seed.size;
      if (used(dest)+size>dest.quota) return false;
      const copy:Copy={hash:item.hash,volume:dest.id,root:dest.root,folder:join(dest.root,'copy-'+randomUUID()),
        size,checked:0,restore,files:[],status:'reserved'};
      try {
        await check();
        await space(dest.root,size);
        if (!from) await intake(source,data);
        await check();
        await mkdir(copy.folder,{mode:0o700});
      } catch {
        await log(item.hash,dest.id,'unavailable');
        return false;
      }
      copies.push(copy);
      await save();
      await log(item.hash,dest.id,'reserved');
      let reading=true;
      try {
        await stream(data,source,Math.min(dest.rate,from?.rate??dest.rate),check,copy.folder,copy.files);
        reading=false;
        await save();
        await stream(data,copy.folder,dest.rate,check);
      } catch (error) {
        // Bad bytes during the first pass come from the source. Stop using it
        // now, not at its next periodic check.
        const origin=from && held(item,from);
        if (reading && origin && error instanceof InvalidData) {
          origin.status='failed';
          await save();
          await log(item.hash,origin.volume,'failed');
        }
        await log(item.hash,dest.id,'failed');
        await purge(copy);
        return false;
      }
      copy.status='verified';
      copy.checked=Date.now();
      await save();
      await log(item.hash,dest.id,restore?'restored':'verified');
      return true;
    }

    if (task.action==='restore' && !items.some(i=>i.hash===task.hash && i.restoreTo.includes(task.receiver)))
      throw new Error('Destination not authorized');
    for (const item of items) {
      if ((task.action==='restore' || task.action==='release') && task.hash!==item.hash) continue;
      if (await exists(ban(item.hash))) {
        if (task.action==='restore' || task.action==='release') throw new Error('Withdrawn');
        continue;
      }
      const data=await layout(root,item.hash);
      for (const o of offers) {
        const c=held(item,o);
        if (!c || !item.allowed.includes(o.id) || c.status==='removing' || c.status==='reserved') continue;
        if (!online.includes(o)) { await log(item.hash,o.id,'offline'); continue; }
        if (!available(o)) continue;
        try {
          for (const file of c.files) await intact(file);
          if (c.status!=='verified' || task.action!=='sync' || Date.now()-c.checked>=DAY/2) {
            await stream(data,c.folder,o.rate,guard(item,o));
            c.checked=Date.now();
            c.status='verified';
            await log(item.hash,o.id,'rechecked');
          }
        } catch (error) {
          c.status=error instanceof InvalidData ? 'failed' : 'unknown';
          await log(item.hash,o.id,c.status);
        }
        await save();
      }
      const sources=()=>offers.filter(o=>verified(item,o));
      if (task.action==='release') {
        const retiring=offers.find(o=>o.id===task.volume && o.draining);
        const copy=retiring && held(item,retiring);
        if (!retiring || !copy || counted(item).length<item.target) throw new Error('No verified replacement');
        await guard(item,retiring,...counted(item))();
        await purge(copy);
        continue;
      }
      if (task.action==='restore') {
        const dest=receivers.find(r=>r.id===task.receiver)!;
        if (copies.some(c=>c.hash===item.hash && c.volume===dest.id)) throw new Error('Already allocated');
        let ok=false;
        for (const source of sources()) {
          if (await transfer(item,data,dest,source)) { ok=true; break; }
        }
        if (!ok) await log(item.hash,dest.id,sources().length?'restore-failed':'no-verified-source');
        continue;
      }
      const tried=new Set<string>();
      while (counted(item).length<item.target && !await exists(ban(item.hash))) {
        const pool=online.filter(o=>available(o) && !held(item,o) && !tried.has(o.id));
        // A second offer on the host being drained would move no risk.
        const retiring=offers.filter(o=>o.draining && held(item,o));
        const current=counted(item);
        const dest=plan(candidates(item,data.seed.size,pool,[...current,...retiring],used),item.target-current.length);
        if (!dest) break;
        tried.add(dest.id);
        // Another source gets its turn only if this one just stopped being valid.
        for (let from=sources()[0];;from=sources()[0]) {
          if (await transfer(item,data,dest,from) || !from || verified(item,from)) break;
        }
      }
      if (!counted(item).length) {
        const unavailable=copies.some(c=>c.hash===item.hash && c.status!=='failed');
        await log(item.hash,'pool',unavailable || item.library ? 'unconfirmed' : 'unrecoverable');
      }
    }

    for (const c of [...copies]) if (await exists(ban(c.hash))) await purge(c);
    const proofs=[];
    for (const item of items) {
      if (await exists(ban(item.hash))) continue;
      for (const o of counted(item)) {
        const c=held(item,o)!;
        proofs.push({hash:item.hash,volume:o.id,size:c.size,checked:c.checked,
          expires:Math.min(c.checked+DAY,Date.parse(o.until),Math.floor(Date.now()/3600000+1)*3600000)});
      }
    }
    const volumes=offers.map(o=>({id:o.id,quota:o.quota,rate:o.rate,used:used(o),
      status:!online.includes(o)?'offline':!available(o)?'closed':o.draining?'draining':'ready'}));
    if (await readFile(config,'utf8')!==raw) throw new Error('Policy changed');
    await publish(report,{at:Date.now(),volumes,proofs});
    // A withdrawal blocks the item, then clears the report, without waiting for
    // this writer. Either its clear comes last, or the block is visible here.
    const blocked=await Promise.all(proofs.map(p=>exists(ban(p.hash))));
    if (!blocked.includes(true)) return {events,volumes,proofs};
    const allowed=proofs.filter((_,i)=>!blocked[i]);
    await publish(report,{at:Date.now(),volumes,proofs:allowed});
    return {events,volumes,proofs:allowed};
  } finally { await handle.close(); await unlink(lock); }
}
