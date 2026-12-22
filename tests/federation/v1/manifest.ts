import { createHash } from 'node:crypto';
import bencode from 'bencode';

// Independent oracle: generate the expected bytes before any uploads and
// without the application's normalizer, catalogue or recovery functions.
export const digest=(data:Uint8Array)=>createHash('sha256').update(data).digest('hex');
export const samples=Array.from({length:6},(_,i)=>{
  const payload=Buffer.from('test payload '+i);
  const info={name:'v1-sample-'+i+'.bin',private:1,length:payload.length,'piece length':16384,
    pieces:createHash('sha1').update(payload).digest()};
  const raw=Buffer.from(bencode.encode(info));
  const hash=createHash('sha1').update(raw).digest('hex');
  const bytes=Buffer.from(bencode.encode({info}));
  return {hash,info,bytes,expected:{hash,infoSHA256:digest(raw),torrentSHA256:digest(bytes),size:bytes.length}};
});
export const hashes=samples.map(item=>item.hash);
export const allowed=hashes.slice(0,4);
export const reduced=[allowed[0]!,allowed[2]!];
export const manifest={objects:samples.map(item=>item.expected),allowed,reduced,
  withdrawn:hashes[4],outsideMandate:hashes[5]};
