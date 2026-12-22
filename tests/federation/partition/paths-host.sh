# Sent to the remote host over SSH. Arguments: private directory, name, binary
# size, dump size, node image. Everything disappears on EOF or after 15 min.
set -euo pipefail
dir=$1 name=$2 size=$3 dump=$4 node=$5
umask 077
cleanup() {
  docker rm -f "$name-relay" "$name-near" "$name-far" "$name-redis" "$name-pg" >/dev/null 2>&1 || true
  rm -f "$dir/tracker" "$dir/dump.sql" "$dir/io/http-near" "$dir/io/http-far" "$dir/io/pg-far" "$dir/io/redis-far"
  rmdir "$dir/io" "$dir"
}
trap cleanup EXIT
head -c "$size" > "$dir/tracker"
head -c "$dump" > "$dir/dump.sql"
IFS= read -r password
IFS= read -r token
chmod 500 "$dir/tracker"
export POSTGRES_PASSWORD=$password REDIS_PASSWORD=$password TRACKER_INTERNAL_TOKEN=$token IP_HASH_SECRET=$token
common=(--rm --pull=never --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 128)
docker run -d "${common[@]}" --name "$name-pg" --network none --memory 768m --cpuset-cpus 3 --user 70:70 \
  --tmpfs /var/lib/postgresql/data:uid=70,gid=70,mode=700 --tmpfs /var/run/postgresql:uid=70,gid=70 --tmpfs /tmp \
  -e POSTGRES_PASSWORD -e POSTGRES_DB=lab_a postgres:17-alpine >/dev/null
common+=(--network "container:$name-pg")
docker run -d "${common[@]}" --name "$name-redis" --memory 128m --cpuset-cpus 3 --user 999:1000 -e REDIS_PASSWORD \
  redis:7-alpine sh -c 'exec redis-server --save "" --requirepass "$REDIS_PASSWORD"' >/dev/null
for i in $(seq 40); do
  if docker exec "$name-pg" pg_isready -q -h 127.0.0.1 -U postgres -d lab_a; then break; fi
  sleep 0.5
done
docker exec -i "$name-pg" psql -q -v ON_ERROR_STOP=1 -U postgres -d lab_a < "$dir/dump.sql" >/dev/null
docker run -d "${common[@]}" --name "$name-relay" --memory 128m --cpuset-cpus 3 -v "$dir/io:/io" \
  "$node" node --input-type=module -e "$RELAY" >/dev/null
for i in $(seq 40); do test -S "$dir/io/http-near" && break; sleep 0.25; done
start() {
  export DATABASE_URL="postgres://postgres:$password@127.0.0.1:$2/lab_a"
  docker run -d "${common[@]}" --name "$name-$1" --memory 384m --cpuset-cpus 2 -v "$dir/tracker:/tracker:ro" \
    -e DATABASE_URL -e REDIS_PASSWORD -e TRACKER_INTERNAL_TOKEN -e IP_HASH_SECRET -e DB_SSL=false \
    -e "REDIS_URL=redis://127.0.0.1:$3" -e "REDIS_KEY_PREFIX=paths-$1:" -e TRACKER_LOOPBACK_ONLY=true \
    -e "TRACKER_HTTP_PORT=$4" -e "TRACKER_INTERNAL_PORT=$5" -e RUST_LOG=error "$node" /tracker >/dev/null
  for i in $(seq 40); do
    if docker exec -e "TRACKER_INTERNAL_PORT=$5" "$name-$1" /tracker --healthcheck; then return; fi
    sleep 0.25
  done
  return 1
}
start near 5432 6379 8080 8090
start far 5433 6380 8081 8091
timeout 900 docker run -i "${common[@]}" --memory 512m --cpuset-cpus 4 -v "$dir/io:/io" \
  "$node" node --input-type=module -e "$DRIVER"
