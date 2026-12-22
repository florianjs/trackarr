import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { join } from 'node:path';
import { authentic, envelope, parsePartners, responseProof } from '../../server/federation/protocol';
import { exchange } from '../../server/federation/transport';

const dir = process.argv[2]!;
assert.equal(process.env.NODE_EXTRA_CA_CERTS,join(dir,'root.pem'));
const material = (name:string) => ({
  key:readFileSync(join(dir,name+'.key')), cert:readFileSync(join(dir,name+'.pem')),
});
const original = material('original');
const renewed = material('renewed');
assert(!original.key.equals(renewed.key) && !original.cert.equals(renewed.cert));
const peer = { ...parsePartners('partner.example@203.0.113.8@'+'ab'.repeat(32))[0]!,address:'127.0.0.1' };
const canary = {epoch:'fixture',expires:Date.now()+60_000};
let requests = 0;
const server = createServer(original,async (req,res)=>{
  requests++;
  try {
    assert.equal(req.method,'POST');
    assert.equal(req.url,'/api/federation/catalog');
    assert.equal(req.headers.host,peer.host);
    let data = '';
    for await (const chunk of req) {
      data += chunk;
      assert(data.length<4096);
    }
    const message = envelope.parse(JSON.parse(data));
    assert(authentic(peer,message));
    assert.equal(message.query.action,'canary');
    const body = JSON.stringify(canary);
    res.writeHead(200,{'x-trackarr-proof':responseProof(peer,message.nonce,body)});
    res.end(body);
  } catch {
    res.writeHead(403);
    res.end();
  }
}).listen(0,'127.0.0.1');
await once(server,'listening');
try {
  const address = server.address();
  assert(address && typeof address!=='string');
  const check = (host = peer.host) => exchange({...peer,host},{action:'canary'},address.port);
  assert.deepEqual(await check(),canary);
  server.setSecureContext(renewed);
  assert.deepEqual(await check(),canary);
  assert.equal(requests,2);
  console.log('OK signed canary before and after certificate and server key rotation');
  await assert.rejects(check('other.example'),{code:'ERR_TLS_CERT_ALTNAME_INVALID'});
  server.setSecureContext(material('expired'));
  await assert.rejects(check(),{code:'CERT_HAS_EXPIRED'});
  assert.equal(requests,2);
  console.log('OK incorrect hostname and expired certificate rejected before any HTTP request');
  server.setSecureContext(renewed);
  assert.deepEqual(await check(),canary);
  assert.equal(requests,3);
  console.log('OK valid certificate restored on the same socket address');
} finally {
  server.close();
  await once(server,'close');
}
