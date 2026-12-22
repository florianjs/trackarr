import { createHmac } from 'node:crypto';
import { afterEach,describe,expect,it,vi } from 'vitest';
import { PeerWindow,PeerBudget,type PeerControl } from '../server/federation/peerSamples';
import { signedPost } from '../server/federation/transport';
import { parsePartners,requestSchema } from '../server/federation/protocol';
import type { Eligibility } from '../server/federation/peerConsent';

vi.mock('../server/federation/transport',()=>({signedPost:vi.fn()}));
const peer=parsePartners('other.example@8.8.8.8@'+'ab'.repeat(32))[0]!;
const hash='f'.repeat(40);
const group='c'.repeat(32);
const client='d'.repeat(40);
const post=vi.mocked(signedPost);
afterEach(()=>{vi.resetAllMocks();});

async function setup(role:'seed'|'leech'='seed') {
  const grant:Eligibility={channel:peer.channel,localEpoch:'here',remoteEpoch:'there',
    hash,role,checked:Date.now(),until:Date.now()+15000};
  const calls:string[]=[];
  const control:PeerControl=async(_,cmd)=>{
    calls.push(String(cmd.action));
    if (cmd.action==='sample') return {ok:true,addr:'198.51.100.11:6881',until:grant.until};
    if (cmd.action==='poll') return {ok:true,request:true,seed:role==='seed',until:grant.until};
    return {ok:true};
  };
  const authority={current:grant as Eligibility|null};
  const options={peer,port:443,group,syntheticConsent:true as const,client,user:'local',control,
    authorize:async()=>authority.current,canNotify:async()=>true};
  const window=await PeerWindow.open(options,new PeerBudget());
  if (!window) throw new Error('test window');
  const scope={...window.binding,local:window.binding.remote,remote:window.binding.local};
  function pull(changes:Record<string,unknown>={}) {
    const event={scope,action:'pull',ref:'4'.repeat(32),nonce:'1'.repeat(64),checked:grant.checked,
      until:grant.until,...changes};
    const proof=createHmac('sha256',peer.key).update('trackarr.peers.lab.v1\nrequest:'+JSON.stringify(event)).digest('hex');
    return JSON.stringify({event,proof});
  }
  return {window,options,calls,authority,grant,pull,scope};
}

