#!/usr/bin/env bash
# Build the previous same-schema pilot offline. Only the pinned lab revision
# runs here. It never shares .env, build output or a working tree with HEAD.
set -euo pipefail
cd "$(dirname "$0")/../.."
previous=ef97de6a6254aece3e02ed296568191eb135e0f1
if ! git cat-file -e "$previous^{commit}" 2>/dev/null; then
  echo "The pinned pilot revision is absent. Fetch the original branch history before this rehearsal." >&2
  exit 1
fi
git diff --exit-code "$previous" HEAD -- package-lock.json server/db/schema.ts server/db/migrations
git diff --exit-code HEAD -- package-lock.json server/db/schema.ts server/db/migrations
mkdir -p e2e-results/federation/release
work=$(mktemp -d e2e-results/federation/release/previous.XXXXXXXX)
git archive "$previous" -- app i18n nuxt.config.ts package.json package-lock.json public scripts/build-cli.mjs \
  server shared tailwind.config.ts tools tsconfig.json types | tar xf - -C "$work"
ln -s "$PWD/node_modules" "$work/node_modules"
(cd "$work" && env -i PATH="$PATH" HOME="$HOME" NUXT_TELEMETRY_DISABLED=1 npm run build)
echo "Run the extended rehearsal with LAB_PREVIOUS=$work bash tests/federation/lab.sh --release"
