#!/bin/bash
# k6.sh <script> <run name> [KEY=VALUE ...] : run k6 in the VM, next to Caddy
# K6_CPUS: cores the generator may use (kept apart from the stack)
D=$(cd "$(dirname "$0")" && pwd); script=$1; name=$2; shift 2
[ -f "$D/creds.json" ] || python3 "$D/creds.py" >/dev/null
CADDY_IP=$(docker inspect trackarr-caddy --format '{{(index .NetworkSettings.Networks "trackarr_trackarr-public").IPAddress}}')
VERIFIER=$(python3 -c "import json;print(json.load(open('$D/creds.json'))['verifier'])")
envs=(-e CADDY_IP="$CADDY_IP" -e VERIFIER="$VERIFIER" -e OUT="/out/$name.json")
for kv in "$@"; do envs+=(-e "$kv"); done
mkdir -p "$D/out"
# Scope the optional port range to the isolated announce generator.
network_args=()
if [[ $script == announce.js && ${K6_WIDE_PORTS:-0} == 1 ]]; then
  network_args+=(--sysctl "net.ipv4.ip_local_port_range=1024 65535")
fi
docker run --rm --name "${K6_NAME:-k6-load}" --user root --network trackarr_trackarr-public --ulimit nofile=200000:200000 \
  "${network_args[@]}" \
  ${K6_CPUS:+--cpuset-cpus "$K6_CPUS"} \
  -v "$D/k6:/scripts:ro" -v "$D/out:/out" "${envs[@]}" grafana/k6:latest run --quiet --no-usage-report "/scripts/$script" 2>&1 | grep -vE "^\s*$" | tail -${TAIL:-45}
