#!/bin/bash
# sample.sh <out.csv> : container CPU/memory every 5 s until /tmp/sample.stop exists
out=$1; rm -f /tmp/sample.stop; echo "ts,name,cpu_pct,mem_mib" > "$out"
network="$(dirname "$0")/network.py"
traffic="${out%.csv}.network.csv"
: > "$traffic"
while [ ! -f /tmp/sample.stop ]; do
  python3 "$network" >> "$traffic"
  ts=$(date +%s)
  docker stats --no-stream --format '{{.Name}},{{.CPUPerc}},{{.MemUsage}}' | grep -E '^(trackarr-|k6-)' | while IFS=, read -r n c m; do
    mem=$(echo "$m" | awk '{v=$1; if (v ~ /GiB/) {sub(/GiB/,"",v); v=v*1024} else if (v ~ /MiB/) {sub(/MiB/,"",v)} else if (v ~ /KiB/) {sub(/KiB/,"",v); v=v/1024} print v}')
    echo "$ts,$n,${c%\%},$mem"
  done >> "$out"
  sleep 3
done
python3 "$network" >> "$traffic"
