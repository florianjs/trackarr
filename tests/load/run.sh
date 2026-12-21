#!/bin/bash
# run.sh <run name> <stack cores> [KEY=VALUE ...] : one measured run of load.js
# The stack is pinned to cores 0..n-1 (a server with n vCPUs), k6 to the others.
D=$(cd "$(dirname "$0")" && pwd); name=$1; cores=$2; shift 2
mkdir -p "$D/out"
STACK="$(docker ps --format '{{.Names}}' | grep -E '^trackarr-app[0-9]+$' | tr '\n' ' ') trackarr-app trackarr-tracker trackarr-db trackarr-pgbouncer trackarr-redis trackarr-caddy trackarr-beszel"
total=$(nproc)
docker update --cpuset-cpus "0-$((cores - 1))" $STACK >/dev/null
export K6_CPUS="$cores-$((total - 1))"
docker exec trackarr-redis sh -c 'redis-cli --scan --pattern "*ddos:*" | xargs -r redis-cli del >/dev/null; redis-cli --scan --pattern "*ratelimit:*" | xargs -r redis-cli del >/dev/null'
warmup=0; for kv in "$@"; do case $kv in WARMUP=*) warmup=${kv#WARMUP=};; esac; done
"$D/sample.sh" "$D/out/$name.csv" & sampler=$!
# ANN=<rate>: announces from a second generator (new connection per announce)
ann=0; users=0; dur=60s; only_ann=1
for kv in "$@"; do case $kv in ANN=*) ann=${kv#ANN=};; USERS=*) users=${kv#USERS=};; DURATION=*) dur=${kv#DURATION=};; WEB_VUS=*|WEB_STAGES=*|LOGIN_*|TORZNAB_*) only_ann=0;; esac; done
if [ "$ann" != 0 ]; then
  announce_options=()
  for kv in "$@"; do case $kv in PREALLOCATED_VUS=*|MAX_VUS=*|SPREAD=*|PPU=*|NUMWANT=*|REUSE=*) announce_options+=("$kv");; esac; done
  K6_NAME=k6-ann TAIL=10 "$D/k6.sh" announce.js "$name-ann" MODE=steady RATE="$ann" USERS="$users" TORRENTS=$((users * 2)) DURATION="$dur" WARMUP="$warmup" "${announce_options[@]}" > "$D/out/$name-ann.txt" & annpid=$!
fi
if [ "$only_ann" = 0 ]; then TAIL=60 "$D/k6.sh" load.js "$name" "$@" > "$D/out/$name.txt"; else : > "$D/out/$name.txt"; fi
[ "$ann" != 0 ] && wait $annpid && cat "$D/out/$name-ann.txt" >> "$D/out/$name.txt"
touch /tmp/sample.stop; wait $sampler 2>/dev/null
"$D/snapshot.sh" > "$D/out/$name.snap" 2>&1
echo "== $name ($cores cores for the stack, k6 on $K6_CPUS)"
grep -E "^(web_page_ms |web_req_ms |page_|poll_|ssr_|announce_total|login_total|announce_ms|torznab_ms|http_req_duration)" "$D/out/$name.txt" | sed -E "s/ +/ /g; s/ n= /n=/; s/med= /med=/; s/p95= /p95=/; s/p99= /p99=/; s/max= /max=/" | sort
grep -E "^network |^web_tabs_opened|^announce_all_p95_ms|_ok |http_reqs|dropped|errors|^step" "$D/out/$name.txt"
python3 "$D/network.py" "$D/out/$name.network.csv"
python3 - "$D/out/$name.csv" "$warmup" <<'PY'
import csv, sys, collections
rows = list(csv.DictReader(open(sys.argv[1])))
ts = sorted({int(r['ts']) for r in rows})
if ts:
    # Same window as the latency figures: after the warm-up
    cut = ts[0] + int(sys.argv[2]) + 5
    cpu = collections.defaultdict(list); mem = collections.defaultdict(list)
    for r in rows:
        try:
            if int(r['ts']) >= cut: cpu[r['name']].append(float(r['cpu_pct']))
            mem[r['name']].append(float(r['mem_mib']))
        except ValueError:
            pass
    # Maxima for individual services need not happen at the same time.
    sampled_memory = collections.defaultdict(float)
    for r in rows:
        if not r['name'].startswith('k6-'):
            try:
                sampled_memory[r['ts']] += float(r['mem_mib'])
            except ValueError:
                pass
    tot_max_mem = max(sampled_memory.values(), default=0)
    tot_avg = 0
    for n in sorted(cpu):
        a = sum(cpu[n]) / len(cpu[n])
        if n.startswith('k6-'):
            print(f"  ({n:<9} cpu avg {a:6.1f}%  max {max(cpu[n]):6.1f}%  generator, not counted)")
            continue
        tot_avg += a
        print(f"  {n[9:]:<10} cpu avg {a:6.1f}%  max {max(cpu[n]):6.1f}%   mem max {max(mem[n]):7.0f} MiB")
    print(f"  TOTAL      cpu avg {tot_avg:6.1f}% (100% = 1 core)        mem max {tot_max_mem:7.0f} MiB")
PY
grep -A3 "== redis" "$D/out/$name.snap" | tr '\n' ' '; echo
docker exec trackarr-redis redis-cli hlen ot:ddos:blacklist | sed 's/^/blacklisted IPs: /'
