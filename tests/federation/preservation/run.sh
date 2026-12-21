#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
docker build --pull=false -t trackarr-migration:lab tests/federation/migration
node_modules/.bin/esbuild tests/federation/preservation/check.mjs --platform=node --format=esm --bundle |
  docker run --rm --network none -i trackarr-migration:lab node --input-type=module
