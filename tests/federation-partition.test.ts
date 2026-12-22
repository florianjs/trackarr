import { describe, expect, it } from 'vitest';
import { corpus, sha256, summary } from './federation/partition/metrics';
import { batchComparisons, checkHandlers, remoteComparisons, remotePlan, serverPeriods } from './federation/partition/handler';
import { readSummary } from './federation/partition/reads';
import { batchPlan, leadMs, peakKeys, warmupOffsets, warmupPlan, warmupStats } from './federation/partition/warmup';
import { arrivals, checkTraffic, comparisons, plan, rates, recoveryBatches, timingPlan, type Window } from './federation/partition/workload';
import { assignment } from './federation/partition/asymmetric';
import { checkHosts, estimateClock } from './federation/partition/split';
import { checkLocalSamples, localComparisons, localPlan, phases, type LocalSamples } from './federation/partition/local';

describe('federation partition measurements',()=>{
  it('requires three distinct SSH aliases for separate generators and trackers',()=>{
    checkHosts(['first','second','tracker-01']);
    for (const hosts of [['one','two'],['one','two','two'],['one','two','-oProxyCommand'],['one','two','host extra']]) {
      expect(()=>checkHosts(hosts)).toThrow();
    }
  });

  it('uses the fastest round trip and rejects unbounded or inconsistent generator clocks',()=>{
    const probes=[100,110,24,80,40].map((rtt,i)=>({
      sent:1000+200*i,received:1000+200*i+rtt,remote:1000+200*i+99_000+rtt/2,
    }));
    probes[0]!.remote+=10;
    expect(estimateClock(probes)).toEqual({offsetMs:99_000,rttMs:24});
    expect(estimateClock(probes.map(p=>({...p,remote:p.remote-100_000}))).offsetMs).toBe(-1000);
    expect(()=>estimateClock(probes.slice(1))).toThrow();
    expect(()=>estimateClock(probes.map(p=>({...p,received:p.received+500})))).toThrow();
    probes[0]!.remote+=2000;
    expect(()=>estimateClock(probes)).toThrow();
  });

  it('pins the exact inputs of the short and full exercises outside the databases',()=>{
    const full = corpus(6);
    expect(new Set(full.map(row=>row.hash)).size).toBe(18);
    expect(full.filter(row=>row.wave<2)).toEqual(corpus(2));
    expect(sha256(JSON.stringify(full)+'\n')).toBe('9082590a5ba0a5f73572189bf713340fdf83780a4a09bf60244631506725d3da');
    expect(sha256(JSON.stringify(corpus(2))+'\n')).toBe('0d2ca8e8252220519f45a118fd2cb23c6e3b5964671ea22e410ed9c8af6a2549');
  });

  it('uses the nearest rank, keeps outliers and leaves the raw samples in order',()=>{
    const values = Array.from({length:200},(_,i)=>200-i);
    values[0] = 10000;
    expect(summary(values)).toEqual({n:200,p50:100,p95:190,p99:198,max:10000});
    expect(values[0]).toBe(10000);
    expect(summary([8.25])).toEqual({n:1,p50:8.25,p95:8.25,p99:8.25,max:8.25});
    for (const invalid of [[],[NaN],[Infinity],[-1]]) expect(()=>summary(invalid)).toThrow();
  });
});

