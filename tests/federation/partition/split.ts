import assert from 'node:assert/strict';
import {spawn,type ChildProcess} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {names,sha256} from './metrics';
import type {Name} from './services';

// Same Node 26 build for the containerized driver and the Linux relays.
export const nodeImage='node@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33';
const root='e2e-results/federation/http-split';
const quote=(s:string)=>"'"+s.replaceAll("'","'\\''")+"'";

export function checkHosts(hosts:string[]) {
  assert(hosts.length===3 && new Set(hosts).size===3);
  assert(hosts.every(h=>/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(h)));
}

export function estimateClock(probes:{sent:number;remote:number;received:number}[]) {
  assert(probes.length===5);
  const samples=probes.map(({sent,remote,received})=>{
    assert([sent,remote,received].every(Number.isSafeInteger) && received>=sent);
    return {rttMs:received-sent,offsetMs:remote-Math.round((sent+received)/2)};
  });
  const best=samples.sort((a,b)=>a.rttMs-b.rttMs)[0]!;
  assert(best.rttMs<500,'Generator clock estimate too uncertain');
  assert(samples.every(s=>Math.abs(best.offsetMs-s.offsetMs)<=(best.rttMs+s.rttMs)/2+2),
    'Generator clock changed during calibration');
  return best;
}

export function splitLab(host:string) {
  const binary=readFileSync(root+'/build/target/x86_64-unknown-linux-musl/release/trackarr-tracker');
  const digest=sha256(binary);
  const relay=readFileSync('tests/federation/partition/split-relay.mjs','utf8');
  const processes:ChildProcess[]=[];
  return {
    metadata:{binarySHA256:digest,nodeImage,cpus:[2,3,4],rust:readFileSync(root+'/rust.txt','utf8').trim()},
    async start(name:Name,http:number,internal:number,env:Record<string,string|undefined>) {
      const db=new URL(env.DATABASE_URL!);
      const cache=new URL(env.REDIS_URL!);
      assert(db.hostname==='127.0.0.1' && db.pathname==='/lab_'+name && db.port);
      assert(cache.hostname==='127.0.0.1' && cache.port);
      const dir='/tmp/trackarr-split-'+randomBytes(16).toString('hex');
      const args=['-T','-o','BatchMode=yes','-o','ForwardAgent=no','-o','ExitOnForwardFailure=yes',
        '-o','ConnectTimeout=10','-o','ServerAliveInterval=10','-o','ServerAliveCountMax=3',
        '-L','127.0.0.1:'+http+':'+dir+'/io/http','-L','127.0.0.1:'+internal+':'+dir+'/io/internal',
        '-R',dir+'.pg:127.0.0.1:'+db.port,'-R',dir+'.redis:127.0.0.1:'+cache.port];
      db.port='5432';
      cache.port='6379';
      const command=[
        'set -eu','umask 077','mkdir -m 700 '+dir,
        "trap 'rm -f "+dir+'.pg '+dir+'.redis '+dir+'/tracker '+dir+'/io/http '+dir+'/io/internal; rmdir '+dir+'/io '+dir+"' EXIT",
        'mkdir -m 700 '+dir+'/io',
        ...['pg','redis'].map(k=>'test -S '+dir+'.'+k+' && test "$(stat -c %a '+dir+'.'+k+')" = 600 || exit 1'),
        'head -c '+binary.length+' > '+dir+'/tracker',
        'echo "'+digest+'  '+dir+'/tracker" | sha256sum --check --status',
        'chmod 500 '+dir+'/tracker',
        'timeout 900s docker run --rm -i --pull=never --read-only --network none --cap-drop ALL '+
          '--security-opt no-new-privileges --pids-limit 64 --memory 384m --cpu-shares 128 '+
          '--cpuset-cpus '+(2+names.indexOf(name))+' --user "$(id -u):$(id -g)" '+
          '-v '+dir+'/tracker:/tracker:ro -v '+dir+'/io:/run/lab '+
          '-v '+dir+'.pg:/pg.sock:ro -v '+dir+'.redis:/redis.sock:ro '+
          nodeImage+' node --input-type=module -e '+quote(relay),
      ].join('\n');
      const child=spawn('ssh',[...args,host,command],{stdio:['pipe','pipe','inherit']});
      processes.push(child);
      child.stdin.on('error',()=>{});
      const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
      child.stdin.write(binary);
      child.stdin.write(JSON.stringify({
        DATABASE_URL:db.href,REDIS_URL:cache.href,REDIS_PASSWORD:env.REDIS_PASSWORD,
        REDIS_KEY_PREFIX:env.REDIS_KEY_PREFIX,DB_SSL:'false',TRACKER_LOOPBACK_ONLY:'true',
        TRACKER_INTERNAL_TOKEN:env.TRACKER_INTERNAL_TOKEN,IP_HASH_SECRET:env.IP_HASH_SECRET,
        TRACKER_HTTP_PORT:'8080',TRACKER_INTERNAL_PORT:'8090',RUST_LOG:'error',
      })+'\n');
      assert.equal((await lines.next()).value,'READY','Remote tracker setup failed for '+name);
      return child;
    },
    async close() {
      await Promise.all(processes.map(async child=>{
        if(child.exitCode!==null || child.signalCode!==null) return;
        const done=once(child,'exit');
        child.stdin!.end();
        const timer=setTimeout(()=>child.kill(),25_000);
        try {assert.equal((await done)[0],0,'Remote tracker shutdown or cleanup failed');}
        finally {clearTimeout(timer);}
      }));
    },
  };
}
