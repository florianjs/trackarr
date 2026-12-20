-- Only in a disposable database initialized by scale.sql. Copies the synthetic
-- users twice and rolls back both copies. Allow at least 2 GB of disk headroom.
\set ON_ERROR_STOP on
begin;
do $$
begin
  if (select count(*) from users) <> 453111 or
      not exists(select 1 from users where username='load_u453111' and passkey=md5('pk453111')) then
    raise exception 'Expected the synthetic scale.sql fixture';
  end if;
end $$;

create schema scale_bench;
create table scale_bench.packed (like users including all) with (fillfactor=100);
create table scale_bench.spare (like users including all) with (fillfactor=75);
insert into scale_bench.packed select * from users order by username;
insert into scale_bench.spare select * from scale_bench.packed;
analyze scale_bench.packed;
analyze scale_bench.spare;
select relname,pg_size_pretty(pg_table_size(oid)) as heap from pg_class
where relnamespace='scale_bench'::regnamespace and relkind='r';

-- One credit per distinct member, spread over the table.
create temp table batches as
select n,array_agg(md5('u'||i)::uuid::text) as ids, array_agg(0::bigint) as zeros,
       array_agg(0.20::float8) as credits
from (values (33728),(100174)) as sizes(n),
lateral generate_series(1,n) g, lateral (select 1+(g*7919)%453111 as i) member
group by n;

do $$
declare
    b record;
    name text;
    started timestamptz;
    changed int;
begin
    for b in select * from batches order by n loop
        foreach name in array array['packed','spare'] loop
            started := clock_timestamp();
            execute format('update scale_bench.%I u set uploaded=u.uploaded+v.up,
                downloaded=u.downloaded+v.down,bonus_points=u.bonus_points+v.bonus
                from unnest($1,$2,$2,$3) v(id,up,down,bonus) where u.id=v.id',name)
            using b.ids,b.zeros,b.credits;
            get diagnostics changed = row_count;
            if changed <> b.n then raise exception 'wrong row count %',changed; end if;
            raise notice '% rows %, %',name,changed,clock_timestamp()-started;
        end loop;
    end loop;
end $$;
rollback;
