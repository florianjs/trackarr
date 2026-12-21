#!/usr/bin/env bash
# Run only on a test host. No host ports, no requests to a live tracker.
set -euo pipefail
cd "$(dirname "$0")"
rate=${RATE:-333}
duration=${SECONDS_PER_RUN:-20}
repeats=${REPEATS:-3}
proxy_cpus=${PROXY_CPUS:-0,1}
client_cpus=${CLIENT_CPUS:-2,3}
origin_cpu=${ORIGIN_CPU:-4}
[[ $rate =~ ^[1-9][0-9]*$ && $duration =~ ^[1-9][0-9]*$ && $repeats =~ ^[1-9][0-9]*$ ]]
[[ -f /sys/fs/cgroup/cgroup.controllers ]] || { echo "Requires Linux cgroup v2"; exit 1; }

dir=$(mktemp -d)
net="trackarr-edge-${dir##*.}"
cleanup() {
  docker ps -aq --filter "label=trackarr.edge=$net" | xargs -r docker rm -f >/dev/null
  docker network rm "$net" >/dev/null
  rm -rf -- "$dir"
}
docker network create --internal "$net" >/dev/null
trap cleanup EXIT
trap 'exit 1' INT TERM HUP
run=(docker run --label "trackarr.edge=$net" --network "$net" --memory=256m --memory-swap=256m)
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1 \
  -subj /CN=announce.trackarr.localhost -addext subjectAltName=DNS:announce.trackarr.localhost \
  -keyout "$dir/key.pem" -out "$dir/cert.pem" 2>/dev/null
cat "$dir"/{cert,key}.pem > "$dir/site.pem"
# HAProxy runs unprivileged. The parent directory is accessible only by the caller.
chmod 644 "$dir/site.pem"

# Same production tracker route, log filtering and success marker. Only the
# hostname, certificate and upstream DNS alias are local to the benchmark.
sed -n '1,/^# Main application/p; /^# Tracker announce endpoint/,/^# Monitoring:/p' \
  ../../../docker/caddy/Caddyfile | sed '/^{\$TRACKER_DOMAIN/a\
  tls /run/edge/cert.pem /run/edge/key.pem' > "$dir/Caddyfile"

"${run[@]}" -d --cpuset-cpus "$origin_cpu" --cpus=0.5 --network-alias trackarr-tracker \
  -v "$PWD/origin.conf:/etc/nginx/nginx.conf:ro" nginx:1.28-alpine >/dev/null
proxy() {
  local name=$1
  shift
  "${run[@]}" -d --cpuset-cpus "$proxy_cpus" --cpus=2 --name "$net-$name" "$@" >/dev/null
}
proxy caddy -e TRACKER_DOMAIN=announce.trackarr.localhost \
  -v "$dir:/run/edge:ro" -v "$dir/Caddyfile:/etc/caddy/Caddyfile:ro" caddy:2.11.9-alpine
proxy nginx -v "$dir:/run/edge:ro" -v "$PWD/nginx.conf:/etc/nginx/nginx.conf:ro" nginx:1.28-alpine
proxy haproxy -v "$dir/site.pem:/run/site.pem:ro" \
  -v "$PWD/haproxy.cfg:/usr/local/etc/haproxy/haproxy.cfg:ro" haproxy:3.2-alpine
sleep 2

test_proxy() {
  local name=$1 seconds=$2 pid cg addr before after result
  pid=$(docker inspect -f '{{.State.Pid}}' "$net-$name")
  if [[ $pid == 0 ]]; then docker logs "$net-$name" 2>&1 |tail -10; exit 1; fi
  cg=/sys/fs/cgroup$(cut -d: -f3 /proc/"$pid"/cgroup)
  addr=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$net-$name")
  [[ -n $addr ]]
  before=$(awk '$1=="usage_usec" {print $2}' "$cg/cpu.stat")
  result=$("${run[@]}" --rm --cpuset-cpus "$client_cpus" --cpus=1.75 \
    -v "$PWD/../k6/announce.js:/announce.js:ro" grafana/k6:1.4.2 run -q \
    -e CADDY_IP="$addr" -e USERS=10000 -e TORRENTS=20000 -e RATE="$rate" \
    -e DURATION="${seconds}s" -e PREALLOCATED_VUS=100 -e MAX_VUS=200 /announce.js)
  after=$(awk '$1=="usage_usec" {print $2}' "$cg/cpu.stat")
  printf '%s %ss %s/s cpu_us=%d peak_bytes=%s\n%s\n' "$name" "$seconds" "$rate" \
    "$((after-before))" "$(cat "$cg/memory.peak")" "$result"
  grep -q '^announce_ok ok=100.00% (0 failed of [1-9]' <<< "$result"
  if ! grep -qx 'announce_dropped 0' <<< "$result"; then
    echo "Missed starts on $name. Exclude this run from capacity claims." >&2
    missed=1
  fi
}
missed=0
names=(caddy nginx haproxy)
for name in "${names[@]}"; do test_proxy "$name" 3; done
for ((i=0;i<repeats;i++)); do
  for ((j=0;j<3;j++)); do test_proxy "${names[(i+j)%3]}" "$duration"; done
done
exit "$missed"