describe('concurrent HTTP and recovery workload',()=>{
  it('splits capacity equally between successors without raising B when C slows',()=>{
    for (const recipient of [0,1]) {
      const plan=Array.from({length:recoveryBatches},(_,index)=>assignment(index,recipient));
      expect(plan.slice(0,4).filter(t=>t.slot===0)).toEqual([{slot:0,perSecond:1}]);
      expect(plan.slice(0,4).filter(t=>t.slot===1)).toEqual(Array(3).fill({slot:1,perSecond:3}));
      for (const slot of [0,1]) {
        expect(plan.slice(4).filter(t=>t.slot===slot)).toEqual(Array(2).fill({slot,perSecond:1}));
      }
    }
    expect(()=>assignment(8,0)).toThrow();
    expect(()=>assignment(0,2)).toThrow();
  });

  it('pins the catalogue publications for all load sequences',()=>{
    expect(sha256(JSON.stringify(corpus(4))+'\n')).toBe('850accd3230aff0c7994cebcc4c310d80a03bb24f9ae222cff72527fcf7ac6ce');
    expect(sha256(JSON.stringify(corpus(8))+'\n')).toBe('70852eecc3c925fbdf3d9c9242b1f326301d94fae28727bcc53d45f75ae57b64');
    expect(sha256(JSON.stringify(corpus(timingPlan.length))+'\n')).toBe('3ed3ef7602b69504b842ec97a5ca7ff8eb6f577719304afeb4dcefc2680f4219');
  });

  function fixture():Window[] {
    return plan.map((rebuilding,i)=>({
      rebuilding,blocked:i%2===1,traffic:{start:0,end:8000,sites:(['a','b','c'] as const).map(name=>{
        const n=9*rates[name];
        return {name,latency:Array<number>(n).fill(1),lag:Array<number>(n).fill(0),bytes:71*n};
      })},
    }));
  }

  it('pairs local generators by site, route and recovery without mixing handler and HTTP times',()=>{
    const windows=localPlan.map(({layout},i)=>{
      const step=localPlan.slice(0,i).filter(w=>w.layout===layout).length;
      const w=fixture()[step]!;
      const sites=w.traffic.sites.map(s=>{
        const n=s.latency.length;
        const delayed=w.rebuilding && s.name==='b';
        return {...s,latency:Array<number>(n).fill(delayed && layout==='shared'?1.5:1),
          handlerUs:Array<number>(n).fill(delayed && layout==='isolated'?200:100)};
      });
      return {...w,traffic:{...w.traffic,layout,sites}};
    });
    for (const blocked of [false,true]) {
      for (const rebuilding of [false,true]) {
        const order=localPlan.filter((w,i)=>Boolean(i%2)===blocked && (w.timing.recoveryAt!==null)===rebuilding);
        expect(order).toHaveLength(4);
        expect(order[0]!.layout).not.toEqual(order[1]!.layout);
        expect(order[2]!.layout).toEqual(order[1]!.layout);
        expect(order[3]!.layout).toEqual(order[0]!.layout);
      }
    }
    for (const layout of ['shared','isolated']) {
      expect(localPlan.filter(w=>w.layout===layout).map(w=>w.timing.recoveryAt!==null)).toEqual(plan);
    }
    const [shared,isolated]=localComparisons(windows);
    expect(shared!.client.filter(r=>r.over).map(r=>r.name)).toEqual(['b','b']);
    expect(shared!.handler.some(r=>r.over)).toBe(false);
    expect(isolated!.client.some(r=>r.over)).toBe(false);
    expect(isolated!.handler.filter(r=>r.over).map(r=>r.name)).toEqual(['b','b']);
    expect(()=>localComparisons(windows.slice(1))).toThrow();
    windows[0]!.traffic.sites[0]!.handlerUs.pop();
    expect(()=>localComparisons(windows)).toThrow();
  });

  it('computes the remainder per request, including the slowest requests',()=>{
    const s:LocalSamples={name:'b',latency:[5,8,7],handlerUs:[4000,1000,5000],
      headersMs:[4.5,6,6],lag:[1,2,3],arrivalUs:[1,2,3],reads:[],bytes:213};
    checkLocalSamples([s]);
    const {headersMs,...missing}=s;
    expect(()=>checkLocalSamples([missing])).toThrow();
    expect(()=>phases({...s,headersMs:headersMs.slice(1)})).toThrow();
    expect(phases(s)).toMatchObject({outsideMs:{p99:7},beforeHeadersOutsideMs:{p99:5},
      afterHeadersMs:{p99:2},slowest:{count:1,handlerShare:0.125}});
    expect(()=>phases({...s,headersMs:[3,6,6]})).toThrow();
    expect(()=>phases({...s,headersMs:[4.5,9,6]})).toThrow();
    expect(()=>phases({...s,handlerUs:[4000,0,5000]})).toThrow();
  });

  it('schedules a double first second followed by seven steady seconds per site',()=>{
    for (const rate of Object.values(rates)) {
      const due=arrivals(rate);
      expect(due).toHaveLength(9*rate);
      expect(new Set(due).size).toBe(due.length);
      expect(due[0]).toBe(0);
      for (let second=0;second<8;second++) {
        expect(due.filter(t=>Math.floor(t/1000)===second)).toHaveLength(second?rate:rate*2);
      }
    }
  });

  it('keeps outage controls separate and detects drift and slow responses',()=>{
    const windows=fixture();
    const clean=comparisons(windows);
    expect(clean).toHaveLength(6);
    expect(clean.every(r=>!r.noisy && !r.over)).toBe(true);
    expect(comparisons(windows.slice(0,4)).every(r=>r.noisy===null)).toBe(true);
    windows[6]!.traffic.sites[0]!.latency.fill(1.2);
    windows[1]!.traffic.sites[1]!.latency.fill(1.3);
    const result=comparisons(windows);
    expect(result.filter(r=>r.noisy)).toMatchObject([{name:'a',blocked:false}]);
    expect(result.filter(r=>r.over)).toMatchObject([{name:'b',blocked:true}]);
  });

  it('mirrors each network condition and schedules 96 deliveries per recipient',()=>{
    expect(timingPlan).toHaveLength(20);
    for (const parity of [0,1]) {
      const order=timingPlan.filter((_,i)=>i%2===parity);
      expect(order.slice(5)).toEqual(order.slice(0,5).reverse());
      expect(order.slice(0,5).map(t=>[t.burstAt,t.recoveryAt]).sort()).toEqual(
        [[0,null],[0,0],[0,2],[2,null],[2,0]]);
    }
    expect(timingPlan.filter(t=>t.recoveryAt!==null).length*recoveryBatches).toBe(96);
  });

  it('keeps volume constant and matches controls by burst time, link state and site',()=>{
    const windows:Window[]=timingPlan.map((timing,i)=>{
      const sites=(['a','b','c'] as const).map(name=>{
        const rate=rates[name];
        const due=arrivals(rate,timing);
        expect(due).toHaveLength(11*rate);
        expect(due.every((t,j)=>t>=0 && t<10000 && (!j || due[j-1]!<t))).toBe(true);
        const lag=due.map(t=>Math.floor(t/1000));
        const latency=lag.map(second=>second===timing.burstAt ? 2+timing.burstAt : 1);
        return {name,latency,lag,bytes:71*due.length};
      });
      const traffic={start:0,end:10000,sites};
      const stats=checkTraffic(traffic,timing);
      expect(stats[0]!.burst).toMatchObject({n:1000,p99:2+timing.burstAt});
      expect(stats[0]!.steady).toMatchObject({n:4500,max:1});
      if(i%2 && timing.recoveryAt===2) sites[0]!.latency.fill(5,1500,2000);
      return {blocked:i%2===1,rebuilding:timing.recoveryAt!==null,traffic};
    });
    const result=comparisons(windows,true);
    expect(result).toHaveLength(18);
    expect(result.filter(row=>row.noisy)).toHaveLength(0);
    expect(result.filter(row=>row.over)).toMatchObject([
      {name:'a',blocked:true,timing:{burstAt:0,recoveryAt:2},baseline:{p99:2},recovery:{p99:5}},
    ]);
    for (const row of result) {
      expect(row.bySecond).toHaveLength(10);
      for (const {second,baseline,recovery} of row.bySecond!) {
        const n=rates[row.name]*(second===row.timing!.burstAt?4:2);
        expect(baseline.lag).toMatchObject({n,p50:second,max:second});
        expect(recovery.lag).toEqual(baseline.lag);
      }
    }
    expect(()=>comparisons(windows.slice(0,-1),true)).toThrow();
  });

  it('rejects a missing run, dropped responses, wrong phase or site order',()=>{
    expect(()=>comparisons(fixture().slice(1))).toThrow();
    const windows=fixture();
    windows[0]!.traffic.sites[0]!.latency.pop();
    expect(()=>comparisons(windows)).toThrow();
    const swapped=fixture();
    swapped[0]!.traffic.sites.reverse();
    expect(()=>comparisons(swapped)).toThrow();
    const phase=fixture();
    phase[0]!.rebuilding=true;
    expect(()=>comparisons(phase)).toThrow();
  });
});

