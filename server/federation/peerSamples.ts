// Synthetic pilot only. No Nitro route, catalogue queue or production scheduler.
// A window represents one pre-authorized direct group and one exact hash.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { peerLifetimeSeconds } from '../../shared/utils/peerConsent';
import type { Eligibility } from './peerConsent';
import { federationDisabled,type Partner } from './protocol';
import { signedPost } from './transport';

const lifetime=peerLifetimeSeconds*1000;
const id=z.string().regex(/^[a-f0-9]{32}$/);
const hex=z.string().regex(/^[a-f0-9]{64}$/);
const hash=z.string().regex(/^[a-f0-9]{40}$/);
const stamp=z.number().int().positive();
const scope=z.object({link:id,group:id,local:id,remote:id,hash}).strict();
type Scope=z.infer<typeof scope>;
const event=z.object({scope,action:z.enum(['pull','revoke']),ref:id,nonce:hex,checked:stamp,until:stamp}).strict();
type Event=z.infer<typeof event>;
const envelope=z.object({event,proof:hex}).strict();
// Only TEST-NET-2. The loopback tracker checks the same range independently.
const address=z.string().max(23).regex(/^198\.51\.100\.[1-9]\d{0,2}:[1-9]\d{0,4}$/)
  .refine(value=>Number(value.split(':')[0]!.split('.')[3])<255 && Number(value.split(':')[1])<=65535);
const sample=z.object({ref:id,addr:address,role:z.literal('seed'),until:stamp}).strict();
const ack=z.object({ok:z.literal(true)}).strict();
const poll=z.object({ok:z.literal(true),request:z.boolean(),seed:z.boolean().nullable(),until:stamp}).strict();
const offered=z.object({ok:z.literal(true),addr:address,until:stamp}).strict();
const short=(value:string)=>createHash('sha256').update(value).digest('hex').slice(0,32);
function proof(peer:Partner,value:string) {
  return createHmac('sha256',peer.key).update('trackarr.peers.lab.v1\n').update(value).digest('hex');
}
function binding(grant:Eligibility,group:string):Scope {
  return scope.parse({group,hash:grant.hash,link:short(grant.channel),
    local:short(grant.localEpoch),remote:short(grant.remoteEpoch)});
}
function fresh(checked:number,until:number,now=Date.now()) {
  return checked<=now && now<until && until-checked<=lifetime;
}

export type PeerControl=(binding:Scope,command:Record<string,unknown>)=>Promise<unknown>;
export function loopbackControl(port:number,token:string):PeerControl {
  hex.parse(token);
  return async (binding,command)=>{
    const res=await fetch('http://127.0.0.1:'+port+'/samples',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(1000),
      headers:{authorization:'Bearer '+token,'content-type':'application/json'},
      body:JSON.stringify({...binding,command}),
    });
    if (!res.ok) throw new Error('Sample control unavailable');
    return await res.json() as unknown;
  };
}

type Options={
  peer:Partner;port:number;control:PeerControl;group:string;
  user:string;client:string;syntheticConsent:boolean;
  authorize:()=>Promise<Eligibility|null>;
  // Revoke only while this channel and its two canaries are still valid.
  canNotify:()=>Promise<boolean>;
};

// Only one lookup per partner/hash in 30 s, even across agreement changes.
// Keep spent reservations until expiry and never evict a live neighbour.
export class PeerBudget {
  private entries=new Map<string,number>();
  reserve(link:string,info:string,now=Date.now()) {
    for (const [k,v] of this.entries) if (v<=now) this.entries.delete(k);
    const key=link+'/'+info;
    if (this.entries.has(key) || this.entries.size>=64 ||
        [...this.entries.keys()].filter(k=>k.startsWith(link+'/')).length>=8) return false;
    this.entries.set(key,now+lifetime);
    return true;
  }
}

export class PeerWindow {
  private closed=false;
  private closing?:Promise<void>;
  private running=false;
  private timer?:ReturnType<typeof setTimeout>;
  private pulled?:string;
  private served?:string;
  readonly binding:Scope;
  private constructor(private options:Options,private grant:Eligibility) {
    this.binding=binding(grant,options.group);
  }

  static async open(options:Options,budget:PeerBudget) {
    if (options.syntheticConsent!==true || process.env.NODE_ENV!=='test' || federationDisabled()) return null;
    const grant=await options.authorize();
    if (!grant || grant.channel!==options.peer.channel || !fresh(grant.checked,grant.until) ||
        !budget.reserve(grant.channel,grant.hash)) return null;
    const window=new PeerWindow(options,grant);
    const result=await options.control(window.binding,{action:'arm',user:options.user,
      client:hash.parse(options.client),checked:grant.checked,until:grant.until});
    return ack.safeParse(result).success?window:null;
  }

