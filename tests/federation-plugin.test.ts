import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INTERVAL } from '../server/federation/protocol';
import { federationScheduler } from '../server/federation/scheduler';

const state = vi.hoisted(() => ({
  select: vi.fn(), hold: vi.fn(), active: vi.fn(), execute: vi.fn(),
  loadPeers: vi.fn(), synchronize: vi.fn(), exchange: vi.fn(),
}));
vi.mock('../server/db', async () => ({
  schema: await import('../server/db/schema'),
  db: { select: state.select, execute: state.execute },
}));
vi.mock('../server/tracker/client', () => ({ invalidateTrackerTorrents:vi.fn() }));
vi.mock('../server/federation/pairing', () => ({ loadPeers:state.loadPeers }));
vi.mock('../server/federation/scheduler', () => ({ federationScheduler:{}, synchronize:state.synchronize }));
vi.mock('../server/federation/transport', () => ({ exchange:state.exchange }));

// Load the real Nitro plugin with just its lifecycle hook and DB reads replaced.
async function start() {
  let close: (() => void) | undefined;
  const app = { hooks:{ hook(name:string, cb:()=>void) { if (name==='close') close=cb; } } };
  let init: ((application:typeof app)=>Promise<void>) | undefined;
  vi.stubGlobal('defineNitroPlugin', (plugin:typeof init) => { init=plugin; return plugin; });
  vi.stubGlobal('useRuntimeConfig', () => ({appSecret:'fixture'}));
  await import('../server/plugins/federation');
  if (!init) throw new Error('Plugin not registered');
  await init(app);
  return () => close?.();
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubEnv('TRACKARR_DEMO','false');
  vi.stubEnv('FEDERATION_DISABLED','false');
  vi.stubEnv('FEDERATION_PEERS','');
  state.hold.mockResolvedValue([]);
  state.active.mockResolvedValue([]);
  state.execute.mockResolvedValue([]);
  state.loadPeers.mockResolvedValue({peers:[{id:'one'}]});
  state.synchronize.mockResolvedValue(undefined);
  state.select.mockImplementation((projection?:unknown) => ({
    from:()=>({where:()=>projection ? {limit:state.hold} : state.active()}),
  }));
});
afterEach(() => {
  delete federationScheduler.wake;
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe('federation plugin lifecycle', () => {
  it.each(['FEDERATION_DISABLED','TRACKARR_DEMO'])('does not even poll the database with %s', async key => {
    vi.stubEnv(key,'true');
    await start();
    await vi.advanceTimersByTimeAsync(24*60*60*1000);
    expect(federationScheduler.wake).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    expect(state.select).not.toHaveBeenCalled();
    expect(state.loadPeers).not.toHaveBeenCalled();
    expect(state.synchronize).not.toHaveBeenCalled();
    expect(state.exchange).not.toHaveBeenCalled();
  });

  it.each(['restored','unavailable'])('stays dormant when the startup guard is %s', async reason => {
    vi.spyOn(console,'warn').mockImplementation(()=>{});
    if (reason==='restored') state.hold.mockResolvedValue([{key:'federation_restore_hold'}]);
    else state.hold.mockRejectedValue(new Error('Unavailable'));
    await start();
    expect(process.env.FEDERATION_DISABLED).toBe('true');
    expect(federationScheduler.wake).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    expect(state.active).not.toHaveBeenCalled();
    expect(state.synchronize).not.toHaveBeenCalled();
  });

  it('sleeps after one empty scan, wakes once on approval and stops after the last link', async () => {
    const close = await start();
    await vi.advanceTimersByTimeAsync(24*60*60*1000);
    expect(state.hold).toHaveBeenCalledOnce();
    expect(state.active).toHaveBeenCalledOnce();
    expect(state.execute).not.toHaveBeenCalled();
    expect(state.loadPeers).not.toHaveBeenCalled();
    expect(state.synchronize).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);

    state.active.mockResolvedValueOnce([{id:'one'}]);
    federationScheduler.wake?.();
    federationScheduler.wake?.();
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(3*INTERVAL);
    expect(state.synchronize).toHaveBeenCalledOnce();
    expect(state.active).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
    federationScheduler.wake?.();
    close();
    expect(federationScheduler.wake).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
});
