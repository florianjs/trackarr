#!/bin/bash
# New, disposable PostgreSQL cluster only. No project .env, named volumes or production DSN.
set -euo pipefail
cd "$(dirname "$0")/../.."
case ${1:-} in
  ''|--release|--rarity|--capacity|--succession|--inventory|--paths|--credit|--partition|--tracker|--rarity-ui|--panic|--browser) ;;
  *) echo "Unknown rehearsal: $1" >&2; exit 2 ;;
esac
password=$(node -p "require('node:crypto').randomBytes(24).toString('hex')")
image=postgres:17-alpine
if [[ ${1:-} == --release && ${LAB_POSTGRES_MAJOR:-17} == 16 ]]; then image=postgres:16-alpine; fi
container=$(docker run --rm -d --pull=never -e POSTGRES_PASSWORD="$password" -e POSTGRES_DB=lab_a \
  -p 127.0.0.1::5432 "$image")
cache= certs=
# Try every step: a container that already exited must not leave the rest.
cleanup() {
  for name in $container $cache; do
    docker stop "$name" >/dev/null || echo "Could not stop $name" >&2
  done
  if [[ -n $certs ]]; then rm -f "$certs/key.pem" "$certs/cert.pem"; rmdir "$certs" || true; fi
}
trap cleanup EXIT
port=$(docker port "$container" 5432/tcp | cut -d: -f2)
export DATABASE_URL="postgres://postgres:$password@127.0.0.1:$port/lab_a"
for i in {1..45}; do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres -d lab_a >/dev/null; then break; fi
  sleep 1
done
docker exec -i "$container" psql -v ON_ERROR_STOP=1 -U postgres -d lab_a < docker/postgres/init.sql
if [[ ${1:-} == --release ]]; then
  # Only the bootstrap role installs extensions. Migrations, app and pause
  # run as a schema writer with no cluster-level privileges.
  docker exec -i "$container" psql -X -v ON_ERROR_STOP=1 -U postgres -d lab_a <<'SQL'
\getenv lab_password POSTGRES_PASSWORD
CREATE ROLE lab_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'lab_password';
GRANT CREATE ON SCHEMA public TO lab_app;
SQL
  export DATABASE_URL="postgres://lab_app:$password@127.0.0.1:$port/lab_a"
  # Apply the exact schema of v2.1.0, before the federation tables existed.
  mkdir -p e2e-results/federation/release
  baseline=$(mktemp -d e2e-results/federation/release/schema.XXXXXXXX)
  git show c22d953e3df88a220df82fa6b17f2c72ee6618ec:server/db/schema.ts > "$baseline/schema.ts"
  printf 'export default {dialect:"postgresql",schema:"./%s/schema.ts",dbCredentials:{url:process.env.DATABASE_URL}}\n' \
    "$baseline" > "$baseline/drizzle.config.ts"
  ./node_modules/.bin/drizzle-kit push --config="$baseline/drizzle.config.ts" </dev/null
  ./node_modules/.bin/tsx tests/federation/release.ts --seed
fi
sh scripts/db-push.sh </dev/null
# Fresh databases must already have the hooks, before any upgrade is run.
docker exec "$container" psql -At -U postgres -d lab_a -c "select count(*) from pg_trigger where tgname = 'federation_torrent_change'" | grep -qx 1
sh scripts/db-push.sh </dev/null
if [[ ${1:-} == --release ]]; then
  docker exec "$container" createdb -U postgres -T lab_a lab_b
  if [[ -n ${LAB_PREVIOUS:-} ]]; then
    cache=$(docker run --rm -d --pull=never -p 127.0.0.1::6379 redis:7-alpine redis-server --requirepass "$password")
    trap 'docker stop "$container" "$cache" >/dev/null' EXIT
    export REDIS_PASSWORD="$password" REDIS_URL="redis://127.0.0.1:$(docker port "$cache" 6379/tcp | cut -d: -f2)"
  fi
  ./node_modules/.bin/tsx tests/federation/release.ts
  exit
