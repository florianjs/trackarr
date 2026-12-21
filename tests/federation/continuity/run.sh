#!/usr/bin/env bash
# Real clients on independent loopback networks. Only a bundled synthetic test enters Docker.
set -euo pipefail
cd "$(dirname "$0")/../../.."
docker build --pull=false -t trackarr-continuity:lab tests/federation/continuity
work=$(mktemp -d)
trap 'unlink "$work/client.mjs" 2>/dev/null || true; rmdir "$work"' EXIT
node_modules/.bin/esbuild tests/federation/continuity/client.mjs --platform=node --format=esm --bundle --outfile="$work/client.mjs"
docker run --rm --network none trackarr-continuity:lab sh -ec 'aria2c -v | head -1; transmission-cli -V; qbittorrent-nox --version'
pids=()
for client in aria2 transmission qBittorrent; do
  for scenario in single replicated; do
    docker run --rm --network none --cap-drop=ALL --security-opt=no-new-privileges --memory=192m --pids-limit=96 \
      -i trackarr-continuity:lab node --input-type=module - "$client" "$scenario" < "$work/client.mjs" &
    pids+=("$!")
  done
done
status=0
# Distinguish a working client losing its primary from cold-start stop notifications.
docker run --rm --network none --cap-drop=ALL --security-opt=no-new-privileges --memory=192m --pids-limit=96 \
  -i trackarr-continuity:lab node --input-type=module - transmission warm < "$work/client.mjs" &
pids+=("$!")
# Control: one tier with only the primary, compared to a file without announce-list.
docker run --rm --network none --cap-drop=ALL --security-opt=no-new-privileges --memory=192m --pids-limit=96 \
  -i trackarr-continuity:lab node --input-type=module - transmission one-tier < "$work/client.mjs" &
pids+=("$!")
# Simulate an obsolete URL still answering HTTP 410 on the same local endpoint.
docker run --rm --network none --cap-drop=ALL --security-opt=no-new-privileges --memory=192m --pids-limit=96 \
  -i trackarr-continuity:lab node --input-type=module - qBittorrent retired < "$work/client.mjs" &
pids+=("$!")
for pid in "${pids[@]}"; do wait "$pid" || status=1; done
exit "$status"
