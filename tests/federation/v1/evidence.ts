import assert from 'node:assert/strict';
import { z } from 'zod';
import { allowed, digest, manifest, reduced } from './manifest';

const sha=z.string().regex(/^[0-9a-f]{64}$/);
const revision=z.object({hash:z.string(),revision:sha});
const recipient=z.object({
  expected:z.number(),recovered:z.number(),forbidden:z.literal(0),privateAccounts:z.literal(0),
  objects:z.array(revision.extend({sha256:sha})),
});
const report=z.object({
  topology:z.literal('local'),manifestSHA256:sha,
  originContactsAfterShutdown:z.literal(0),simulatedWaitMs:z.literal(3_601_000),
  revisions:z.array(revision),subset:recipient,interim:recipient,D:recipient,E:recipient,
  extraTruncatedBytes:z.number().int().positive(),
  anomalies:z.object({withdrawn:z.literal(1),unmandated:z.literal(1),missing:z.literal(1),
    corrupt:z.literal(1),manualRepairs:z.literal(1),interrupted:z.literal(1)}),
  members:z.object({
    D:z.object({seeders:z.literal(1),leechers:z.literal(0)}),
    E:z.object({seeders:z.literal(0),leechers:z.literal(1)}),
  }),
});

// Independent replay of the synthetic exercise, without opening a database.
// The receipt detects incomplete or mixed runs. It is not a trusted signature.
export function checkHandover(frozen:string,results:Buffer,receipt:unknown) {
  assert.deepEqual(receipt,{released:['A','B','C','D','E'],resultsSHA256:digest(results)},'Missing cleanup or mismatched results');
  assert.equal(frozen,JSON.stringify(manifest,null,2),'Unexpected fixture');
  const data=report.parse(JSON.parse(results.toString('utf8')));
  assert.equal(data.manifestSHA256,digest(Buffer.from(frozen)));
  assert.deepEqual(data.revisions.map(r=>r.hash).sort(),[...allowed].sort());
  for(const name of ['subset','interim','D','E'] as const) {
    const site=data[name];
    const expected=name==='D'||name==='E'?allowed:reduced;
    assert.equal(site.expected,expected.length,name);
    assert.equal(site.recovered,expected.length,name);
    assert.deepEqual(site.objects.map(o=>o.hash).sort(),[...expected].sort(),name);
    for(const object of site.objects) {
      assert.equal(object.sha256,manifest.objects.find(o=>o.hash===object.hash)?.torrentSHA256,name+' torrent');
      assert.equal(object.revision,data.revisions.find(o=>o.hash===object.hash)?.revision,name+' revision');
    }
  }
  return data.revisions;
}
