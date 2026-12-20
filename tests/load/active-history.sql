-- Optional after seed.sql on a disposable database, BEFORE starting the tracker.
-- Example: psql -v users=10000 -v torrents=20000 -v ppu=20 -f active-history.sql
-- The ordinary fixture has completed history mostly unrelated to the announced
-- pairs. This one gives actual seeders outstanding HnR work on every renewal.
\set ON_ERROR_STOP on
begin;
select :users > 0 and :torrents > 0 and :ppu > 0 and
    (select count(*) from users) = :users and
    (select count(*) from torrents) = :torrents and
    exists (select 1 from users where username = 'load_u1' and passkey = md5('pk1')) and
    exists (select 1 from users where username = 'load_u'||:users and passkey = md5('pk'||:users))
    as synthetic_fixture \gset
\if :synthetic_fixture
\else
    do $$ begin raise exception 'Expected the disposable seed.sql fixture'; end $$;
\endif
with peers as materialized (
    select member, slot,
        ('x'||left(md5('s:'||member||':'||slot),8))::bit(32)::bigint / 4294967296.0::float8 as r
    from generate_series(1, :users) member, generate_series(0, :ppu - 1) slot
    where ('x'||left(md5('r:'||((member - 1) * :ppu + slot)),8))::bit(32)::bigint / 4294967296.0::float8 < 0.9
), pairs as (
    select distinct member, (floor(:torrents * r * r * r)::int + slot) % :torrents + 1 as torrent
    from peers
)
insert into hnr_tracking (id, user_id, torrent_id, downloaded_at, required_seed_time)
select luuid('active:'||member||':'||torrent), luuid('u'||member), luuid('t'||torrent), now(), 86400
from pairs
on conflict (user_id, torrent_id) do nothing;
analyze hnr_tracking;
select count(*) as pending_history from hnr_tracking where completed_at is null and not is_exempt;
commit;
