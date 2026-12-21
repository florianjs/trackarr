// A deliberately small BEP 3 exercise. One complete private piece per torrent,
// no DNS, DHT, PEX or socket destination supplied by another tracker.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createConnection,createServer,type Socket } from 'node:net';
import bencode from 'bencode';

export const blockSize=16*1024;
const sha1=(bytes:Uint8Array)=>createHash('sha1').update(bytes).digest();
export const samples=Array.from({length:6},(_,i)=>{
  const payload=Buffer.alloc(blockSize);
  for (let j=0;j<payload.length;j++) payload[j]=(j*37+i)%256;
  const info={name:'lab-'+i+'.bin',private:1,length:payload.length,'piece length':blockSize,pieces:sha1(payload)};
  return {info,hash:sha1(bencode.encode(info)).toString('hex'),bytes:Buffer.from(bencode.encode({info})),payload};
});

function number32(value:number) {
  const b=Buffer.alloc(4);
  b.writeUInt32BE(value);
  return b;
}
function frame(id:number,...parts:Buffer[]) {
  const body=Buffer.concat([Buffer.from([id]),...parts]);
  return Buffer.concat([number32(body.length),body]);
}
function reader(socket:Socket) {
  const stream=socket[Symbol.asyncIterator]();
  let unread=Buffer.alloc(0);
  return async (size:number)=>{
    while (unread.length<size) {
      const next=await stream.next();
      assert(!next.done && Buffer.isBuffer(next.value),'unexpected EOF');
      unread=Buffer.concat([unread,next.value]);
    }
    const result=unread.subarray(0,size);
    unread=unread.subarray(size);
    return result;
  };
}

export async function receivePiece(index:number,peers:Buffer,source:string,destination:string) {
  // Map only the exact synthetic A endpoint returned by discovery to a
  // private, ephemeral listener. Never dial the advertised network address.
  assert(peers.includes(Buffer.from([198,51,100,11,26,225])),'A is absent');
  const item=samples[index]!;
  const handshake=(id:string)=>Buffer.concat([Buffer.from([19]),Buffer.from('BitTorrent protocol'),
    Buffer.alloc(8),Buffer.from(item.hash,'hex'),Buffer.from(id,'hex')]);
  const listener=createServer().listen(0,'127.0.0.1');
  await once(listener,'listening');
  const bind=listener.address();
  assert(bind && typeof bind!=='string');
  const incoming=once(listener,'connection');
  const b=createConnection(bind.port,'127.0.0.1');
  let a:Socket|undefined;
  const timer=setTimeout(()=>{a?.destroy();b.destroy();},4000);
  try {
    await Promise.all([once(b,'connect'),incoming]);
    [a]=await incoming;
    assert(a);
    const fromB=reader(a),fromA=reader(b);
    b.write(handshake(destination));
    assert((await fromB(68)).equals(handshake(destination)));
    a.write(Buffer.concat([handshake(source),frame(5,Buffer.from([128]))]));
    assert((await fromA(68)).equals(handshake(source)));
    assert((await fromA(6)).equals(frame(5,Buffer.from([128]))));
    b.write(frame(2)); // interested
    assert((await fromB(5)).equals(frame(2)));
    a.write(frame(1)); // unchoke
    assert((await fromA(5)).equals(frame(1)));
    const request=frame(6,number32(0),number32(0),number32(item.info.length));
    b.write(request);
    assert((await fromB(17)).equals(request));
    a.write(frame(7,number32(0),number32(0),item.payload));
    const header=await fromA(13);
    assert.equal(header.readUInt32BE(),9+item.info.length);
    assert.equal(header[4],7);
    assert(header.subarray(5).equals(Buffer.alloc(8)));
    const piece=await fromA(header.readUInt32BE()-9);
    assert(sha1(piece).equals(item.info.pieces) && piece.equals(item.payload),'invalid piece');
    return piece.length;
  } finally {
    clearTimeout(timer);
    b.destroy();
    a?.destroy();
    listener.close();
  }
}
