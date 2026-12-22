import { createHash } from 'node:crypto';
import bencode from 'bencode';
import { describe, expect, it } from 'vitest';
import { inspectCopy, previewSchema } from '../server/federation/preview';
import { mergeChecks, previewSelection } from '../shared/utils/federationPreview';
import { MAX_TORRENT_BYTES } from '../shared/utils/release/crossSeed';

describe('local catalogue preview', () => {
  const info = { name:'demo', private:1, length:2, 'piece length':16, pieces:Buffer.alloc(20) };
  const hash = (value: Uint8Array) => createHash('sha1').update(value).digest('hex');
  const expected = hash(bencode.encode(info));
  const torrent = (changes: Record<string,unknown> = {}) => bencode.encode({
    announce:'https://example.org/secret', comment:'do not export', info:{...info,...changes},
  });

  it('only counts the bytes that survive private v1 sanitization', () => {
    expect(inspectCopy(torrent(),expected)).toEqual({kind:'valid',size:bencode.encode({info}).length});
  });

  it.each([{private:0},{'meta version':2},{'file tree':{}},{extra:'unsafe'}])(
    'reports incompatible metadata %o', changes => {
      expect(inspectCopy(torrent(changes),hash(bencode.encode({...info,...changes})))).toEqual({kind:'incompatible',size:0});
    });

  it('does not expose refused source tags and rejects noncanonical, oversized and mismatched copies', () => {
    expect(inspectCopy(torrent({source:'secret?passkey=private'}),expected)).toEqual({kind:'sensitive',size:0});
    const altered = Buffer.from(torrent()).toString('latin1').replace('7:privatei1e','7:privatei01e');
    expect(inspectCopy(Buffer.from(altered,'latin1'),expected).kind).toBe('incompatible');
    expect(inspectCopy(Buffer.alloc(MAX_TORRENT_BYTES+1),expected).kind).toBe('incompatible');
    expect(inspectCopy(torrent(),'0'.repeat(40)).kind).toBe('incompatible');
  });

  it('counts exact selected categories once and separates additions from withdrawals', () => {
    const row = {name:'test', candidates:2,bytes:500,excluded:1,incomplete:3};
    const options = [{...row,id:'1'}, {...row,id:'2',candidates:4}, {...row,id:'3'}];
    expect(previewSelection(options,['1','2'],['2','3','3'])).toEqual({
      candidates:6,bytes:1000,excluded:2,incomplete:6,added:2,removed:2,
    });
    expect(previewSelection(options,['1'],[])).toMatchObject({candidates:0,bytes:0,removed:2});
  });

  it('combines multiple bounded pages without modifying previous results', () => {
    const row = {category:'a',sensitive:1,incompatible:1,valid:2,bytes:50};
    expect(mergeChecks([row],[row,{...row,category:'b'}])).toEqual([
      {category:'a',sensitive:2,incompatible:2,valid:4,bytes:100},{...row,category:'b'},
    ]);
    expect(row.bytes).toBe(50);
    expect(previewSchema.safeParse({categories:[],after:''}).success).toBe(false);
    expect(previewSchema.safeParse({categories:Array(257).fill('id'),after:''}).success).toBe(false);
    expect(previewSchema.safeParse({categories:['id'],after:'',host:'remote'}).success).toBe(false);
  });
});
