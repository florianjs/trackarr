#!/bin/sh
# A fresh process per leg. The same script can run in a networkless Linux
# container with only the test executable and BusyBox. Keep stdout intact.
set -eu
exe=$1
test -x "$exe"
export LC_ALL=C
export DATABASE_URL=postgres://unused:unused@127.0.0.1:1/unused REDIS_URL=redis://127.0.0.1:1
export LAB_SHAPE LAB_PEERS LAB_MODE
if [ "$(uname)" = Darwin ]; then
  set -- /usr/bin/time -l
elif [ -x /usr/bin/time ]; then
  set -- /usr/bin/time -v
else
  set -- busybox time -v
fi

snapshot() {
  if [ -r /proc/stat ]; then
    grep '^cpu[0-9]' /proc/stat
    grep '^cpu MHz' /proc/cpuinfo || true
    cat /proc/loadavg
  fi
}

for profile in spread-300000 spread-60000 spread-120000 hot-300000; do
  LAB_SHAPE=${profile%-*}
  LAB_PEERS=${profile#*-}
  case "$profile" in
    spread-300000|spread-120000) order="off on on off" ;;
    *) order="on off off on" ;;
  esac
  leg=0
  for LAB_MODE in $order; do
    leg=$((leg+1))
    echo "BEGIN $profile $leg $LAB_MODE"
    snapshot
    "$@" "$exe" --ignored --exact tracker::tests::load::population --nocapture 2>&1
    snapshot
    echo "END $profile $leg $LAB_MODE"
  done
done
