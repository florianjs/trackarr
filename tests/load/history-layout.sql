-- Compare the same synthetic HnR rows with five indexes on PostgreSQL 16.
-- After seed.sql + active-history.sql, on an idle disposable database only.
-- Allow 1 GiB of spare disk for the copies and WAL. No application DDL.
\set ON_ERROR_STOP on
begin;
do $$
begin
  if (select count(*) from users) <> 10000 or
     not exists (select 1 from users where username='load_u10000' and passkey=md5('pk10000')) or
     (select count(*) from hnr_tracking where completed_at is null and not is_exempt) < 10000 then
    raise exception 'Expected the disposable 10000-member active-history.sql fixture';
  end if;
end $$;

create schema history_bench;
set local search_path = history_bench, public;
set local max_parallel_workers_per_gather = 0;
set local max_parallel_maintenance_workers = 0;
set local maintenance_work_mem = '32MB';

-- Keep the same physical order, index definitions and cardinality.
-- Build all indexes after loading, including the text baseline.
do $$
declare
    layout text;
    kind text;
    density int;
begin
  foreach layout in array array['text100','uuid100','text80','uuid80'] loop
    kind := left(layout,4);
    density := substr(layout,5)::int;
    execute format('create table %I with (fillfactor=%s) as
        select id::%s, user_id::%s, torrent_id::%s, downloaded_at,
               seed_time, required_seed_time, is_hnr, is_exempt, completed_at
        from public.hnr_tracking order by id', layout,density,kind,kind,kind);
    execute format('alter table %I add primary key (id)',layout);
    execute format('create unique index on %I (user_id,torrent_id)',layout);
    execute format('create index on %I (user_id)',layout);
    execute format('create index on %I (torrent_id)',layout);
    execute format('create index on %I (is_hnr)',layout);
    execute format('analyze %I',layout);
  end loop;
end $$;
select relname,round(pg_table_size(oid)/1048576.0,2) as heap_mib,
       round(pg_indexes_size(oid)/1048576.0,2) as indexes_mib,
       round(pg_total_relation_size(oid)/1048576.0,2) as total_mib
from pg_class where relnamespace='history_bench'::regnamespace and relkind='r' order by relname;

-- Draw one interleaved set of distinct pairs, then use the exact same keys
-- in each layout. Keep the same text inputs as the Rust PostgreSQL client.
create temp table sample as
select user_id,torrent_id,row_number() over (order by torrent_id,user_id) as n
from (select user_id,torrent_id from public.hnr_tracking
      where not is_exempt and completed_at is null order by md5(user_id||torrent_id) limit 10000) q;
create temp table results(layout text, round_no int, operation text, ms numeric, blocks int, wal bigint);
do $$
declare
  layout text;
  kind text;
  plan jsonb;
  ids text[];
  torrents text[];
  op text;
  query text;
  layouts text[] := array['text100','uuid100','text80','uuid80'];
begin
  for i in 1..5 loop
    select array_agg(user_id order by n),array_agg(torrent_id order by n)
      into ids,torrents from sample where n between (i-1)*2000+1 and i*2000;
    for j in 0..3 loop
      layout := layouts[1+((i+j)%4)];
      kind := left(layout,4);
      foreach op in array array['lookup','credit'] loop
        query := case when op='lookup' then 'select h.seed_time from '||layout||' h join '
                      else 'update '||layout||' h set seed_time = h.seed_time+30,
                        is_hnr = case when h.seed_time+30 >= h.required_seed_time then false else h.is_hnr end,
                        completed_at = case when h.seed_time+30 >= h.required_seed_time then now() else h.completed_at end
                        from ' end;
        query := query || 'unnest($1::text[], $2::text[]) k(member,torrent) ' ||
                 case when op='lookup' then 'on ' else 'where ' end ||
                 format('h.user_id=k.member::%s and h.torrent_id=k.torrent::%s',kind,kind) ||
                 ' and h.completed_at is null and not h.is_exempt';
        if op='credit' then query := query || ' returning h.seed_time'; end if;
        execute 'explain (analyze,buffers,wal,timing off,format json) '||query into plan using ids,torrents;
        if (plan->0->'Plan'->>'Actual Rows')::int <> 2000 then
          raise exception 'Incomplete batch on %', layout;
        end if;
        insert into results values (layout,i,op,(plan->0->>'Execution Time')::numeric,
            (plan->0->'Plan'->>'Shared Hit Blocks')::int + (plan->0->'Plan'->>'Shared Read Blocks')::int,
            (plan->0->'Plan'->>'WAL Bytes')::bigint);
      end loop;
    end loop;
  end loop;
end $$;
-- First batch warms the caches. Summarise the four rotations.
select layout,operation,round(percentile_cont(0.5) within group (order by ms)::numeric,2) as median_ms,
       round(avg(blocks)) as mean_blocks,round(avg(wal)/1024) as mean_wal_kib
from results where round_no>1 group by layout,operation order by operation,layout;
select relname,n_tup_upd,n_tup_hot_upd
from pg_stat_xact_user_tables where schemaname='history_bench' order by relname;
rollback;