describe('isolated announce generators',()=>{
  it('compares four batches of eight with both extremes using shared controls',()=>{
    const offsets=warmupOffsets('batched');
    expect(offsets).toEqual([700,2300,3900,5500].flatMap(t=>Array(8).fill(t)));
    expect(offsets.reduce((a,b)=>a+b)/offsets.length).toBe(3100);
    expect(batchPlan.length*recoveryBatches).toBeLessThanOrEqual(100);
    const windows=batchPlan.map((mode,i)=>({
      rebuilding:true,blocked:i%2===1,traffic:{start:0,end:10000,sites:(['a','b','c'] as const).map(name=>{
        const n=rates[name]*11;
        const duration={grouped:20,batched:15,staggered:30}[mode];
        return {name,latency:Array<number>(n).fill(duration),lag:Array<number>(n).fill(1),bytes:n*71,
          handlerUs:Array<number>(n).fill(duration)};
      })},
    }));
    const {batched,staggered}=batchComparisons(windows);
    for (const kind of ['client','handler'] as const) {
      expect(batched[kind].every(x=>x.delta99===-25 && !x.over)).toBe(true);
      expect(staggered[kind].every(x=>x.delta99===50 && x.over)).toBe(true);
      expect(batched[kind].map(x=>x.baseline)).toEqual(staggered[kind].map(x=>x.baseline));
    }
    expect(()=>batchComparisons(windows.slice(2))).toThrow();
  });

  it('compares grouped and staggered starts at equal mean age in both link states',()=>{
    const grouped=warmupOffsets('grouped'),spread=warmupOffsets('staggered');
    expect(grouped).toEqual(Array(32).fill(3100));
    expect(spread).toEqual(Array.from({length:32},(_,i)=>200*i));
    expect(spread.reduce((a,b)=>a+b)).toBe(grouped.reduce((a,b)=>a+b));
    for (const parity of [0,1]) {
      expect(warmupPlan.filter((_,i)=>i%2===parity)).toEqual(['grouped','staggered','staggered','grouped']);
    }
    const windows=warmupPlan.map((mode,i)=>({
      rebuilding:true,blocked:i%2===1,traffic:{start:0,end:10000,sites:(['a','b','c'] as const).map(name=>{
        const n=rates[name]*11;
        return {name,latency:Array<number>(n).fill(20),lag:Array<number>(n).fill(1),bytes:n*71,
          handlerUs:Array<number>(n).fill(mode==='grouped'?12:9)};
      })},
    }));
    const {client,handler}=remoteComparisons(windows,true);
    expect(handler).toHaveLength(6);
    expect(handler.every(r=>r.delta99===-25 && !r.noisy)).toBe(true);
    expect(client.every(r=>r.delta99===0)).toBe(true);
    windows[3]!.rebuilding=false;
    expect(()=>remoteComparisons(windows,true)).toThrow();
  });

  it('counts keys across bucket boundaries in sliding half-open intervals',()=>{
    const events=[{startUs:100_001,keys:3},{startUs:99_999,keys:4},{startUs:199_999,keys:2}];
    expect(peakKeys(events,100_000)).toBe(7);
    expect(peakKeys(events,100_001)).toBe(9);
    expect(peakKeys([],100_000)).toBe(0);
    expect(()=>peakKeys(events,0)).toThrow();
    expect(events[0]!.keys).toBe(3);
  });

  it('requires every primed torrent to reload at the expected age',()=>{
    const seed=warmupOffsets('staggered').map(t=>(t+1000)*1000);
    const arrivalUs=seed.map(t=>t+30_050_000);
    const site={name:'a' as const,latency:seed.map(()=>1),lag:seed.map(()=>0),socketWaitMs:seed.map(()=>0.2),
      handlerUs:seed.map(()=>100),bytes:32*71,arrivalUs,reads:seed.map(()=>[10,50000,0,3,2])};
    const events=arrivalUs.map(startUs=>({kind:'torrent',startUs,durationNs:20000,keys:1,completed:true}));
    const trace=readSummary(site,{events,dropped:0});
    const run=()=>warmupStats(site,trace,1000+leadMs,seed,'staggered');
    expect(run()).toMatchObject({keys:32,peak100ms:1,peak1s:5,maxErrorMs:0,loadWaitUs:{p99:50}});
    seed[1]!+=1000_000;
    expect(run).toThrow();
    seed[1]!-=1000_000;
    site.reads[0]![4]=0;
    expect(run).toThrow();
  });

  it('distinguishes coalesced lookups, warmup batches and settings reloads',()=>{
    const site={name:'a' as const,latency:[5,5,5],handlerUs:[20,12,16],lag:[0,0,0],bytes:213,
      arrivalUs:[10000,10005,10008],reads:[[500,12000,0,3,2],[50,7000,0,3,0],[150,5000,3500,7,6]]};
    const event={kind:'torrent',startUs:10008,durationNs:3500,keys:2,completed:true};
    const events=[{...event,startUs:1000,keys:1},event,{...event,kind:'snatch',keys:1},
      {...event,kind:'settings',startUs:9999,keys:0}];
    const result=readSummary(site,{events,dropped:0});
    expect(result.events).toHaveLength(4);
    expect(result.settings).toBe(1);
    expect(result.caches).toMatchObject([
      {kind:'user',loads:0,batches:0,dbUs:null,waitUs:{n:3}},
      {kind:'torrent',loads:2,batches:1,keys:2,dbUs:{n:1,p95:3.5},waitUs:{n:3,max:12}},
      {kind:'snatch',loads:1,batches:1,waitUs:{n:1}},
    ]);
  });

  it('fails closed on telemetry loss, unmatched reads, inconsistent times or unexpected fields',()=>{
    const site={name:'b' as const,latency:[1],handlerUs:[10],lag:[0],bytes:71,arrivalUs:[100],
      reads:[[100,100,0,3,1]]};
    const event={kind:'user',startUs:101,durationNs:10,keys:1,completed:true};
    const journal={events:[event],dropped:0};
    for (const invalid of [{...journal,dropped:1},{...journal,events:[]},
      ...[{completed:false},{keys:129},{identifier:'forbidden'}].map(field=>({events:[{...event,...field}],dropped:0}))]) {
      expect(()=>readSummary(site,invalid)).toThrow();
    }
    for (const reads of [[],[[10000,100,0,3,1]],[[100,100,1,3,1]],[[100,100,0,3,5]]]) {
      expect(()=>readSummary({...site,reads},journal)).toThrow();
    }
  });

  it('keeps handler microseconds separate from round trips and client lag in milliseconds',()=>{
    const windows=remotePlan.map(({recoveryAt},i)=>{
      const sites=(['a','b','c'] as const).map(name=>{
        const n=rates[name]*11;
        const slow=recoveryAt!==null && name==='c' && i%2===1;
        return {name,latency:Array<number>(n).fill(25),handlerUs:Array<number>(n).fill(slow?13:10),
          lag:Array<number>(n).fill(0.5),bytes:n*71};
      });
      return {blocked:i%2===1,rebuilding:recoveryAt!==null,traffic:{sites,start:0,end:10000}};
    });
    expect(sha256(JSON.stringify(corpus(windows.length))+'\n')).toBe('843e024a03d4f928a4d607bcfd1a3fc1b1089f87cfa72073dd7590c141e4d6c5');
    for (const cut of [false,true]) {
      expect(windows.filter(w=>w.blocked===cut).map(w=>w.rebuilding)).toEqual([false,true,false,false,true,false]);
    }
    const {client,handler}=remoteComparisons(windows);
    expect(client.every(r=>!r.over && r.baseline.p99===25)).toBe(true);
    expect(handler.filter(r=>r.over)).toMatchObject([
      {name:'c',blocked:true,baseline:{n:8800,p99:10},recovery:{n:4400,p99:13}},
    ]);
    expect(handler[0]!.bySecond![0]!.baseline.lag.p95).toBe(0.5);
    expect(()=>remoteComparisons(windows.slice(1))).toThrow();
    windows[0]!.traffic.sites[0]!.handlerUs.pop();
    expect(()=>remoteComparisons(windows)).toThrow();
  });

  it('uses the tracker clock for overlap, including out-of-order replies and edge samples',()=>{
    const sample={name:'a' as const,latency:[5,5,5,5],handlerUs:[2,4,8,16],lag:[0,0,0,0],bytes:284,
      arrivalUs:[990000,2200000,1500000,3010000]};
    const other={...sample,name:'b' as const,arrivalUs:[1100000,1800000,2300000,2900000]};
    const traffic={start:1000,end:3000,sites:[sample,other]};
    expect(checkHandlers(traffic)).toEqual({first:1100,last:2900});
    expect(serverPeriods([sample],1000,2)[0]).toMatchObject({
      outside:2,byArrivalSecondUs:[{n:1,p99:8},{n:1,p99:4}],
    });
    for(const handlerUs of [[1],[1,1,1,0],[1,1,1,NaN],[1,1,1,5001]]) {
      expect(()=>checkHandlers({...traffic,sites:[{...sample,handlerUs}]})).toThrow();
    }
    expect(()=>checkHandlers({...traffic,start:5000})).toThrow();
  });
});
