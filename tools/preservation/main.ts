import { resolve } from 'node:path';
import { run } from './agent';

const [root,action,hash,receiver,...extra]=process.argv.slice(2);
async function main() {
  if (root && !extra.length) {
    const dir=resolve(root);
    if (!hash && (action==='sync' || action==='inventory' || action==='check')) return run(dir,{action});
    if (hash && !receiver && action==='withdraw') return run(dir,{action,hash});
    if (hash && receiver && action==='restore') return run(dir,{action,hash,receiver});
    if (hash && receiver && action==='release') return run(dir,{action,hash,volume:receiver});
  }
  throw new Error();
}
try {
  const result=await main();
  console.log(JSON.stringify(result,null,2));
  if (('pending' in result && result.pending) ||
      (action==='restore' && !result.events.some(e=>e.result==='restored')) ||
      result.events.some(e=>['failed','unrecoverable','removal-pending','unavailable','unknown'].includes(e.result))) process.exitCode=1;
} catch {
  console.error('Preservation command refused. Check policy, permissions, lock and inventory.');
  process.exitCode=1;
}
