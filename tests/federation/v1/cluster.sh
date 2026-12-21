#!/usr/bin/env bash
# Executed over one SSH session. No persistent database, public port or
# project environment. EOF or the 20-minute deadline releases this cluster.
set -euo pipefail
umask 077
read -r password
[[ $password =~ ^[0-9a-f]{48}$ ]]
dir=$(mktemp -d /tmp/trackarr-v1.XXXXXXXX)
container=
native=
cleanup() {
  if [[ -n $container ]]; then docker stop -t 5 "$container" >/dev/null; fi
  if [[ -n $native && -f $dir/data/postmaster.pid ]]; then
    "$native/pg_ctl" -D "$dir/data" -w -m fast stop >/dev/null
  fi
  [[ $dir == /tmp/trackarr-v1.???????? ]] && rm -rf -- "$dir"
  echo RELEASED
}
trap cleanup EXIT
trap 'exit 1' HUP TERM INT
if [[ $1 == native ]]; then
  native=/usr/lib/postgresql/17/bin
  printf '%s\n' "$password" > "$dir/password"
  "$native/initdb" -D "$dir/data" --no-locale -E UTF8 -U postgres --auth-host=scram-sha-256 \
    --auth-local=trust --pwfile="$dir/password" > /dev/null
  port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
  "$native/pg_ctl" -D "$dir/data" -l "$dir/log" -w start \
    -o "-h 127.0.0.1 -k $dir -p $port -c shared_buffers=24MB -c max_connections=25 -c work_mem=1MB" >/dev/null
  "$native/createdb" -h "$dir" -p "$port" -U postgres rehearsal
else
  image=postgres@sha256:721873c34ceb9f8d8fc265984940dc982404c105f19ad51be9fdc5970a6080ea
  if [[ $1 == local ]]; then image=postgres:17-alpine; fi
  export POSTGRES_PASSWORD="$password"
  container=$(docker run --rm -d --memory=320m --cpus=0.65 --pids-limit=100 \
    --tmpfs /var/lib/postgresql/data:rw,size=160m --label trackarr.lab=v1 \
    -e POSTGRES_PASSWORD -e POSTGRES_DB=rehearsal -p 127.0.0.1::5432 "$image" \
    -c shared_buffers=24MB -c max_connections=25 -c work_mem=1MB)
  port=$(docker port "$container" 5432/tcp | cut -d: -f2)
  for attempt in {1..60}; do
    if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres -d rehearsal >/dev/null; then break; fi
    sleep 1
  done
fi
echo "READY $port"
read -rt 1200 _ || true
