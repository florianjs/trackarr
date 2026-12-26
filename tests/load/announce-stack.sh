#!/usr/bin/env bash
# Exercise a real tracker image with disposable containers and synthetic accounts.
# Only Caddy is published, on an ephemeral loopback port. No host database.
set -euo pipefail
cd "$(dirname "$0")"
image=${1:?Pass a local tracker image}
torrents=${2:-1}
[[ $torrents == 1 || $torrents == 3000 ]] || exit 2
docker image inspect "$image" >/dev/null
dir=$(mktemp -d)
net="trackarr-lab-${dir##*.}"
export TRACKARR_STATS_PREFIX="$net-"
ids=()
cleanup() {
  for ((i=${#ids[@]}-1;i>=0;i--)); do docker stop -t 5 "${ids[i]}" >/dev/null || true; done
  docker network rm "$net" >/dev/null || true
  rm -rf -- "$dir"
}
docker network create "$net" >/dev/null
trap cleanup EXIT
trap 'exit 1' INT TERM HUP
start() {
  local name=$1
  shift
  local id
  id=$(docker run -d --rm --pull=never --network "$net" --name "$net-$name" --network-alias "$name" "$@")
  ids+=("$id")
}
wait_for() {
  for _ in {1..60}; do
    if "$@" >/dev/null 2>&1; then return; fi
    sleep 0.5
  done
  echo "Timed out waiting for $*" >&2
  return 1
}
password=$(openssl rand -hex 18)
start db -e POSTGRES_PASSWORD="$password" --tmpfs /var/lib/postgresql/data postgres:17-alpine
start redis redis:7-alpine
wait_for docker exec "$net-db" pg_isready -h 127.0.0.1 -U postgres
docker exec -i "$net-db" psql -U postgres -q -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE settings (key text PRIMARY KEY, value text);
CREATE TABLE users (id text PRIMARY KEY, passkey text UNIQUE, is_banned boolean DEFAULT false,
  is_admin boolean DEFAULT false, is_moderator boolean DEFAULT false, ip_hold boolean DEFAULT false,
  reserved_until bigint, payment_pending boolean DEFAULT false, uploaded bigint DEFAULT 0, downloaded bigint DEFAULT 0,
  bonus_points double precision DEFAULT 0);
CREATE TABLE torrents (id text PRIMARY KEY, info_hash text UNIQUE, is_active boolean DEFAULT true,
  is_approved boolean DEFAULT true, uploader_id text, size bigint DEFAULT 1073741824);
CREATE TABLE hnr_tracking (user_id text, torrent_id text, seed_time integer, required_seed_time integer,
  is_hnr boolean, is_exempt boolean, completed_at timestamp);
INSERT INTO users (id, passkey) SELECT i, md5('pk'||i) FROM generate_series(1,3000) i;
INSERT INTO torrents (id, info_hash) SELECT i, md5('t'||i)||left(md5('x'||i),8) FROM generate_series(1,3000) i;
SQL
start tracker --network-alias trackarr-tracker -e TRACKER_TRUST_PROXY=true \
  -e DATABASE_URL="postgres://postgres:$password@db/postgres" -e REDIS_URL=redis://redis:6379 "$image"
wait_for docker exec "$net-tracker" /trackarr-tracker --healthcheck
# Use the production tracker route with a local certificate and HTTP/1.1.
sed -n '1,/^# Main application/p; /^# Tracker announce endpoint/,/^# Monitoring:/p' \
  ../../docker/caddy/Caddyfile | sed '/^{\$TRACKER_DOMAIN/a\
  tls internal
' > "$dir/Caddyfile"
start caddy -p 127.0.0.1::443 -e TRACKER_DOMAIN=announce.trackarr.localhost -e CADDY_PROTOCOLS=h1 \
  -v "$dir/Caddyfile:/etc/caddy/Caddyfile:ro" caddy:2.11.9-alpine
addr=$(docker port "$net-caddy" 443/tcp)
port=${addr##*:}
url="https://announce.trackarr.localhost:$port"
wait_for curl --disable --noproxy '*' --resolve "announce.trackarr.localhost:$port:127.0.0.1" -ksS --max-time 2 "$url/announce"
load=(k6 run --quiet --no-usage-report --address= -e CADDY_IP=127.0.0.1 -e TRACKER_URL="$url" -e USERS=3000 -e PPU=1 -e TORRENTS="$torrents")
echo "image=$image torrents=$torrents"
"${load[@]}" -e MODE=populate -e VUS=30 k6/announce.js | tee "$dir/populate"
grep -q '^announce_ok 100.00% of 3000,' "$dir/populate"
sleep 3
for count in 0 50; do
  echo "numwant=$count"
  python3 network.py > "$dir/samples"
  "${load[@]}" -e MODE=steady -e RATE=100 -e DURATION=10s -e NUMWANT="$count" k6/announce.js > "$dir/result" &
  client=$!
  for _ in {1..4}; do sleep 2; python3 network.py >> "$dir/samples"; done
  wait "$client"
  python3 network.py >> "$dir/samples"
  cat "$dir/result"
  grep -q '^announce_ok ok=100.00% (0 failed of [1-9]' "$dir/result"
  grep -qx 'announce_dropped 0' "$dir/result"
  python3 network.py "$dir/samples"
done
