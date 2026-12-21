// Run with tsx against the disposable scale.sql fixture.
import assert from 'node:assert/strict';
import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { db, schema, closeDatabase } from '../../server/db';
import { catalogPage, newestForMember } from '../../server/utils/catalogPage';

const { torrents: t } = schema;
const order = desc(t.createdAt);
const visible = (id: string) => or(eq(t.isApproved, true),
  and(eq(t.uploaderId, id), eq(t.isApproved, false)));

async function compare() {
  assert.equal(process.env.TRACKARR_SCALE_TEST, '1');
  const [first] = await db.select({ owner: t.uploaderId }).from(t).where(eq(t.isApproved, false)).orderBy(order).limit(1);
  assert.ok(first?.owner);
  const where = visible(first.owner);
  const reference = (offset: number) => db.query.torrents.findMany({
    columns: { torrentData: false, description: false },
    with: {
      category: true,
      uploader: { columns: { id: true, username: true } },
      torrentTags: { with: { tag: { columns: { id: true, name: true } } } },
    },
    where, orderBy: [order, asc(t.id)], limit: 25, offset,
  });
  for (const offset of [0, 25, 100, 2500, 25000]) {
    const expected = await reference(offset);
    assert.equal(expected.length, 25);
    const queries = [
      () => reference(offset),
      () => offset ? catalogPage(where, order, 25, offset) : newestForMember(first.owner!, 25),
    ];
    const samples: number[][] = [[], []];
    for (let i = 0; i < 10; i++) {
      for (const j of [i % 2, (i + 1) % 2]) {
        const start = performance.now();
        const rows = await queries[j]!();
        if (i) samples[j]!.push(performance.now() - start);
        assert.deepEqual(rows, expected);
      }
    }
    console.log('offset', offset, 'median ms', samples.map(a => a.sort((x, y) => x - y)[4]!.toFixed(2)));
  }

  // Distinct visibility scopes, tie breaks and a page beyond the catalogue.
  const other = 'outside-the-fixture';
  for (const viewer of [first.owner, other]) {
    const rows = await newestForMember(viewer, 20);
    assert.deepEqual(rows, await catalogPage(visible(viewer), order, 20, 0));
    assert.equal(rows.some(r => !r.isApproved), viewer === first.owner);
    assert.ok(rows.every(r => r.isApproved || r.uploaderId === viewer));
    assert.ok(rows.every(r => !('torrentData' in r) && !('description' in r)));
  }
  const filters = and(visible(other), eq(t.isActive, true), inArray(t.size, [536870912]));
  const expected = await db.select({ id: t.id }).from(t).where(filters)
    .orderBy(asc(t.size), asc(t.id)).limit(25).offset(125);
  const rows = await catalogPage(filters, asc(t.size), 25, 125);
  assert.deepEqual(rows.map(r => r.id), expected.map(r => r.id));
  assert.deepEqual(await catalogPage(sql`false`, order, 25, 100), []);
}

compare().finally(closeDatabase);
