-- Only for an empty disposable database with the Trackarr schema.
-- One row of history per member. No real credentials or torrent files.
\set ON_ERROR_STOP on
begin;
do $$
begin
  if exists (select 1 from users) or exists (select 1 from torrents) then
    raise exception 'Expected an empty test database';
  end if;
end $$;
insert into users(id,username,passkey) select md5('u'||i)::uuid::text,'load_u'||i,md5('pk'||i) from generate_series(1,453111) i;
insert into torrents(id,info_hash,name,size,is_approved,uploader_id,created_at)
select md5('t'||i)::uuid::text, md5('t'||i)||left(md5('x'||i),8), 'sample '||md5(i::text),536870912,true,md5('u'||i)::uuid::text,now()-i*interval '1 minute' from generate_series(1,347871) i;
-- A private upload on page one. The renewal probe uses other torrents.
update torrents set is_approved=false where id=md5('t2')::uuid::text;
insert into hnr_tracking(id,user_id,torrent_id,completed_at) select md5('h'||i)::uuid::text, md5('u'||i)::uuid::text, md5('t'||(1+(i*17)%347871))::uuid::text, case when i%10=0 then null else now() end from generate_series(1,453111) i;
commit;
analyze;
