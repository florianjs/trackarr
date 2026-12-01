-- Load-test data, additive: psql -v lo=1 -v hi=100 -v salt=... -v stored=... -f seed.sql
-- Users lo..hi, 2 torrents per user, forum, comments, snatch history, messages.
\set ON_ERROR_STOP on
\timing on

create or replace function luuid(text) returns text language sql immutable as $$
  select substr(h,1,8)||'-'||substr(h,9,4)||'-4'||substr(h,14,3)||'-8'||substr(h,18,3)||'-'||substr(h,21,12)
  from (select md5($1) as h) x
$$;

begin;

-- Words for torrent names (trigram search needs real variety)
create temp table w as select array[
  'The','Dark','Silent','Last','First','Lost','Hidden','Broken','Golden','Iron','Crimson','Blue','Winter','Summer',
  'Night','Day','River','Mountain','Ocean','Desert','Forest','City','Empire','Kingdom','Republic','Station','Signal',
  'Echo','Shadow','Light','Storm','Fire','Ice','Stone','Glass','Paper','Steel','Silver','Black','White','Red','Green',
  'Hunter','Runner','Dreamer','Stranger','Soldier','Doctor','Pilot','Captain','Detective','Witness','Machine','Garden',
  'Bridge','Tower','Island','Harbor','Valley','Canyon','Horizon','Frontier','Protocol','Paradox','Legacy','Origin',
  'Return','Rise','Fall','Dawn','Dusk','Requiem','Symphony','Chronicle','Odyssey','Voyage','Journey','Secret','Promise'
] as words, array['2160p','1080p','720p','480p'] as res, array['BluRay','WEB-DL','WEBRip','HDTV','REMUX'] as src,
  array['x264','x265','AV1','H.264'] as codec, array['NTb','FLUX','CiNE','GRP','TRK','RARBG','EVO','SPARKS'] as grp;

create temp table cats as select array_agg(id order by id) as ids from categories;

-- Accounts: same salt and verifier (password LoadTest123!), unique passkey / API key
insert into users (id, username, auth_salt, auth_verifier, passkey, api_key, uploaded, downloaded,
                   bonus_points, invites_remaining, created_at, last_seen)
select luuid('u'||i), 'load_u'||i, :'salt', :'stored', md5('pk'||i),
       'tk_'||md5('ak'||i)||substr(md5('ak2'||i),1,8),
       (1 + i % 50) * 10737418240::bigint, (i % 20) * 5368709120::bigint,
       (i % 1000), 2, now() - ((i % 700) || ' days')::interval, now() - ((i % 72) || ' hours')::interval
from generate_series(:lo, :hi) i;

-- Torrents: 2 per account, all approved
insert into torrents (id, info_hash, name, size, description, torrent_data, uploader_id, category_id,
                      is_active, is_approved, imdb_id, tmdb_id, created_at)
select luuid('t'||i), md5('t'||i)||substr(md5('x'||i),1,8),
       w.words[1 + (h1 % array_length(w.words, 1))]||'.'||w.words[1 + (h2 % array_length(w.words, 1))]||'.'||w.words[1 + (h3 % array_length(w.words, 1))]||'.'||(1970 + h1 % 56)||
         '.S'||lpad((h2 % 12)::text,2,'0')||'E'||lpad((h3 % 24)::text,2,'0')||'.'||w.res[1 + (h1 % 4)]||'.'||
         w.src[1 + (h2 % 5)]||'.'||w.codec[1 + (h3 % 4)]||'-'||w.grp[1 + (h1 % 8)],
       (104857600 + (h1::bigint * 12000) % 53687091200),
       E'## Release notes\n\nGenerated for the load audit. **Source**: '||w.src[1 + (h2 % 5)]||E'\n\n- Video: '||
         w.codec[1 + (h3 % 4)]||E'\n- Audio: DTS-HD MA 5.1\n- Subtitles: English, French\n\n'||repeat('Lorem ipsum dolor sit amet. ', 20),
       convert_to('d8:announce30:http://localhost:8080/announce4:infod6:lengthi1073741824e4:name12:loadtest.mkv12:piece lengthi1048576e6:pieces20:AAAAAAAAAAAAAAAAAAAA7:privatei1eee', 'UTF8'),
       luuid('u'||((i + 1) / 2)), cats.ids[1 + (h1 % array_length(cats.ids, 1))],
       true, true, 'tt'||lpad((h2 % 900000)::text, 7, '0'), (h3 % 500000),
       now() - (i % 525600) * interval '1 minute'
