import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { choiceCommand, compatible, scopeCommand, type Eligibility } from '../server/federation/peerConsent';
import { requestSchema } from '../server/federation/protocol';
import { pilotNotice } from '../shared/utils/peerConsent';
import { hintKey } from '../app/utils/featureHints';

const now=40000;
const left:Eligibility={channel:'a'.repeat(64),hash:'c'.repeat(40),localEpoch:'a',remoteEpoch:'b',
  role:'leech',checked:now-1000,until:now+29000};
const right:Eligibility={...left,localEpoch:'b',remoteEpoch:'a',role:'seed'};
const scope=randomUUID();
const join={action:'join',scope,notice:pilotNotice,confirm:true};

describe('local-only peer consent pilot',()=>{
  it('requires two current decisions for the same direct link and exact torrent',()=>{
    expect(compatible(left,right,now)).toBe(true);
    expect(compatible(right,left,now)).toBe(true);
    for (const change of [{channel:'b'.repeat(64)},{hash:'f'.repeat(40)},{localEpoch:'c'},
      {remoteEpoch:'c'},{until:now},{checked:now+1},{until:now+29001}]) {
      const other={...right,...change};
      expect(compatible(left,other,now)).toBe(false);
      expect(compatible(other,left,now)).toBe(false);
    }
    expect(compatible(left,null,now)).toBe(false);
    expect(compatible(null,right,now)).toBe(false);
    expect(compatible({...left,role:'seed'},right,now)).toBe(false);
    expect(compatible(left,right,left.until)).toBe(false);
  });

  it('separates changes by audience and requires the exact notice and explicit choice',()=>{
    const offer={action:'open',linkId:left.channel,categoryId:'music',generation:randomUUID(),confirm:true};
    expect(scopeCommand.safeParse(offer).success).toBe(true);
    expect(choiceCommand.safeParse(offer).success).toBe(false);
    expect(scopeCommand.safeParse(join).success).toBe(false);
    expect(choiceCommand.safeParse(join).success).toBe(true);
    for (const values of [{userId:'other'},{notice:0},{notice:pilotNotice+1},{confirm:false},
      {confirm:undefined},{scope:'*'},{days:360},{linkId:left.channel},{ip:'192.0.2.1'}]) {
      expect(choiceCommand.safeParse({...join,...values}).success).toBe(false);
    }
    expect(hintKey('peerScopes',{id:'member'},false)).toBeNull();
    expect(hintKey('peerChoice',{id:'member'},false)).toBeNull();
    expect(hintKey('peerChoice',{id:'admin',isAdmin:true},false)).toBeTruthy();
  });

  it('cannot put choices, peer requests or addresses on the catalogue channel',()=>{
    for (const input of [join,{action:'peers',hash:left.hash},{action:'canary',...left},
      {action:'list',after:'',check:[],address:'192.0.2.123'},{action:'get',hashes:[left.hash],port:1234}]) {
      expect(requestSchema.safeParse(input).success).toBe(false);
    }
  });
});
