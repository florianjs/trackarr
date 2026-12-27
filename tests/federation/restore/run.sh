#!/usr/bin/env bash
# Called with the fresh schema-only dump from v1/run.sh --restore.
set -euo pipefail
export COPYFILE_DISABLE=1
test -s .output/server/index.mjs
test "$(basename "$1")" = schema.sql
tar -cf - scripts/{archive.py,backup.sh,restore.sh,db-transfer-ownership.sql,db-isolate-federation.sql,db-reset-rest-api.sql,db-review-recovery.sql} \
  package.json server/db/migrations/{[0-9]*.sql,federation-hooks.sql} .output/server .output/public \
  tests/federation/archives/setup.sh tests/federation/restore/{exercise.py,compose.sh,check.mjs} \
  -C "$(dirname "$1")" schema.sql |
  docker run --rm --pull=never -i --network none --memory 1200m --pids-limit 200 --cpus 2 \
    -e FULL_RESTORE=1 trackarr-restore:lab bash -ec 'tar --warning=no-unknown-keyword -xf -; bash tests/federation/archives/setup.sh'