from (select i, ('x'||substr(md5('a'||i),1,7))::bit(28)::int as h1, ('x'||substr(md5('b'||i),1,7))::bit(28)::int as h2,
             ('x'||substr(md5('c'||i),1,7))::bit(28)::int as h3
      from generate_series(2 * :lo - 1, 2 * :hi) i) g, w, cats;

insert into torrent_stats (info_hash, seeders, leechers, completed)
select md5('t'||i)||substr(md5('x'||i),1,8), 0, 0, (i % 300)
from generate_series(2 * :lo - 1, 2 * :hi) i
on conflict do nothing;

-- Forum: 5 categories, one topic per 5 accounts, 6 posts per topic
insert into forum_categories (id, name, description, "order")
select luuid('fc'||c), (array['Announcements','General','Requests','Support','Off topic'])[c], 'Load audit', c
from generate_series(1, 5) c on conflict do nothing;

insert into forum_topics (id, category_id, author_id, title, created_at, updated_at)
select luuid('ft'||i), luuid('fc'||(1 + i % 5)), luuid('u'||i), 'Topic '||i||': '||md5('title'||i),
       now() - (i % 100000) * interval '5 minutes', now() - (i % 100000) * interval '4 minutes'
from generate_series(:lo, :hi) i where i % 5 = 0;

insert into forum_posts (id, topic_id, author_id, content, created_at, updated_at)
select luuid('fp'||i||':'||p), luuid('ft'||i), luuid('u'||greatest(:lo, i - p)), 'Post '||p||E' in topic\n\n'||repeat('Some discussion text. ', 12),
       now() - (i % 100000) * interval '5 minutes' + p * interval '1 minute', now()
from generate_series(:lo, :hi) i, generate_series(1, 6) p where i % 5 = 0;

-- One comment on every second torrent
insert into torrent_comments (id, torrent_id, author_id, content)
select luuid('tc'||i), luuid('t'||i), luuid('u'||((i + 1) / 2)), 'Thanks for the upload! '||md5('c'||i)
from generate_series(2 * :lo - 1, 2 * :hi) i where i % 2 = 0;

-- Snatch history: 10 torrents per account (profile, hit and run pages, tracker lookups)
insert into hnr_tracking (id, user_id, torrent_id, downloaded_at, seed_time, completed_at)
select luuid('h'||i||':'||k), luuid('u'||i), luuid('t'||(1 + (i * 7 + k * 13) % (2 * :hi))),
       now() - (k || ' days')::interval, 3600 * (k + i % 40), now() - (k || ' days')::interval
from generate_series(:lo, :hi) i, generate_series(1, 10) k
on conflict do nothing;

-- Shoutbox: one message per 10 accounts in the first channel
insert into shout_messages (id, channel_id, user_id, body, created_at)
select luuid('sm'||i), (select id from shout_channels order by "position", created_at limit 1), luuid('u'||i),
       'Hello from load_u'||i, now() - (i % 50000) * interval '30 seconds'
from generate_series(:lo, :hi) i where i % 10 = 0 and exists (select 1 from shout_channels);

-- Private messages: one conversation per 10 accounts, 3 messages, unread for the recipient
insert into conversations (id, pair_key, created_at, last_message_at)
select luuid('cv'||i), least(luuid('u'||i), luuid('u'||(i - 1)))||':'||greatest(luuid('u'||i), luuid('u'||(i - 1))), now(), now()
from generate_series(:lo, :hi) i where i % 10 = 0 and i - 1 >= :lo;

insert into conversation_members (conversation_id, user_id, last_read_at)
select luuid('cv'||i), luuid('u'||(i - d)), case when d = 0 then now() else null end
from generate_series(:lo, :hi) i, generate_series(0, 1) d where i % 10 = 0 and i - 1 >= :lo;

insert into private_messages (id, conversation_id, sender_id, body)
select luuid('pm'||i||':'||m), luuid('cv'||i), luuid('u'||i), 'Message '||m||' '||md5('pm'||i)
from generate_series(:lo, :hi) i, generate_series(1, 3) m where i % 10 = 0 and i - 1 >= :lo;

commit;

analyze;
select (select count(*) from users) as users, (select count(*) from torrents) as torrents,
       (select count(*) from forum_posts) as posts, (select count(*) from hnr_tracking) as snatches,
       pg_size_pretty(pg_database_size(current_database())) as db_size;
