#!/bin/bash
# freeze-repro.sh <lock key> <label> : 60 logins held inside their transaction for
# HOLD seconds (12 by default), as a slow database does, on a cold settings cache,
# then released at once. <lock key> is SHARED_IP_LOCK in server/utils/multiAccount.ts
# (7202611). Before the December 2026 fix the pool never recovered from this.
D=$(cd "$(dirname "$0")" && pwd); K=$1; label=$2
docker restart trackarr-app >/dev/null; sleep 25
docker exec -i trackarr-db sh -c 'PGPASSWORD=$POSTGRES_PASSWORD psql -q -U $POSTGRES_USER -d $POSTGRES_DB -At' <<SQL >/dev/null &
select count(pg_advisory_lock($K, hashtext('10.'||((u>>16)&255)||'.'||((u>>8)&255)||'.'||(u&255)))) from generate_series(5001,5060) u;
select pg_sleep(${HOLD:-12});
SQL
holder=$!
sleep 2
K6_CPUS=6-8 "$D/k6.sh" login-burst.js "burst-$label" N=60 | tail -1 &
burst=$!
wait $holder
echo "locks released"
for t in 10 40 100; do
  sleep $([ $t = 10 ] && echo 10 || echo $((t == 40 ? 30 : 60)))
  state=$("$D/psql.sh" "select coalesce(string_agg(state||'='||n, ' '), 'none') from (select state, count(*) n from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid() group by 1) s")
  health=$(curl -sk -o /dev/null -w '%{http_code}' --max-time 8 --resolve trackarr.localhost:443:127.0.0.1 -H 'X-Test-Client: 10.9.9.9' https://trackarr.localhost/api/health)
  echo "t+${t}s after release: connections [$state] health=$health"
done
wait $burst
