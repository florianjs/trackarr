import { request } from 'node:https';
import { timingSafeEqual } from 'node:crypto';
import { Overloaded } from './lease';
import { issue, MAX_RESPONSE, responseProof, type Partner, type Query } from './protocol';

export async function exchange(peer: Partner, query: Query, port = 443): Promise<unknown> {
  const message = issue(peer, query);
  const limit=query.action==='get' ? query.maxBytes ?? MAX_RESPONSE : query.action==='canary' ? 1024 : 32768;
  return signedPost(peer,port,message,{
    path:'/api/federation/catalog',limit,timeout:12_000,canonical:query.action==='get',
    proof:body=>responseProof(peer,message.nonce,body),
  });
}

export function signedPost(peer:Partner,port:number,message:unknown,options:{
  path:'/api/federation/catalog'|'/api/federation/peers';
  limit:number;timeout:number;canonical:boolean;proof:(body:string)=>string;
}):Promise<unknown> {
  const bytes = Buffer.from(JSON.stringify(message));
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: peer.address, servername: peer.host, port, agent: false,
      method: 'POST', path: options.path,
      signal: AbortSignal.timeout(options.timeout), rejectUnauthorized: true,
      headers: { Host: peer.host, 'Content-Type': 'application/json', 'Content-Length': bytes.length },
    }, res => {
      if (res.statusCode === 429 || res.statusCode === 503) {
        res.destroy();
        reject(new Overloaded(res.headers['retry-after']));
        return;
      }
      const proof = res.headers['x-trackarr-proof'];
      if (res.statusCode !== 200 || typeof proof !== 'string' || !/^[0-9a-f]{64}$/.test(proof)) {
        res.destroy();
        reject(new Error('Partner unavailable'));
        return;
      }
      const limit=options.limit;
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('error', reject);
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > limit) res.destroy(new Error('Oversized federation response'));
        else chunks.push(chunk);
      });
      res.on('end', () => {
        try {
          const body = Buffer.concat(chunks).toString('utf8');
          if (!res.complete || !timingSafeEqual(Buffer.from(proof), Buffer.from(options.proof(body)))) {
            throw new Error('Invalid response');
          }
          const value:unknown=JSON.parse(body);
          if (options.canonical && JSON.stringify(value)!==body) throw new Error('Non-canonical response');
          resolve(value);
        } catch (error) { reject(error); }
      });
    });
    req.on('error', reject);
    req.end(bytes);
  });
}
