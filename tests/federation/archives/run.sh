#!/usr/bin/env bash
# No repository mount, SSH agent, host keys, .env, exposed port or external route.
set -euo pipefail
cd "$(dirname "$0")/../../.."
docker build -t trackarr-archive-lab:v3 - < tests/federation/archives/Dockerfile
export COPYFILE_DISABLE=1
tar --format=ustar -cf - scripts/archive.py scripts/backup.sh scripts/restore.sh package.json server/db/migrations/[0-9]*.sql \
    tests/federation/archives/{exercise.py,setup.sh} |
  docker run --rm -i --network none --memory 640m --pids-limit 160 --cpus 1.5 \
    trackarr-archive-lab:v3 bash -ec 'tar xf -; bash tests/federation/archives/setup.sh'
