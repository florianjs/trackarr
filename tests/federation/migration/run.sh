#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
npm run build:cli
docker build --pull=false -t trackarr-migration:lab tests/federation/migration
work=$(mktemp -d)
trap 'unlink "$work/check.mjs" 2>/dev/null || true; rmdir "$work"' EXIT
node_modules/.bin/esbuild tests/federation/migration/check.mjs --platform=node --format=esm --bundle --outfile="$work/check.mjs"
COPYFILE_DISABLE=1 tar -cf - public/tools/trackarr-upload.mjs -C "$work" check.mjs |
  docker run --rm --network none -i trackarr-migration:lab sh -ec 'cd /tmp; tar xf -; node check.mjs'