describe('ephemeral peer samples',()=>{
  it('reserves one attempt per link and hash, with a separate bounded share for neighbours',()=>{
    const budget=new PeerBudget();
    for (let site=0;site<8;site++) {
      for (let i=0;i<8;i++) expect(budget.reserve(String(site),String(i),1000)).toBe(true);
      expect(budget.reserve(String(site),'more',1000)).toBe(false);
    }
    expect(budget.reserve('new','hash',1000)).toBe(false);
    expect(budget.reserve('0','0',30999)).toBe(false);
    expect(budget.reserve('0','0',31000)).toBe(true);
  });

  it('rejects a pilot decision alone and requires fresh matching authority',async()=>{
    const {options,authority,grant,calls}=await setup();
    expect(await PeerWindow.open({...options,syntheticConsent:false},new PeerBudget())).toBeNull();
    for (const change of [{until:Date.now()},{checked:Date.now()+10000},
      {until:grant.checked+30001},{channel:'unrelated'}]) {
      authority.current={...grant,...change};
      expect(await PeerWindow.open(options,new PeerBudget())).toBeNull();
    }
    expect(calls).toEqual(['arm']);
  });

  it('authenticates the exact pair, hash, group and both epochs before any address lookup',async()=>{
    const {window,scope,pull,calls,grant}=await setup();
    expect(requestSchema.safeParse(JSON.parse(pull()).event).success).toBe(false);
    for (const raw of ['{',' '.repeat(1025),pull()+' ',pull().replace('pull','revoke'),
      pull({passkey:'no'}),pull({until:grant.checked+30001}),pull({checked:Date.now()+5000}),
      pull({until:grant.checked}),...Object.keys(scope).map(k=>pull({scope:{...scope,
        [k]:'b'.repeat(k==='hash'?40:32)}}))]) {
      expect(await window.receive(raw)).toBeNull();
    }
    expect(calls).toEqual(['arm']);
    const results=await Promise.all([window.receive(pull()),window.receive(pull())]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(calls).toEqual(['arm','sample']);
    expect(JSON.parse(results[0]!.body)).toEqual({ref:'4'.repeat(32),role:'seed',
      addr:'198.51.100.11:6881',until:grant.until});
    expect(await window.receive(pull({nonce:'5'.repeat(64)}))).toBeNull();
  });

  it('does not re-export an imported endpoint or respond with a stale generation',async()=>{
    const sink=await setup('leech');
    expect(await sink.window.receive(sink.pull())).toBeNull();
    const source=await setup();
    source.authority.current={...source.grant,remoteEpoch:'rotated'};
    expect(await source.window.receive(source.pull())).toBeNull();
    expect(source.calls).toEqual(['arm']);
    expect(sink.calls).toEqual(['arm']);
  });

  it('refuses partner accounting data on both directions even with an authenticated envelope',async()=>{
    const source=await setup('seed');
    const claims={uploaded:16_384_000,downloaded:16_384_000,snatches:1000,bonus:1000,seedTime:1000};
    for (const [field,value] of Object.entries(claims)) {
      expect(await source.window.receive(source.pull({[field]:value}))).toBeNull();
      const sink=await setup('leech');
      post.mockImplementationOnce(async(_,__,message)=>{
        const {event}=message as {event:{ref:string}};
        return {ref:event.ref,role:'seed',addr:'198.51.100.11:6881',until:sink.grant.until,[field]:value};
      });
      await sink.window.tick();
      expect(sink.calls).toEqual(['arm','poll','close']);
    }
    expect(source.calls).toEqual(['arm']);
  });

  it('drops a reply crossing a local withdrawal and coalesces concurrent pulls',async()=>{
    const {window,calls,grant,authority}=await setup('leech');
    post.mockImplementationOnce(async(_,__,message)=>{
      const {event}=message as {event:{ref:string}};
      authority.current=null;
      return {ref:event.ref,role:'seed',addr:'198.51.100.11:6881',until:grant.until};
    });
    await Promise.all([window.tick(),window.tick()]);
    expect(post).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['arm','poll','close']);
    await window.tick();
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('rejects substituted references, invalid addresses, extra fields and longer leases',async()=>{
    for (const change of [{ref:'wrong'},{addr:'127.0.0.1:1'},{addr:'198.51.100.255:65536'},
      {user:'foreign'},{role:'leech'},{until:Date.now()+40000}]) {
      const {window,calls,grant}=await setup('leech');
      post.mockImplementationOnce(async(_,__,message)=>{
        const {event}=message as {event:{ref:string}};
        return {ref:event.ref,role:'seed',addr:'198.51.100.11:6881',until:grant.until,...change};
      });
      await window.tick();
      expect(calls).toEqual(['arm','poll','close']);
    }
  });

  it('retries a local cleanup that the tracker did not confirm, without reopening the window',async()=>{
    const {window,options,calls,pull}=await setup();
    const answer=options.control;
    let down=true;
    options.control=async(scope,cmd)=>{
      if (cmd.action==='close' && down) { calls.push('refused'); throw new Error('offline'); }
      return answer(scope,cmd);
    };
    await expect(window.close(false)).rejects.toThrow('offline');
    expect(await window.receive(pull())).toBeNull();
    down=false;
    await Promise.all([window.close(false),window.close(false)]);
    await window.close(false);
    expect(calls).toEqual(['arm','refused','close']);
  });

  it('keeps retrying from the watch loop after an explicit close failed',async()=>{
    const {window,options,calls}=await setup();
    const answer=options.control;
    let down=true;
    options.control=async(scope,cmd)=>{
      if (cmd.action==='close' && down) { calls.push('refused'); throw new Error('offline'); }
      return answer(scope,cmd);
    };
    window.watch();
    await expect(window.close(false)).rejects.toThrow('offline');
    down=false;
    await vi.waitFor(()=>expect(calls).toEqual(['arm','refused','close']),{timeout:2000});
    await window.close(false);
    expect(calls).toHaveLength(3);
  });
});
