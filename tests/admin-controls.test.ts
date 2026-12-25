import { resolveScene, profileScenes } from '../shared/utils/profileScenes';
import { matchRelease, releaseFeatures } from '../shared/utils/mediaVersions';
import { describe, it, expect } from 'vitest';
import { DEFAULT_APPEARANCE, homeSchema, homeSections } from '../shared/utils/appearance';
import { categoryTree, flattenCategories } from '../shared/utils/categoryTree';
import { animatedCosmetic, bannerStyle, cosmeticTypes, nameColor, nameGradient, variants } from '../shared/utils/cosmetics';
import { resolvePurchase } from '../server/utils/bonus';
import { adminRoleSchema } from '../server/utils/schemas';

it('shows one backdrop: the banner, or the chosen scene, or the one matching the frame', () => {
  const outfit = {avatar_frame:15, profile_banner:27};
  expect(resolveScene('auto', {avatar_frame:15})).toBe('embers');
  expect(resolveScene('auto', {})).toBe('meteor');
  expect(resolveScene('none', {avatar_frame:15})).toBeUndefined();
  for (const scene of profileScenes) {
    expect(resolveScene(scene, {avatar_frame:15})).toBe(scene);
    expect(resolveScene(scene, outfit)).toBeUndefined();
  }
  expect(resolveScene('auto', outfit)).toBeUndefined();
});

describe('home composition', () => {
  const home = DEFAULT_APPEARANCE.home;
  it('respects legacy visibility, leaving extra sections opt-in', () => {
    const rows = homeSections({...home, hideRankings:true, hideAccount:true});
    expect(rows.filter(row=>row.visible).map(row=>row.id)).toEqual(['hero','shelf','welcome','latest','bounties','forum']);
  });
  it('retains the chosen order and hides any omitted blocks', () => {
    const sections = [{id:'comments',visible:true,panorama:false},{id:'hero',visible:true}];
    const saved = homeSchema.parse({...home,sections});
    expect(homeSections(saved).filter(b=>b.visible)).toEqual(sections);
    for (const invalid of [[],[...sections,...sections],[{id:'hero',visible:false}],[{id:'unknown',visible:true}]]) {
      expect(homeSchema.safeParse({...home, sections:invalid}).success).toBe(false);
    }
  });
});

it('nests categories independent of input order and expands just the requested branches', () => {
  const nodes = Array.from({length:50},(_,i)=>({id:String(i),name:'Cat'+i,parentId:i?String(i-1):null}));
  const roots = categoryTree(nodes.reverse());
  expect(flattenCategories(roots,new Set(['0','1']))).toHaveLength(3);
  const leaf = flattenCategories(roots).at(-1)!;
  expect(leaf.depth).toBe(49);
  expect(leaf.path.endsWith('Cat47 › Cat48 › Cat49')).toBe(true);
});

it('validates role conditions and never accepts a staff grant as a role privilege', () => {
  const role = { name:'Uploader', minUploads:3, minGib:2, priority:10, canComment:false };
  expect(adminRoleSchema.parse({...role, isAdmin:true})).toEqual(role);
  for (const minUploads of [-1,0.5,1000001]) expect(adminRoleSchema.safeParse({...role,minUploads}).success).toBe(false);
});

it.each(cosmeticTypes)('only grants listed %s designs', type => {
  const resolve = (value:number,isActive=true) => resolvePurchase({type,value,isActive},{canUseGifAvatar:false});
  variants[type].forEach((_,i)=>expect(resolve(i+1)).toEqual({ok:true,effect:{kind:'cosmetic',type,variant:i+1}}));
  expect(resolve(1,false).ok).toBe(false);
  for (const id of [-1,0,1.5,variants[type].length+1]) expect(resolve(id).ok).toBe(false);
});

it('keeps owned designs resolvable and uses animations after the first eight colors', () => {
  expect(variants.avatar_frame[14]).toBe('Diablo');
  variants.name_color.forEach((_,i) => {
    expect(animatedCosmetic('name_color',i+1)).toBe(i>=8);
    expect(!!nameColor(i+1)).toBe(i<8);
    expect(!!nameGradient(i+1)).toBe(i>=8);
  });
  variants.profile_banner.forEach((_,i) => expect(bannerStyle(i+1)).toBeTruthy());
});

describe('release matching', () => {
  const film = {name:'Lumière.2024.1080p',infoHash:'a',imdbId:'tt1234567',tvdbId:null,tmdbId:20,category:{name:'Movies'}};
  const other = {...film,infoHash:'b',name:'Lumière (2024) VFF 2160p'};
  it('respects conflicting IDs and treats title/year as a suggestion', () => {
    expect(matchRelease(film,other)).toBe('exact');
    expect(matchRelease(film,{...other,imdbId:'tt1000000'})).toBeUndefined();
    expect(matchRelease(film,{...other,imdbId:null,tmdbId:null})).toBe('suggested');
    expect(matchRelease(film,{...other,name:'Lumière 1997',imdbId:null,tmdbId:null})).toBeUndefined();
    expect(matchRelease(film,film)).toBeUndefined();
  });
  it('keeps seasons, episodes and TV/movie namespaces separate', () => {
    const tv = {...other,category:{name:'TV'},name:'Lumière S01E02'};
    expect(matchRelease(film,tv)).toBeUndefined();
    for (const name of ['S02E02','S01E03','S01','S01E02-E03','']) {
      expect(matchRelease(tv,{...tv,infoHash:'c',name})).toBeUndefined();
    }
    expect(matchRelease(tv,{...tv,infoHash:'c',name:'S01E02 VO 4K'})).toBe('exact');
  });
  it('reads technical markers without inferring an unspecified language', () => {
    const features = releaseFeatures('Film.2026.MULTI.VFF.2160p.HEVC.DTS-HD.MA.5.1');
    expect(features.languages).toEqual(['MULTI','VFF']);
    expect(features.codec).toEqual(['HEVC']);
    expect(features.audio).toEqual(['DTS-HD.MA.5.1']);
    expect(releaseFeatures('Film 4K').languages).toEqual([]);
  });
});
