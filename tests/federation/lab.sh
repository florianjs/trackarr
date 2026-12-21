#!/bin/bash
# New, disposable PostgreSQL cluster only. No project .env, named volumes or production DSN.
set -euo pipefail
cd "$(dirname "$0")/../.."
password=$(node -p "require('node:crypto').randomBytes(24).toString('hex')")
container=$(docker run --rm -d --pull=never -e POSTGRES_PASSWORD="$password" -e POSTGRES_DB=lab_a \
  -p 127.0.0.1::5432 postgres:17-alpine)
trap 'docker stop "$container" >/dev/null' EXIT
port=$(docker port "$container" 5432/tcp | cut -d: -f2)
export DATABASE_URL="postgres://postgres:$password@127.0.0.1:$port/lab_a"
for i in {1..45}; do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres -d lab_a >/dev/null; then break; fi
  sleep 1
done
docker exec -i "$container" psql -v ON_ERROR_STOP=1 -U postgres -d lab_a < docker/postgres/init.sql
sh scripts/db-push.sh </dev/null
# Fresh databases must already have the hooks, before any upgrade is run.
docker exec "$container" psql -At -U postgres -d lab_a -c "select count(*) from pg_trigger where tgname = 'federation_torrent_change'" | grep -qx 1
sh scripts/db-push.sh </dev/null
if [[ ${1:-} == --rarity ]]; then
  ./node_modules/.bin/tsx tests/federation/rarity.ts
  exit
fi
if [[ ${1:-} == --capacity ]]; then
  ./node_modules/.bin/tsx tests/federation/capacity.ts
  exit
fi
for name in lab_b lab_c lab_sync; do
  docker exec "$container" createdb -U postgres -T lab_a "$name"
done
if [[ ${1:-} == --succession ]]; then
  for name in lab_d lab_e; do
    docker exec "$container" createdb -U postgres -T lab_a "$name"
  done
  ./node_modules/.bin/tsx tests/federation/succession.ts
  exit
fi
if [[ ${1:-} == --inventory ]]; then
  for name in lab_origin lab_mirror; do
    docker exec "$container" createdb -U postgres -T lab_a "$name"
  done
  ./node_modules/.bin/tsx tests/federation/inventory.ts start
  ./node_modules/.bin/tsx tests/federation/inventory.ts resume
  exit
fi
if [[ ${1:-} == --tracker ]]; then
  cargo build --manifest-path tracker/Cargo.toml --locked --offline
  export LAB_TRACKER=1
fi
if [[ ${1:-} == --rarity-ui ]]; then export LAB_RARITY_UI=1; set -- --browser; fi
if [[ ${1:-} == --browser || ${1:-} == --tracker ]]; then
  docker exec "$container" createdb -U postgres -T lab_a lab_web
  docker exec "$container" createdb -U postgres -T lab_a lab_receiver
  cache=$(docker run --rm -d --pull=never -p 127.0.0.1::6379 redis:7-alpine redis-server --requirepass "$password")
  trap 'docker stop "$container" "$cache" >/dev/null' EXIT
  export REDIS_PASSWORD="$password" REDIS_URL="redis://127.0.0.1:$(docker port "$cache" 6379/tcp | cut -d: -f2)"
  certs=$(mktemp -d)
  trap 'docker stop "$container" "$cache" >/dev/null; unlink "$certs/key.pem"; unlink "$certs/cert.pem"; rmdir "$certs"' EXIT
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1 \
    -subj '/CN=partner.example' -addext 'subjectAltName=DNS:partner.example,IP:127.0.0.1' \
    -keyout "$certs/key.pem" -out "$certs/cert.pem"
  LAB_REDIS_CONTAINER="$cache" NODE_EXTRA_CA_CERTS="$certs/cert.pem" LAB_KEY="$certs/key.pem" ./node_modules/.bin/tsx tests/federation/browser.ts
  if [[ ${LAB_RARITY_UI:-} == 1 ]]; then exit; fi
fi
./node_modules/.bin/tsx tests/federation/lab.ts
./node_modules/.bin/tsx tests/federation/sync.ts
