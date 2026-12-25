import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { and, eq, sql } from 'drizzle-orm';
import { closeDatabase, db, schema as s } from '../server/db';
import { defaultTrophies } from '../server/db/defaultTrophies';
import { DEMO_HASH_PREFIX, demoSwarm, isDemoMode } from '../server/utils/demo';
import { PANIC_LOCK_ID } from '../server/utils/panic';
import { cosmeticTypes, variants, type CosmeticType } from '../shared/utils/cosmetics';
import { profileScenes } from '../shared/utils/profileScenes';
import { bios, conversations, digest, editions, GiB, id, members, shop, titles } from './demo-data';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
const member = (i: number) => members[i % members.length]!.id;

async function seedShop(tx: Tx) {
  const existing = await tx.select().from(s.shopItems);
  const items = shop.filter(item => !existing.some(row =>
    row.id === item.id || (row.type === item.type && (row.type === 'gif_avatar' || row.value === item.value))
  ));
  if (items.length) await tx.insert(s.shopItems).values(items);
  return items.length;
}

// Pictures shipped with the app. Trophies here would look like they cover the member's photo.
const avatars = ['balloons', 'fuji', 'orbit', 'regatta', 'castle', 'aurora', 'lagoon', 'summit', 'neon', 'oasis', 'crater', 'beacon'];
// Members own everything but wear different things, like on a real site.
const worn: CosmeticType[][] = [['profile_banner', 'name_color'], ['avatar_frame'], ['name_color'], ['profile_banner', 'avatar_frame']];

async function seedMembers(tx: Tx) {
  // No salt, login verifier, moderator rights or reusable credentials.
  const added = await tx.insert(s.users).values(members.map((user, i) => ({
    ...user, passkey: randomBytes(32).toString('hex'), avatarUrl: '/images/seed-' + avatars[i % avatars.length] + '.svg',
    createdAt: ago((95 + i * 19) * 1440), lastSeen: ago(i * 41),
    uploaded: (350 + 63 * i) * GiB, downloaded: (140 + 15 * i) * GiB, bonusPoints: 350 + 75 * i,
  }))).onConflictDoNothing({ target: s.users.id }).returning({ id: s.users.id });

  await tx.insert(s.trophies).values(defaultTrophies).onConflictDoNothing();
  const medals = await tx.select().from(s.trophies).where(and(eq(s.trophies.enabled, true), eq(s.trophies.deleted, false)));
  await tx.insert(s.memberPreferences).values(members.map(({ id: userId }, i) => ({
    userId, bio: bios[i % bios.length]!, profileScene: profileScenes[i % profileScenes.length]!,
  }))).onConflictDoNothing();
  await tx.insert(s.memberCosmetics).values(members.flatMap(({ id: userId }, i) =>
    cosmeticTypes.map(type => ({
      userId, type, variant: variants[type].length - i % variants[type].length, equipped: worn[i % worn.length]!.includes(type),
    }))
  )).onConflictDoNothing();
  const awards = members.flatMap(({ id: userId }, i) => {
    const progress: Record<string, number> = {
      gib: 350 + 63 * i, ratio: (350 + 63 * i) / (140 + 15 * i), days: 95 + i * 19,
      avatar: 1, bio: bios[i % bios.length]!.length,
    };
    return medals.filter(m => (progress[m.metric] ?? 0) >= m.target)
      .map(m => ({ userId, trophyId: m.id, acquiredAt: ago(1000 + i * 80) }));
  });
  if (awards.length) await tx.insert(s.memberTrophies).values(awards).onConflictDoNothing();
  return added.length;
}

