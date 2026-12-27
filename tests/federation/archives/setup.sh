#!/usr/bin/env bash
set -euo pipefail
[[ -f /.dockerenv && $PWD == /lab && ! -e .env ]]
umask 077
export PATH="/lab/bin:$PATH"
mkdir bin uploads
touch docker-compose.prod.yml
printf 'IP_HASH_SECRET=synthetic-secret-only\n' >.env
head -c 5000000 /dev/urandom >uploads/legacy.bin
# The fixture runs the original backup pipeline, replacing only Compose.
pg_ctlcluster 17 main start
if [[ ${FULL_RESTORE:-} == 1 ]]; then
  runuser -u postgres -- createdb rehearsal
  runuser -u postgres -- psql -v ON_ERROR_STOP=1 -q -d rehearsal < schema.sql
  runuser -u postgres -- psql -v ON_ERROR_STOP=1 -q -d rehearsal < server/db/migrations/federation-hooks.sql
else
runuser -u postgres -- psql -v ON_ERROR_STOP=1 -c \
  "create table users as select n,md5(n::text) as label,987654321 as uploaded from generate_series(1,1000) n;
   create table torrents as select 1 as id;"
fi
cat >bin/docker <<'SH'
#!/bin/bash
set -eu
[[ "$1 $2 $3 $4 $5" == 'compose -f docker-compose.prod.yml exec -T' ]] || {
  [[ $4 == ps ]] && echo postgres && exit 0
  exit 1
}
case "$6 $7" in
  'postgres pg_dump') pg_dump --version ;;
  'postgres sh')
    if [[ $9 == printf* ]]; then echo postgres
    elif [[ $9 == *'exec psql'* ]]; then runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -At
    else runuser -u postgres -- pg_dump --no-owner --no-privileges postgres
    fi ;;
  '-e TARGET_DB='*)
    database=${7#TARGET_DB=}
    [[ $database == postgres || $database =~ ^trackarr_restore_[0-9]+_[0-9]+_[0-9]+$ ]]
    shift 12
    runuser -u postgres -- psql -v ON_ERROR_STOP=1 -d "$database" "$@" ;;
  'app tar') tar -cf - uploads ;;
  *) exit 1 ;;
esac
SH
if [[ ${FULL_RESTORE:-} == 1 ]]; then
  cp tests/federation/restore/compose.sh bin/docker
  full=scripts/backup.sh
fi
chmod 700 bin/docker
for dir in /sender /offline /b /c; do mkdir "$dir"; done
useradd --create-home vaultc
passwd -d vaultc >/dev/null
chown vault /b
chown vaultc /c
mkdir -m 755 /etc/trackarr-lab
cp scripts/archive.py /etc/trackarr-lab/
chmod 644 /etc/trackarr-lab/archive.py
mkdir -p /offline/clean/{scripts,bin}
cp scripts/restore.sh ${full:-} /offline/clean/scripts/
cp bin/docker /offline/clean/bin/
touch /offline/clean/docker-compose.prod.yml
printf 'DB_USER=postgres\n' > /offline/clean/.env
age-keygen -o /offline/age.key 2>/dev/null
age-keygen -o /offline/wrong.key 2>/dev/null
ssh-keygen -q -t ed25519 -N '' -f /sender/sign
echo "trackarr $(cat /sender/sign.pub)" >/etc/trackarr-lab/signers
chmod 644 /etc/trackarr-lab/signers
cp /etc/trackarr-lab/signers /offline/
ssh-keygen -q -t ed25519 -N '' -f /etc/trackarr-lab/host
echo "127.0.0.1 $(cat /etc/trackarr-lab/host.pub)" >/offline/known_hosts
cp /offline/known_hosts /sender/
for site in b c; do
  user=vault
  if [[ $site == c ]]; then user=vaultc; fi
  for role in write read; do
    dir=/sender
    if [[ $role == read ]]; then dir=/offline; fi
    ssh-keygen -q -t ed25519 -N '' -f "$dir/$site"
    echo "restrict,command=\"/usr/bin/python3 -I /etc/trackarr-lab/archive.py serve /etc/trackarr-lab/$site.json $role\" $(cat "$dir/$site.pub")" >>/etc/trackarr-lab/"$user".keys
    printf 'Host %s\n  HostName 127.0.0.1\n  User %s\n  IdentityFile %s/%s\n  UserKnownHostsFile %s/known_hosts\n' \
      "$site" "$user" "$dir" "$site" "$dir" >>"$dir"/ssh
  done
  chmod 644 /etc/trackarr-lab/"$user".keys
done
/usr/sbin/sshd -f /dev/null -h /etc/trackarr-lab/host -o ListenAddress=127.0.0.1 \
  -o PasswordAuthentication=no -o KbdInteractiveAuthentication=no \
  -o AuthorizedKeysFile=/etc/trackarr-lab/%u.keys -o PermitRootLogin=no -o AllowUsers='vault vaultc'
if [[ ${FULL_RESTORE:-} == 1 ]]; then
  cp scripts/db-{transfer-ownership,isolate-federation,reset-rest-api,review-recovery}.sql /offline/clean/scripts/
  printf 'DB_USER=restored\n' > /offline/clean/.env
  mkdir /runtime
  mv .output /runtime/
  cp -r /native/. /runtime/.output/server/node_modules/@img/
  cp tests/federation/restore/check.mjs /runtime/
  exec python3 -u tests/federation/restore/exercise.py
fi
python3 -u tests/federation/archives/exercise.py
