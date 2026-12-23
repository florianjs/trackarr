#!/bin/bash
# Payment tests that need a real PostgreSQL: a new, disposable cluster only.
# No project .env, named volumes or production DSN.
set -euo pipefail
cd "$(dirname "$0")/../.."
password=$(node -p "require('node:crypto').randomBytes(24).toString('hex')")
container=$(docker run --rm -d --pull=missing -e POSTGRES_PASSWORD="$password" -e POSTGRES_DB=payments \
  -p 127.0.0.1::5432 postgres:17-alpine)
trap 'docker stop "$container" > /dev/null' EXIT
port=$(docker port "$container" 5432/tcp | cut -d: -f2)
export DATABASE_URL="postgres://postgres:$password@127.0.0.1:$port/payments"
for _ in {1..45}; do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres -d payments > /dev/null; then break; fi
  sleep 1
done
docker exec -i "$container" psql -v ON_ERROR_STOP=1 -U postgres -d payments < docker/postgres/init.sql
sh scripts/db-push.sh < /dev/null
PAYMENTS_TEST_DATABASE=1 npx vitest run tests/payments
