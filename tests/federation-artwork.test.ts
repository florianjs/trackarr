import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { checkIllustrations, galleryNames, illustrate } from '../server/federation/artwork';
import { checksum, grantSchema, MAX_ILLUSTRATED_BYTES } from '../server/federation/successionProof';
import { protectionSchema } from '../server/federation/storage';

const image = (width=24,height=18) => sharp({create:{width,height,channels:3,background:'#3b4881'}})
  .withMetadata({exif:{IFD0:{Copyright:'PRIVATE-CAMERA'}}}).webp().toBuffer();
const torrent=Buffer.from('torrent bytes checked separately by catalogCopy');

describe('illustrated storage',()=>{
  it('only accepts local gallery references and refuses partial or remote embeds',()=>{
    const name='shot-'+randomUUID()+'.webp';
    const path='/uploads/'+name;
    const gallery='[url='+path+'][img]'+path+'[/img][/url]';
    expect([...galleryNames(gallery+gallery)]).toEqual([name]);
    for (const invalid of ['[img]'+path,'[img]https://example.org/a[/img]','![poster](a)','<img src="a">']) {
      expect(()=>galleryNames(gallery+invalid)).toThrow();
    }
  });

  it('strips embedded metadata, scales down, and preserves every byte of the torrent',async()=>{
    const source=await image(1600,1200);
    expect(source.includes('PRIVATE-CAMERA')).toBe(true);
    const {bytes,artwork}=await illustrate(torrent,[{slot:'poster',data:source}]);
    expect(bytes.includes('PRIVATE-CAMERA')).toBe(false);
    const clean=await sharp(bytes.subarray(torrent.length)).metadata();
    expect(clean.exif).toBeUndefined();
    expect(clean.icc).toBeUndefined();
    expect(clean.width).toBeLessThanOrEqual(1440);
    expect(clean.height).toBeLessThanOrEqual(900);
    expect(await checkIllustrations(bytes,artwork)).toEqual(torrent);
  });

  it('refuses incomplete or excessive sets and invalid image data',async()=>{
    const data=await image();
    const item={slot:'poster',data};
    await expect(illustrate(torrent,[])).rejects.toThrow();
    await expect(illustrate(torrent,Array(15).fill(item))).rejects.toThrow();
    await expect(illustrate(Buffer.alloc(MAX_ILLUSTRATED_BYTES-1),[item])).rejects.toThrow();
    for (const invalid of [Buffer.from('not an image'),data.subarray(0,20),Buffer.alloc(1024*1024+1)]) {
      await expect(illustrate(torrent,[{...item,data:invalid}])).rejects.toThrow();
    }
  });

  it('requires all signed slots in order and rechecks the actual image format',async()=>{
    const data=await image();
    const {bytes,artwork}=await illustrate(torrent,[{slot:'poster',data},{slot:'banner',data:await image(40,20)}]);
    for (const damaged of [bytes.subarray(0,-1),Buffer.concat([bytes,Buffer.from('extra')])]) {
      await expect(checkIllustrations(damaged,artwork)).rejects.toThrow();
    }
    await expect(checkIllustrations(bytes,{...artwork,images:[...artwork.images].reverse()})).rejects.toThrow();
    // Even a matching digest does not authorize metadata-bearing WebP.
    await expect(checkIllustrations(Buffer.concat([torrent,data]),{...artwork,
      images:[{slot:'poster',bytes:data.length,digest:checksum(data)}]})).rejects.toThrow();
    const images=grantSchema.shape.body.shape.items.element.shape.artwork;
    for (const slots of [['poster','poster'],['banner','poster'],['shot-2'],['../poster'],['https://example.org/a']]) {
      expect(images.safeParse({...artwork,images:slots.map(slot=>({...artwork.images[0],slot}))}).success).toBe(false);
    }
  });

  it('requires explicit opt-in and rejects client-supplied image locations',()=>{
    const identity='a'.repeat(59)+'.'+'b'.repeat(59);
    const cmd={action:'seal',hash:'a'.repeat(40),keepers:[identity,identity],links:['a'.repeat(64),'b'.repeat(64)],
      groups:[{operator:'one',zone:'west'},{operator:'two',zone:'east'}],days:1,confirm:true};
    expect(protectionSchema.parse(cmd)).not.toHaveProperty('illustrated');
    expect(protectionSchema.safeParse({...cmd,illustrated:true}).success).toBe(true);
    expect(protectionSchema.safeParse({...cmd,illustrated:'true'}).success).toBe(false);
    expect(protectionSchema.safeParse({...cmd,illustrated:true,images:[randomUUID()]}).success).toBe(false);
  });
});