async function seedCatalogue(tx: Tx) {
  const categories = await tx.select().from(s.categories);
  const releases: (typeof s.torrents.$inferInsert)[] = [];
  const artwork: (typeof s.uploads.$inferInsert)[] = [];
  const comments: (typeof s.torrentComments.$inferInsert)[] = [];
  const requests: (typeof s.bounties.$inferInsert)[] = [];
  for (const [i, [title, slug, description]] of titles.entries()) {
    const categoryId = categories.find(c => c.slug === slug)?.id;
    const [poster, banner] = await Promise.all(['poster', 'banner'].map(kind =>
      readFile(new URL('./demo-' + kind + 's/' + (i + 1) + '.webp', import.meta.url))
    ));
    const group = id('release/' + title + '/0');
    for (const [j, edition] of editions[slug].entries()) {
      const key = 'release/' + title + '/' + j;
      const torrentId = id(key);
      // Rotate the featured edition so the newest row has a range of formats.
      const offset = (j - i % 4 + editions[slug].length) % editions[slug].length;
      const age = 10 + i * 23 + offset * offset * 130;
      const size = slug === 'books' ? 0.02 : slug === 'audio' ? 0.45 : [17, 7, 3, 10, 9, 4, 1, 21][j]!;
      const image = (kind: string, data: Buffer) => {
        const name = kind + '-' + digest(kind + key).slice(0, 16) + '.webp';
        artwork.push({ name, contentType: 'image/webp', data });
        return name;
      };
      releases.push({
        id: torrentId, versionGroup: j ? group : null, categoryId: categoryId ?? null,
        infoHash: DEMO_HASH_PREFIX + digest(key).slice(0, 28), uploaderId: member(i + j * 5),
        name: [title, 2026 - i % 3, edition, '[DEMO]'].join(' '), size: Math.round(size * GiB * (1 + j / 50)),
        description, poster: image('poster', poster!), banner: image('banner', banner!),
        isApproved: true, createdAt: ago(age),
      });
      if (offset === 0) {
        const content = ['Thanks for putting this edition together!', 'Beautiful artwork. Who designed the cover?', 'I have been looking for this one for ages.'];
        for (const [k, text] of content.entries()) {
          const date = ago(age - 3 * (k + 1));
          comments.push({ id: id(key + '/comment/' + k), torrentId, authorId: member(i + j * 5 + k + 1), content: text, createdAt: date, updatedAt: date });
        }
        requests.push({
          id: id('request/' + title), requesterId: member(i + 8), title: title + ' — behind the scenes',
          description: 'Looking for the original making-of feature for ' + title + '.', totalPoints: 150 + 75 * i,
          createdAt: ago(240 + i * 58),
        });
      }
    }
  }
  // Each edition owns its files so deleting one cannot break the other seven.
  for (let i = 0; i < artwork.length; i += 16) {
    await tx.insert(s.uploads).values(artwork.slice(i, i + 16)).onConflictDoNothing();
  }
  const added = await tx.insert(s.torrents).values(releases).onConflictDoNothing({ target: s.torrents.id })
    .returning({ infoHash: s.torrents.infoHash });
  await tx.insert(s.torrentStats).values(releases.map(({ infoHash }) => ({ infoHash, ...demoSwarm(infoHash) }))).onConflictDoNothing();
  await tx.insert(s.torrentComments).values(comments).onConflictDoNothing();
  await tx.insert(s.bounties).values(requests).onConflictDoNothing();
  await tx.insert(s.bountyContributions).values(requests.map(r => ({
    id: id('pledge/' + r.id), bountyId: r.id, userId: r.requesterId, amount: r.totalPoints!, createdAt: r.createdAt!,
  }))).onConflictDoNothing();
  return added.length;
}

async function seedForum(tx: Tx) {
  const boards = [...new Set(conversations.map(([name]) => name))];
  await tx.insert(s.forumCategories).values(boards.map(name => ({ name, id: id(name) }))).onConflictDoNothing();
  await tx.insert(s.forumTopics).values(conversations.map(([name, title], i) => ({
    id: id(title), title, categoryId: id(name), authorId: member(i), createdAt: ago(55 + i * 62), updatedAt: ago(12 + i * 62),
  }))).onConflictDoNothing();
  await tx.insert(s.forumPosts).values(conversations.flatMap(([, title, ...posts], i) =>
    posts.map((content, j) => {
      const date = ago(55 + i * 62 - j * 43);
      return { id: id(title + '/' + j), topicId: id(title), content, authorId: member(i + j * 7), createdAt: date, updatedAt: date };
    })
  )).onConflictDoNothing();
}

export async function seedDemo(apply = false, connection: typeof db | Tx = db) {
  if (!isDemoMode() || !process.env.DATABASE_URL) throw Error('Set TRACKARR_DEMO=true and DATABASE_URL on a dedicated demo instance.');
  const preview = new Error('Preview');
  const added = { members: 0, releases: 0, shopItems: 0 };
  try {
    await connection.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(${PANIC_LOCK_ID})`);
      if (await tx.query.panicState.findFirst({ where: eq(s.panicState.isEncrypted, true) })) throw Error('Panic mode is active.');
      if (!await tx.query.users.findFirst({ columns: { id: true }, where: eq(s.users.isAdmin, true) })) {
        throw Error('Create the first administrator before seeding.');
      }
      added.members = await seedMembers(tx);
      added.shopItems = await seedShop(tx);
      added.releases = await seedCatalogue(tx);
      await seedForum(tx);
      if (!apply) throw preview;
    });
  } catch (error) {
    if (error !== preview) throw error;
  }
  return added;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const apply = process.argv[2] === '--apply';
  try {
    if (process.argv.length > 2 && (!apply || process.argv.length !== 3)) throw Error('Usage: npm run seed:demo [-- --apply]');
    console.log(apply ? 'Added' : 'Preview (rolled back)', await seedDemo(apply));
  } catch (error) {
    // Drizzle errors may include full insert parameters.
    console.error(error instanceof Error && !error.cause ? error.message : 'Demo seed failed. Check migrations and reserved *_Demo usernames.');
    process.exitCode = 1;
  } finally {
    await closeDatabase();
  }
}
