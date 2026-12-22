import {
  createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman,
  generateKeyPairSync, hkdfSync, sign, verify, type KeyObject,
} from 'node:crypto';
import { z } from 'zod';
import { decrypt, encrypt } from '../utils/panic';
import { sessionSecretProblem } from '../utils/sessionSecret';

const raw = z.string().regex(/^[A-Za-z0-9_-]{59}$/);
export const identity = z.string().regex(/^[A-Za-z0-9_-]{59}\.[A-Za-z0-9_-]{59}$/);
export const hash = z.string().regex(/^[a-f0-9]{40}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const selection = z.array(hash).min(1).max(8).refine(a=>new Set(a).size===a.length);
const pair = z.tuple([identity,identity]);
const signature = z.string().regex(/^[A-Za-z0-9_-]{86}$/);
const time = z.number().int().positive();
export const MAX_ILLUSTRATED_BYTES = 384 * 1024;
const artwork = z.object({
  source:digest,
  images:z.array(z.object({
    slot:z.string().regex(/^(poster|banner|shot-([1-9]|1[0-2]))$/),
    bytes:z.number().int().positive().max(MAX_ILLUSTRATED_BYTES),digest,
  }).strict()).min(1).max(14),
}).strict().refine(({images})=>{
  const slots=images.map(image=>image.slot);
  const expected=['poster','banner'].filter(slot=>slots.includes(slot));
  let shot=0;
  while (expected.length<slots.length) expected.push('shot-'+(++shot));
  return slots.every((s,i)=>s===expected[i]) && images.reduce((sum,image)=>sum+image.bytes,0)<MAX_ILLUSTRATED_BYTES;
});
export type Artwork = z.infer<typeof artwork>;
const item = z.object({
  hash, digest, epochs:z.tuple([z.uuid(),z.uuid()]), artwork:artwork.optional(),
}).strict();
const mandate = z.object({
  kind:z.enum(['private-v1-local-only','illustrated-v1']), id:z.uuid(), origin:identity, keepers:pair,
  created:time, until:time, waitHours:z.number().int().min(1).max(720),
  items:z.array(item).min(1).max(8),
}).strict();
export const grantSchema = z.object({ body:mandate, signature }).strict();
export const decisionSchema = z.object({
  grant:digest, targets:pair, hashes:selection,
}).strict();
const approval = z.object({
  decision:decisionSchema, keeper:identity, incident:time, issued:time, until:time,
}).strict();
export const approvalSchema = z.object({body:approval,signature}).strict();
export const proofs = z.tuple([approvalSchema,approvalSchema]);
const withdrawal = z.object({grant:digest, by:identity, action:z.literal('withdraw')}).strict();
export const noticeSchema = z.object({body:withdrawal,signature}).strict();
export const MAX_BYTES = 512 * 1024;
// Metadata is base64 in a JSON list, then the ciphertext is base64 again.
// Every batch below MAX_BYTES must fit, whatever its split between releases.
const base64 = (bytes:number) => 4*Math.ceil(bytes/3);
const MAX_SEALED = base64(base64(MAX_BYTES)+8*8) + 256;
const delivery = z.object({
  decision:digest, by:identity, to:identity, ephemeral:raw,
  sealed:z.string().min(1).max(MAX_SEALED), hashes:selection,
}).strict();
export const packetSchema = z.object({
  grant:grantSchema, approvals:proofs, shipment:z.object({body:delivery,signature}).strict(),
}).strict();
export type Grant = z.infer<typeof grantSchema>;
export type Decision = z.infer<typeof decisionSchema>;
export type Proofs = z.infer<typeof proofs>;
export type Notice = z.infer<typeof noticeSchema>;
export type Packet = z.infer<typeof packetSchema>;
export type SiteKey = { publicKey:string; sealed:string };
export const HOUR = 3600_000;
const domain = 'trackarr.succession.v1:';
export function insist(ok:unknown): asserts ok {
  if (!ok) throw new Error('Invalid succession evidence');
}
export function checksum(bytes:Uint8Array | string) {
  return createHash('sha256').update(bytes).digest('hex');
}
export const fingerprint = (value:unknown) => checksum(JSON.stringify(value));
function exported(key:KeyObject) {
  return key.export({type:'spki',format:'der'}).toString('base64url');
}
function readKey(value:string, type:'ed25519'|'x25519') {
  const key=createPublicKey({key:Buffer.from(value,'base64url'),type:'spki',format:'der'});
  insist(key.asymmetricKeyType===type && exported(key)===value);
  return key;
}
function distinct(keys:string[]) {
  const seen=new Set<string>();
  for (const key of keys) {
    const [signing,box]=identity.parse(key).split('.');
    readKey(signing!,'ed25519');
    readKey(box!,'x25519');
    insist(!seen.has(signing!) && !seen.has(box!));
    seen.add(signing!);
    seen.add(box!);
  }
}
function wrapping(secret:string, publicKey:string) {
  insist(!sessionSecretProblem(secret));
  return createHmac('sha256',secret).update(domain+'key:'+publicKey).digest();
}
export function newSiteKey(secret:string):SiteKey {
  const signer=generateKeyPairSync('ed25519');
  const box=generateKeyPairSync('x25519');
  const publicKey=exported(signer.publicKey)+'.'+exported(box.publicKey);
  const keys=[signer,box].map(k=>k.privateKey.export({type:'pkcs8',format:'der'}).toString('base64'));
  return {publicKey,sealed:encrypt(keys.join('.'),wrapping(secret,publicKey))};
}
export function openSite(row:SiteKey,secret:string) {
  const [signer,box]=decrypt(row.sealed,wrapping(secret,row.publicKey)).split('.')
    .map(k=>createPrivateKey({key:Buffer.from(k,'base64'),type:'pkcs8',format:'der'}));
  insist(signer && box && row.publicKey===exported(createPublicKey(signer))+'.'+exported(createPublicKey(box)));
  return { publicKey:row.publicKey, signer, box };
}
export type Site = ReturnType<typeof openSite>;
type Kind = 'storage'|'receipt'|'mandate'|'approval'|'withdrawal'|'shipment';
function message(kind:Kind,body:unknown) {
  return Buffer.from(domain+kind+':'+JSON.stringify(body));
}
export function attest<T>(site:Site,kind:Kind,body:T) {
  return {body,signature:sign(null,message(kind,body),site.signer).toString('base64url')};
}
export function authenticate(key:string,kind:Kind,doc:{body:unknown;signature:string}) {
  const bytes=Buffer.from(doc.signature,'base64url');
  insist(bytes.toString('base64url')===doc.signature &&
    verify(null,message(kind,doc.body),readKey(key.split('.')[0]!,'ed25519'),bytes));
}
export function verifyGrant(grant:Grant, pin:string, kind:'mandate'|'storage'='mandate') {
  const g=grant.body;
  if (g.kind==='illustrated-v1') insist(kind==='storage' && g.items.length===1 && g.items[0]?.artwork);
  else insist(g.items.every(i=>!i.artwork));
  insist(g.origin===pin && g.until>g.created && g.until-g.created<=366*24*HOUR);
  distinct([pin,...g.keepers]);
  selection.parse(g.items.map(i=>i.hash));
  authenticate(pin,kind,grant);
}
export function verifyDecision(grant:Grant,d:Decision) {
  const g=grant.body;
  distinct([g.origin,...g.keepers,...d.targets]);
  insist(d.grant===fingerprint(grant) && d.hashes.every(h=>g.items.some(i=>i.hash===h)));
}
export function verifyBoth(grant:Grant, approvals:Proofs, now:number) {
  const g=grant.body;
  const decision=approvals[0].body.decision;
  verifyDecision(grant,decision);
  insist(now<g.until && new Set(approvals.map(p=>p.body.keeper)).size===2);
  for (const proof of approvals) {
    const p=proof.body;
    insist(g.keepers.includes(p.keeper) && fingerprint(p.decision)===fingerprint(decision));
    insist(p.incident>=g.created && p.issued>=p.incident+g.waitHours*HOUR && p.issued<=now &&
      p.until>now && p.until<=Math.min(g.until,p.issued+HOUR));
    authenticate(p.keeper,'approval',proof);
  }
  return decision;
}
// A keeper cannot change its signed choice. When the two choices differ, only
// the keeper with the higher key may follow the other one, so that both never
// swap sides. Its earlier choice can then no longer collect a second vote.
export function verifyLead(grant:Grant, proof:z.infer<typeof approvalSchema>, self:string, now:number) {
  const g=grant.body, p=proof.body;
  verifyDecision(grant,p.decision);
  insist(g.keepers.includes(self) && g.keepers.includes(p.keeper) && p.keeper<self);
  insist(p.incident>=g.created && p.issued>=p.incident+g.waitHours*HOUR && p.issued<=now &&
    p.until>now && p.until<=Math.min(g.until,p.issued+HOUR));
  authenticate(p.keeper,'approval',proof);
  return p.decision;
}
export function verifyNotice(grant:Grant, notice:Notice) {
  insist(notice.body.grant===fingerprint(grant) && [grant.body.origin,...grant.body.keepers].includes(notice.body.by));
  authenticate(notice.body.by,'withdrawal',notice);
}
function transportKey(privateKey:KeyObject, peer:string, decision:string) {
  const shared=diffieHellman({privateKey,publicKey:readKey(peer,'x25519')});
  return Buffer.from(hkdfSync('sha256',shared,Buffer.from(decision,'hex'),domain+'delivery',32));
}
export function pack(site:Site, d:Decision, to:string, hashes:string[], data:string[]) {
  insist(d.targets.includes(to));
  const ephemeral=generateKeyPairSync('x25519');
  const decision=fingerprint(d);
  const key=transportKey(ephemeral.privateKey,to.split('.')[1]!,decision);
  return attest(site,'shipment',{decision,by:site.publicKey,to,ephemeral:exported(ephemeral.publicKey),
    sealed:encrypt(JSON.stringify(data),key),hashes});
}
export function unpack(site:Site, packet:Packet, pin:string, now:number) {
  verifyGrant(packet.grant,pin);
  const d=verifyBoth(packet.grant,packet.approvals,now);
  return openShipment(site,d,packet.shipment,packet.grant.body.keepers);
}

export const shipmentSchema=packetSchema.shape.shipment;
export function openShipment(site:Site,d:Decision,shipment:Packet['shipment'],senders:string[]) {
  const s=shipment.body;
  insist(s.to===site.publicKey && d.targets.includes(s.to) && senders.includes(s.by));
  insist(s.decision===fingerprint(d) && s.hashes.every(h=>d.hashes.includes(h)));
  authenticate(s.by,'shipment',shipment);
  const key=transportKey(site.box,s.ephemeral,s.decision);
  const data=z.array(z.string()).length(s.hashes.length).parse(JSON.parse(decrypt(s.sealed,key)));
  return {decision:d,objects:s.hashes.map((hash,i)=>({hash,bytes:Buffer.from(data[i]!,'base64')}))};
}
