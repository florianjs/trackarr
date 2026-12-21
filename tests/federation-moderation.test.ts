import bencode from 'bencode';
import { describe, expect, it } from 'vitest';
import { canAccessTorrent } from '../shared/utils/contentRights';
import { catalogCopy } from '../server/federation/protocol';
import { sameRelease } from '../server/federation/catalog';
import { normalizeTorrent } from '../server/utils/torrentFile';

describe('local moderation of federation proposals', () => {
  const member = {id:'viewer'};
  const staff = {...member,isModerator:true};
  const proposal = {isApproved:false,isActive:true,uploaderId:null};

  it('only staff can inspect a pending import and owners retain access to their own pending uploads', () => {
    expect(canAccessTorrent(member,proposal)).toBe(false);
    expect(canAccessTorrent(staff,proposal)).toBe(true);
    expect(canAccessTorrent(member,{...proposal,uploaderId:member.id})).toBe(true);
    expect(canAccessTorrent(member,{...proposal,isApproved:true})).toBe(true);
  });

  it('denies downloads after withdrawal, even for privileged actors and stale approval flags', () => {
    for (const actor of [member,staff,{...member,isAdmin:true}]) {
      for (const isApproved of [true,false]) {
        expect(canAccessTorrent(actor,{...proposal,isActive:false,isApproved})).toBe(false);
      }
    }
  });

  it('accepts different outer fields but never merges altered or incomplete info dictionaries', () => {
    const info = {name:'fixture',length:3,private:1,'piece length':16,pieces:Buffer.alloc(20)};
    const file = normalizeTorrent(bencode.encode({info}));
    const copy = catalogCopy(file.data,file.infoHash);
    expect(sameRelease(bencode.encode({info,comment:'private local note'}),copy)).toBe(true);
    expect(sameRelease(bencode.encode({info:{...info,source:'other'}}),copy)).toBe(false);
    expect(sameRelease(file.data,{...copy,torrent:Buffer.from('different')})).toBe(false);
    expect(sameRelease(null,copy)).toBe(false);
  });
});
