#!/bin/sh
# Database schema push script
# Automatically adapts DATABASE_URL for local execution

set -e

# Read only the connection URL. An empty "export" would print every secret
# in the environment when .env exists but has no DATABASE_URL entry.
if [ -z "$DATABASE_URL" ] && [ -f .env ]; then
  DATABASE_URL=$(node -p "require('node:util').parseEnv(require('node:fs').readFileSync('.env', 'utf8')).DATABASE_URL || ''")
fi

# Default URL if not set
DATABASE_URL="${DATABASE_URL:-postgres://tracker:tracker@postgres:5432/trackarr}"

# Only replace docker hostnames with localhost if NOT running in Docker
# Check if we're in Docker by looking for /.dockerenv or running hostname check
if [ ! -f /.dockerenv ] && [ "$(hostname)" != "trackarr-app" ]; then
  LOCAL_URL=$(echo "$DATABASE_URL" | sed -E 's/@(postgres|pgbouncer|db|trackarr-db):/@localhost:/g')
  echo "🔄 Pushing schema to database (local mode)..."
  DATABASE_URL="$LOCAL_URL"
else
  echo "🔄 Pushing schema to database (Docker mode)..."
fi
echo ""

echo "📜 Applying guarded SQL migrations..."
DATABASE_URL="$DATABASE_URL" node ./scripts/apply-sql-migrations.mjs
echo ""

if [ -t 0 ] && [ -t 1 ]; then
  # Interactive: drizzle-kit can ask its questions
  DATABASE_URL="$DATABASE_URL" npx drizzle-kit push "$@"
else
  # drizzle-kit can exit 0 after a failed query or an unanswered prompt.
  # Keep the actual exit status too (a pipeline through tee would hide it).
  PUSH_LOG=$(mktemp)
  trap 'rm -f "$PUSH_LOG"' EXIT
  status=0
  DATABASE_URL="$DATABASE_URL" npx drizzle-kit push "$@" > "$PUSH_LOG" 2>&1 || status=$?
  cat "$PUSH_LOG"
  if [ "$status" -ne 0 ] || grep -Eiq '(^|[^[:alpha:]])[[:alpha:]]*error:' "$PUSH_LOG"; then
    echo ""
    echo "❌ Schema push failed: see the error above"
    exit 1
  fi
fi

echo ""
DATABASE_URL="$DATABASE_URL" node ./scripts/apply-sql-migrations.mjs --after-push
echo "✅ Schema pushed successfully"