  private async allowed() {
    if (this.closed || federationDisabled() || Date.now()>=this.grant.until) return false;
    const current=await this.options.authorize();
    return !this.closed && current && fresh(current.checked,current.until) && Date.now()<this.grant.until &&
      current.role===this.grant.role && current.channel===this.grant.channel &&
      current.hash===this.grant.hash && current.localEpoch===this.grant.localEpoch &&
      current.remoteEpoch===this.grant.remoteEpoch && current.until>=this.grant.until;
  }

  private async send(action:Event['action'],ref:string) {
    const {peer,port}=this.options;
    const msg:Event={scope:this.binding,action,ref,nonce:randomBytes(32).toString('hex'),
      checked:Date.now(),until:this.grant.until};
    if (federationDisabled() || !fresh(msg.checked,msg.until)) return;
    return signedPost(peer,port,{event:msg,proof:proof(peer,'request:'+JSON.stringify(msg))},{
      path:'/api/federation/peers',limit:512,timeout:2500,canonical:true,
      proof:body=>proof(peer,'response:'+msg.nonce+':'+body),
    });
  }

  // A bounded local timer, never a periodic inter-site request. Schedule
  // after completion so a slow query cannot build up a queue of checks.
  watch() {
    if (this.timer || this.closed) return;
    const run=async()=>{
      // A close the tracker did not confirm is retried until the grant expires.
      await (this.closed ? this.close(false) : this.tick().catch(()=>this.close(false))).catch(()=>undefined);
      if (!this.closed || (!this.closing && Date.now()<this.grant.until)) this.timer=setTimeout(run,750);
    };
    this.timer=setTimeout(run,250);
  }

  // The host schedules this locally. The first empty compact announce sets
  // a consumable bit. A timer alone can never cause a pull or extend a lease.
  async tick() {
    if (this.running || this.closed) return;
    this.running=true;
    try {
      const state=poll.safeParse(await this.options.control(this.binding,{action:'poll'}));
      if (!state.success || !await this.allowed()) return await this.close();
      if (!state.data.request || state.data.seed!==false || this.pulled || this.grant.role!=='leech') return;
      this.pulled=randomBytes(16).toString('hex');
      const result=sample.safeParse(await this.send('pull',this.pulled));
      if (!result.success || result.data.ref!==this.pulled || result.data.until>this.grant.until ||
          result.data.until<=Date.now() || !await this.allowed()) return await this.close();
      ack.parse(await this.options.control(this.binding,{action:'deliver',addr:result.data.addr,
        until:Math.min(result.data.until,state.data.until)}));
    } catch {
      await this.close();
    } finally { this.running=false; }
  }

  // Verify a canonical message before consulting any policy or returning data.
  async receive(raw:string) {
    if (this.closed || Buffer.byteLength(raw)>1024) return null;
    let input:unknown;
    try { input=JSON.parse(raw); } catch { return null; }
    const parsed=envelope.safeParse(input);
    if (!parsed.success || JSON.stringify(parsed.data)!==raw) return null;
    const {event:msg,proof:mac}=parsed.data;
    const {peer,control}=this.options;
    const expected=proof(peer,'request:'+JSON.stringify(msg));
    const reverse={...this.binding,local:this.binding.remote,remote:this.binding.local};
    if (!timingSafeEqual(Buffer.from(mac),Buffer.from(expected)) || !fresh(msg.checked,msg.until) ||
        JSON.stringify(msg.scope)!==JSON.stringify(reverse)) return null;
    const reply=(value:unknown)=>{
      const body=JSON.stringify(value);
      return {body,proof:proof(peer,'response:'+msg.nonce+':'+body)};
    };
    if (msg.action==='revoke') {
      if (msg.ref!==this.pulled) return null;
      await this.close(false);
      return reply({ok:true});
    }
    if (this.served || this.grant.role!=='seed') return null;
    this.served=msg.ref; // consume before any await, including concurrent replays
    if (!await this.allowed()) return null;
    const current=offered.safeParse(await control(this.binding,{action:'sample'}));
    if (!current.success || !await this.allowed()) return null;
    const until=Math.min(msg.until,this.grant.until,current.data.until);
    if (until<=Date.now()) return null;
    return reply({ref:msg.ref,addr:current.data.addr,role:'seed',until});
  }

  // Stops all peer work at once. The promise is kept only once the local
  // tracker has answered, so that a failed cleanup can be tried again.
  close(notify=true) {
    this.closed=true;
    return this.closing??=this.finish(notify).catch(error=>{
      this.closing=undefined;
      throw error;
    });
  }
  private async finish(notify:boolean) {
    await this.options.control(this.binding,{action:'close'});
    clearTimeout(this.timer); // Until then, the watch loop retries.
    if (notify && !federationDisabled() && this.served && Date.now()<this.grant.until && await this.options.canNotify()) {
      // No durable retries or payload logs. The original expiry remains final.
      await this.send('revoke',this.served).catch(()=>undefined);
    }
  }
}
