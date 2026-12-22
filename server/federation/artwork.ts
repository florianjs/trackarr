import sharp from 'sharp';
import { eq, sql } from 'drizzle-orm';
import { detectImage } from '../../shared/utils/imageType';
import { torrentScreenshots as shots, uploads } from '../db/schema';
import { BANNER_NAME_RE, POSTER_NAME_RE } from '../utils/poster';
import { checksum, fingerprint, insist, MAX_ILLUSTRATED_BYTES, type Artwork } from './successionProof';
import type { Tx } from './receipts';

type Listing = { id:string; poster:string|null; banner:string|null; description:string|null };
type Source = { slot:string; data:Buffer };
const maxInput = 1024*1024;
const maxPixels = 4_000_000;
const options = {limitInputPixels:maxPixels,animated:false,failOn:'warning' as const};

export function galleryNames(description:string) {
  const names=new Set<string>();
  const rest=description.replace(/\[img\]\/uploads\/(shot-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.webp)\[\/img\]/gi,
    (_,name:string)=>{ names.add(name); return ''; });
  // Only the native gallery syntax can be matched against local attachments.
  insist(!/\[\/?img\b|<img\b|!\[/i.test(rest) && names.size<=12);
  return names;
}

// Only locally attached images qualify. A dangling gallery reference, a
// hidden attachment or a remote embed must never silently shrink the set.
export async function localImages(tx:Tx,row:Listing,lock=false) {
  const sources:Source[]=[];
  for (const slot of ['poster','banner'] as const) {
    const name=row[slot];
    if (name===null) continue;
    insist((slot==='poster'?POSTER_NAME_RE:BANNER_NAME_RE).test(name));
    const query=tx.select({data:sql<Buffer|null>`case when octet_length(${uploads.data}) <= ${maxInput} then ${uploads.data} end`})
      .from(uploads).where(eq(uploads.name,name));
    const [image]=await (lock ? query.for('share') : query);
    insist(image?.data?.length);
    sources.push({slot,data:image.data});
  }
  const gallery=galleryNames(row.description ?? '');
  const query=tx.select({name:shots.name,data:sql<Buffer|null>`case when octet_length(${shots.data}) <= ${maxInput} then ${shots.data} end`})
    .from(shots).where(eq(shots.torrentId,row.id)).limit(13);
  const attached=await (lock ? query.for('share') : query);
  insist(attached.length===gallery.size);
  let index=0;
  for (const name of gallery) {
    const image=attached.find(s=>s.name===name);
    insist(image?.data?.length);
    sources.push({slot:'shot-'+(++index),data:image.data});
  }
  insist(sources.length && sources.reduce((n,s)=>n+s.data.length,0)<=4*maxInput);
  return sources;
}

// Bind the local revision without transmitting filenames, URLs, descriptions
// or raw EXIF. The signed per-slot digests below cover the sanitized bytes.
export function sourceDigest(sources:Source[]) {
  return fingerprint(sources.map(({slot,data})=>[slot,checksum(data)]));
}

async function decoder(bytes:Buffer,clean:boolean) {
  const type=detectImage(bytes);
  insist(type?.kind==='webp' && !type.animated && bytes.readUInt32LE(4)+8===bytes.length);
  const image=sharp(bytes,options);
  const meta=await image.metadata();
  insist(meta.format==='webp' && (meta.pages ?? 1)===1 && meta.width*meta.height<=maxPixels);
  if (clean) {
    insist(meta.width<=1440 && meta.height<=900 && !meta.exif && !meta.xmp && !meta.icc && !meta.iptc);
    // Reject extra RIFF chunks even if the decoder ignores their contents.
    let at=12;
    while (at<bytes.length) {
      insist(at+8<=bytes.length && ['VP8 ','VP8L','VP8X','ALPH'].includes(bytes.toString('latin1',at,at+4)));
      const size=bytes.readUInt32LE(at+4);
      at+=8+size+(size%2);
    }
    insist(at===bytes.length);
  }
  return image;
}

export async function illustrate(torrent:Buffer,sources:Source[]) {
  insist(sources.length>0 && sources.length<=14);
  const parts=[torrent];
  const artwork:Artwork={source:sourceDigest(sources),images:[]};
  let total=torrent.length;
  for (const {slot,data} of sources) {
    insist(data.length<=maxInput && total<MAX_ILLUSTRATED_BYTES);
    const image=await decoder(data,false);
    const bytes=await image.rotate().resize({width:1440,height:900,fit:'inside',withoutEnlargement:true})
      .webp({quality:80,effort:4}).toBuffer();
    total+=bytes.length;
    insist(total<=MAX_ILLUSTRATED_BYTES);
    artwork.images.push({slot,bytes:bytes.length,digest:checksum(bytes)});
    parts.push(bytes);
  }
  return {artwork,bytes:Buffer.concat(parts)};
}

// The signed manifest supplies every boundary. Removing, replacing, appending
// or reordering even one byte must fail the receipt for the entire listing.
export async function checkIllustrations(bytes:Buffer,artwork:Artwork) {
  const length=bytes.length-artwork.images.reduce((n,s)=>n+s.bytes,0);
  insist(length>0 && bytes.length<=MAX_ILLUSTRATED_BYTES && artwork.images.length>0);
  let offset=length;
  for (const image of artwork.images) {
    const part=bytes.subarray(offset,offset+image.bytes);
    insist(part.length===image.bytes && checksum(part)===image.digest);
    const source=await decoder(part,true);
    // metadata() only reads headers. Force full pixel decoding on each audit.
    await source.png().toBuffer();
    offset+=part.length;
  }
  insist(offset===bytes.length);
  return bytes.subarray(0,length);
}