fi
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
if [[ ${1:-} == --paths || ${1:-} == --credit ]]; then
  # Reuses the x86-64 timing build of the --trackers exercise.
  cache=$(docker run --rm -d --pull=never -p 127.0.0.1::6379 redis:7-alpine redis-server --requirepass "$password")
  trap 'docker stop "$container" "$cache" >/dev/null' EXIT
  export REDIS_PASSWORD="$password" REDIS_URL="redis://127.0.0.1:$(docker port "$cache" 6379/tcp | cut -d: -f2)"
  export LAB_POSTGRES_CONTAINER="$container"
  if [[ $1 == --credit ]]; then
    cargo build --manifest-path tracker/Cargo.toml --locked --offline
    ./node_modules/.bin/tsx tests/federation/credit.ts
    exit
  fi
  ./node_modules/.bin/tsx tests/federation/partition/paths.ts "${@:2}"
  exit
fi
if [[ ${1:-} == --partition && ${2:-} == --load ]]; then
  for name in lab_d lab_e; do
    docker exec "$container" createdb -U postgres -T lab_a "$name"
  done
  if [[ ${3:-} == --generators && ${6:-} == --trackers ]]; then
    out="$PWD/e2e-results/federation/http-split"
    mkdir -p "$out/build"
    docker run --rm --pull=never -v "$PWD/tracker:/work:ro" -v "$out/build:/lab" -w /work \
      -e CARGO_HOME=/lab/cargo -e CARGO_TARGET_DIR=/lab/target \
      -e CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld rust:1.100-alpine \
      sh -ec 'rustup target add x86_64-unknown-linux-musl
        cargo build --locked --target x86_64-unknown-linux-musl --features announce-timing --release
        rustc --version' > "$out/rust.txt"
  elif [[ ${3:-} == --generators || ${3:-} == --local-trace ]]; then
    cargo build --manifest-path tracker/Cargo.toml --release --locked --offline \
      --features announce-timing --target-dir tracker/target/announce-lab
  else
    cargo build --manifest-path tracker/Cargo.toml --release --locked --offline
  fi
elif [[ ${1:-} == --tracker || ${1:-} == --partition ]]; then
  cargo build --manifest-path tracker/Cargo.toml --locked --offline
  if [[ ${1:-} == --tracker ]]; then export LAB_TRACKER=1; fi
fi
if [[ ${1:-} == --rarity-ui ]]; then export LAB_RARITY_UI=1; set -- --browser; fi
if [[ ${1:-} == --panic ]]; then export LAB_PANIC=1; set -- --browser; fi
if [[ ${1:-} == --browser || ${1:-} == --tracker || ${1:-} == --partition ]]; then
  cache=$(docker run --rm -d --pull=never -p 127.0.0.1::6379 redis:7-alpine redis-server --requirepass "$password")
  trap 'docker stop "$container" "$cache" >/dev/null' EXIT
  export REDIS_PASSWORD="$password" REDIS_URL="redis://127.0.0.1:$(docker port "$cache" 6379/tcp | cut -d: -f2)"
  certs=$(mktemp -d)
  if [[ ${1:-} == --partition ]]; then
    test -f .output/server/index.mjs
    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1 \
      -subj '/CN=a.example' -addext 'subjectAltName=DNS:a.example,DNS:b.example,DNS:c.example,IP:127.0.0.1' \
      -keyout "$certs/key.pem" -out "$certs/cert.pem"
    NODE_EXTRA_CA_CERTS="$certs/cert.pem" LAB_KEY="$certs/key.pem" NODE_ENV=test \
      FEDERATION_DISABLED=false TRACKARR_DEMO=false ./node_modules/.bin/tsx tests/federation/partition/run.ts "${@:2}"
    exit
  fi
  docker exec "$container" createdb -U postgres -T lab_a lab_web
  docker exec "$container" createdb -U postgres -T lab_a lab_receiver
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1 \
    -subj '/CN=partner.example' -addext 'subjectAltName=DNS:partner.example,IP:127.0.0.1' \
    -keyout "$certs/key.pem" -out "$certs/cert.pem"
  LAB_REDIS_CONTAINER="$cache" NODE_EXTRA_CA_CERTS="$certs/cert.pem" LAB_KEY="$certs/key.pem" ./node_modules/.bin/tsx tests/federation/browser.ts
  if [[ ${LAB_RARITY_UI:-} == 1 || ${LAB_PANIC:-} == 1 ]]; then exit; fi
fi
./node_modules/.bin/tsx tests/federation/lab.ts
./node_modules/.bin/tsx tests/federation/sync.ts
