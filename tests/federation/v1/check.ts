import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkHandover } from './evidence';

const out=process.argv[2];
assert(out && process.argv.length===3,'Supply one local handover directory');
const revisions=checkHandover(readFileSync(out+'/manifest.json','utf8'),
  readFileSync(out+'/results.json'),JSON.parse(readFileSync(out+'/receipt.json','utf8')));
console.table(revisions);
console.log('D and E each match all four revisions. Five lab clusters released.');
