#!/usr/bin/env bash
# bash tests/federation/v1/run.sh [--consent|--peers|--neutral|--clients|--restore|--handover] [--vps origin-ssh west-ssh east-ssh]
set -euo pipefail
cd "$(dirname "$0")/../../.."
mode=recovery
unset LAB_HANDOVER TRACKARR_LAB_NEUTRAL
if [[ ${1:-} == --handover ]]; then
  [[ $# == 1 ]] || exit 2
  export LAB_HANDOVER=1
  shift
fi
if [[ ${1:-} == --restore ]]; then
  [[ $# == 1 ]] || exit 2
  mode=restore
  shift
fi
if [[ ${1:-} == --consent ]]; then mode=consent; shift; fi
if [[ ${1:-} == --peers ]]; then mode=peers; shift; fi
if [[ ${1:-} == --neutral ]]; then
  [[ $# == 1 ]] || exit 2
  mode=peers
  export TRACKARR_LAB_NEUTRAL=1
  shift
fi
if [[ ${1:-} == --clients ]]; then
  mode=peers
  export TRACKARR_LAB_CLIENTS=1
  shift
  docker build --pull=false -t trackarr-client-lab:v2 - < tests/federation/clients/Dockerfile
  docker run --rm --network none trackarr-client-lab:v2 sh -c 'aria2c -v | head -1; transmission-cli -V'
fi
[[ $# == 0 || ( $# == 4 && ${1:-} == --vps ) ]] || exit 2
if [[ $mode == recovery ]]; then
  test -f .output/server/index.mjs
  cargo build --manifest-path tracker/Cargo.toml --locked --offline
elif [[ $mode == peers ]]; then
  cargo build --manifest-path tracker/Cargo.toml --locked --offline --features peer-lab
fi
umask 077
work=$(mktemp -d)
container=
cache=
cleanup() {
  if [[ -n $container ]]; then docker stop "$container" >/dev/null; fi
  if [[ -n $cache ]]; then docker stop "$cache" >/dev/null; fi
  unlink "$work/anchor.json" 2>/dev/null || true
  unlink "$work/schema.sql" 2>/dev/null || true
  if [[ $mode == peers ]]; then
    unlink "$work/key.pem" 2>/dev/null || true
    unlink "$work/cert.pem" 2>/dev/null || true
  fi
  rmdir "$work"
}
trap cleanup EXIT
export POSTGRES_PASSWORD=$(openssl rand -hex 24)
container=$(docker run --rm -d --pull=never -e POSTGRES_PASSWORD -e POSTGRES_DB=rehearsal \
  -p 127.0.0.1::5432 postgres:17-alpine)
port=$(docker port "$container" 5432/tcp | cut -d: -f2)
for attempt in {1..45}; do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres -d rehearsal >/dev/null; then break; fi
  sleep 1
done
docker exec -i "$container" psql -v ON_ERROR_STOP=1 -U postgres -d rehearsal < docker/postgres/init.sql
DATABASE_URL="postgres://postgres:$POSTGRES_PASSWORD@127.0.0.1:$port/rehearsal" sh scripts/db-push.sh </dev/null
# Empty schema only. Omit psql meta commands and the PG17-only session setting.
docker exec "$container" pg_dump -U postgres -s -O -x rehearsal | sed '/^\\/d; /^SET transaction_timeout/d' > "$work/schema.sql"
docker stop "$container" >/dev/null
container=
unset POSTGRES_PASSWORD
if [[ $mode == restore ]]; then
  bash tests/federation/restore/run.sh "$work/schema.sql"
  exit
fi
if [[ $mode == consent ]]; then
  ./node_modules/.bin/tsx tests/federation/consent-sites.ts "$work/schema.sql" "$@"
  exit
fi
export REDIS_PASSWORD=$(openssl rand -hex 24)
cache=$(docker run --rm -d --pull=never -p 127.0.0.1::6379 redis:7-alpine redis-server --requirepass "$REDIS_PASSWORD")
export REDIS_URL="redis://127.0.0.1:$(docker port "$cache" 6379/tcp | cut -d: -f2)"
if [[ $mode == peers ]]; then
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1 \
    -subj '/CN=a.example' -addext 'subjectAltName=DNS:a.example,DNS:b.example,DNS:c.example' \
    -keyout "$work/key.pem" -out "$work/cert.pem"
  NODE_ENV=test LAB_REDIS_CONTAINER="$cache" NODE_EXTRA_CA_CERTS="$work/cert.pem" LAB_KEY="$work/key.pem" \
    ./node_modules/.bin/tsx tests/federation/peers.ts "$work/schema.sql" "$@"
  exit
fi
./node_modules/.bin/tsx tests/federation/v1/run.ts "$work/schema.sql" "$@"
