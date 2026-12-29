# Backup & Restore

Everything Trackarr knows lives in one PostgreSQL database: accounts, torrents, ratios, forum, settings. This guide covers backing it up, proving that the backup restores, and bringing it back on the same server or a new one.

It applies to the single-server install (`docker-compose.prod.yml`). In a [replicated deployment](./high-availability.md), replication protects against a dead machine, not against a bad update or a deleted table: back up the primary there too.

::: warning Test your recovery plan
Back up every night, keep a copy off the server and test a restore on an isolated machine.
:::

## What to Back Up

| What | Where it lives | How |
| --- | --- | --- |
| Database | `postgres_data` volume | `scripts/backup.sh` |
| `.env` | `/opt/trackarr/.env` | Encrypted copy made by `scripts/backup.sh`, or your password manager |
| Logos, avatars and other uploaded images | PostgreSQL after the disk import | Included in the database dump |
| Legacy files still on disk | `uploads_data` volume | `scripts/backup.sh --uploads` |

For experimental storage with two consenting operators, see the [private archive pilot](./archive-storage.md). A catalogue partnership does not authorize depositing a backup.

Two values of `.env` cannot be regenerated without consequences:

| Variable | If you lose it |
| --- | --- |
| `IP_HASH_SECRET` | Stored IP hashes no longer match anyone: IP bans and abuse history are void |
| `NUXT_SESSION_SECRET` | Users lose their sessions. In the single-server Compose configuration this secret also protects paired federation credentials. |

The others (`DB_PASSWORD`, `PG_SUPERUSER_PASSWORD`, `REDIS_PASSWORD`, `TRACKER_INTERNAL_TOKEN`) belong to one install and are generated again on a new server. Passkeys and login verifiers are in the database: they come back with it.

## Making a Backup

```bash
cd /opt/trackarr
sudo ./scripts/backup.sh
```

The script dumps the database through the `postgres` service of `docker-compose.prod.yml`, as the PostgreSQL administration role (the app's own role is not involved), compresses it and writes it to `/var/backups/trackarr`, a directory only root can read, outside the repository. Files older than 14 days are removed after each successful run. The site stays up during the dump.

The database backup includes REST API settings and account blocks. OAuth connections and REST activity are temporary and their rows are omitted.

```
/var/backups/trackarr/trackarr-db-20261201-033000.sql.gz.age    the database
/var/backups/trackarr/trackarr-env-20261201-033000.age          .env (encrypted backups only)
```

Settings go in `.env` (or in the environment):

| Variable | Default | Purpose |
| --- | --- | --- |
| `BACKUP_AGE_RECIPIENT` | unset | age public key the backups are encrypted for. Unset: **not encrypted** |
| `BACKUP_DIR` | `/var/backups/trackarr` | Where backups go. Must be outside `/opt/trackarr` |
| `BACKUP_RETENTION_DAYS` | `14` | Days a backup is kept. `0` keeps everything |
| `BACKUP_UPLOADS` | `false` | `true` also archives the uploads volume (same as `--uploads`) |

For a [local production](/guide/local-production) install, add `--local`: the scripts then use `docker-compose.local.yml` and `.env.local-prod`.

::: tip "required variable ... is missing a value"
The `.env` in this folder was never filled, so your site most likely runs from another folder or from the local production stack. `docker compose ls` shows which one. Do not generate new secrets to make the error go away: use the ones the site already has.
:::

## Encrypting Backups

A dump holds every account, passkey and login verifier. Unencrypted, whoever gets a copy of the file gets all of it, which is why the script warns on every run until a key is set, and why it only copies `.env` when it can encrypt it.

Backups are encrypted with [age](https://age-encryption.org). Create the key pair **on your own computer**, not on the server:

```bash
age-keygen -o trackarr-backup.key
# prints: Public key: age1... (62 characters, yours)
```

Keep `trackarr-backup.key` somewhere safe (password manager, offline copy): without it the backups cannot be read by anyone, you included. Then, on the server, install age and put **your** public key in `/opt/trackarr/.env`:

```bash
sudo apt install age
```

```dotenv
BACKUP_AGE_RECIPIENT=age1...the-public-key-printed-above
```

The server only holds the public key: it can write backups, not read them. An intruder who takes the server does not get your older backups with it.

## Every Night

The installer offers it ("Back up the database every night?"). Run it again at any time to switch it on, it keeps your data and secrets:

```bash
cd /opt/trackarr
sudo ./scripts/install.sh
```

It creates a systemd timer that runs `scripts/backup.sh` around 03:30:

```bash
systemctl list-timers trackarr-backup.timer    # next run
journalctl -u trackarr-backup.service          # what the last runs said
sudo systemctl start trackarr-backup.service   # run one now
```

## Copy Them Off the Server

A backup on the server dies with the server, and can be deleted by whoever breaks into it. Keep copies in at least one other place.

Pull them from another machine (the server needs no credentials for it):

```bash
rsync -a root@your-server:/var/backups/trackarr/ ~/trackarr-backups/
```

Or push them to object storage after each backup, with [rclone](https://rclone.org) for example:

```bash
sudo systemctl edit trackarr-backup.service
```

```ini
[Service]
ExecStartPost=/usr/bin/rclone copy /var/backups/trackarr remote:trackarr-backups
```

When the server pushes, give it credentials that can add files but not delete them, if your storage offers that. Only send encrypted backups off the server.

## Test That a Backup Restores

```bash
cd /opt/trackarr
sudo ./scripts/restore.sh --verify /var/backups/trackarr/trackarr-db-20261201-033000.sql.gz
```

This is a real restore: the backup is loaded into a scratch database next to the live one, its tables, users and torrents are counted, and the scratch database is dropped. The live database is not touched, so run it as often as you like, once a month at least and after every upgrade.

The script prints the scratch database name. If a forced interruption or a cleanup failure leaves that database behind, remove it once you have confirmed the corresponding verification has stopped. Each retry uses a separate database.

An encrypted backup needs the private key for this, which is the point of testing: do it on your own computer, or copy the key to the server for the test and remove it afterwards.

```bash
sudo ./scripts/restore.sh --verify /var/backups/trackarr/trackarr-db-20261201-033000.sql.gz.age \
  --identity /root/trackarr-backup.key
sudo shred -u /root/trackarr-backup.key
```

## Restoring

::: warning Federated or previously federated installations
Follow the [isolated recovery procedure](./archive-storage.md#restore-one-origin) before starting services. A normal restore also leaves the app and tracker stopped when the database contains federation records. Manual imports and older releases do not automatically apply this safeguard.
:::

### On the Same Server

```bash
cd /opt/trackarr
sudo ./scripts/restore.sh /var/backups/trackarr/trackarr-db-20261201-033000.sql.gz
```

The script checks the file, asks you to type `restore`, makes a safety backup, stops the app and tracker, replaces the database and transfers ownership to `DB_USER`. A standalone restore starts the services again. Add `--identity FILE` for an encrypted backup and `--uploads ARCHIVE` for legacy files. Under a recovery hold, the archive is checked only and must be restored separately offline. A script can tell this case apart: `restore.sh` then exits with status 3 (0 is a complete restore, 1 a failure), and so does `rollback.sh --backup`.

Everything written since the backup was made is lost. If the load fails, the app is left stopped on purpose: on an empty database, the first visitor to register becomes the administrator.

REST clients must connect again after any database restore. The restore script clears OAuth state and REST activity before startup, including for older dumps that still contain those rows.

### On a New Server

**1. Install Trackarr**

```bash
curl -fsSL https://raw.githubusercontent.com/florianjs/trackarr/main/scripts/install.sh -o install.sh
chmod +x install.sh
sudo ./install.sh
```

Do not register an account: the restore brings yours back. Go on to the next steps right away, since until the restore is done the first visitor to register becomes the administrator.

**2. Put the two secrets back**

Read them in the `.env` of the old server, or in its encrypted copy:

```bash
age -d -i trackarr-backup.key trackarr-env-20261201-033000.age | grep -E '^(IP_HASH_SECRET|NUXT_SESSION_SECRET)='
```

Replace those two lines in `/opt/trackarr/.env` on the new server. Leave the rest of the new `.env` alone: `DB_USER`, `DB_PASSWORD`, `PG_SUPERUSER_PASSWORD` and `REDIS_PASSWORD` belong to the new install, and the old ones would lock the app out of its new database. The backup does not care which role owned the tables on the old server: the restore gives them to the `DB_USER` of the new one.

**3. Copy the backup and the key over, then restore**

```bash
scp trackarr-db-20261201-033000.sql.gz.age trackarr-backup.key root@new-server:/root/
```

```bash
cd /opt/trackarr
sudo ./scripts/restore.sh /root/trackarr-db-20261201-033000.sql.gz.age --identity /root/trackarr-backup.key
sudo shred -u /root/trackarr-backup.key
```

A standalone restore starts every service again and applies the new secrets. If the script reports a recovery hold, keep the replacement offline and [review changes since the backup](./archive-storage.md#restore-one-origin).

### By Hand

The scripts only wrap these commands. The service is called `postgres`, every command needs the production compose file, and `-T` is required as soon as the output is piped:

```bash
(
  set -euo pipefail
  umask 077
  cd /opt/trackarr
  backup=/var/backups/trackarr/manual.sql.gz
  partial=$(mktemp "$backup.XXXXXX")
  trap 'rm -f -- "$partial"' EXIT

  docker compose -f docker-compose.prod.yml exec -T postgres \
    sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" pg_dump --no-owner --no-privileges \
       --exclude-table-data=public.mcp_oauth_records --exclude-table-data=public.mcp_connections \
       --exclude-table-data=public.mcp_activity_logs --exclude-table-data=public.mcp_activity_stats \
       -U "$POSTGRES_USER" "$POSTGRES_DB"' \
    | gzip > "$partial"
  mv -- "$partial" "$backup"
)
```

For a standalone installation, run the entire restore block in Bash. It checks the archive, tests the import in a scratch database, and uses the backup script to save the current database in a separate timestamped archive before stopping Trackarr. If the import, REST reset or ownership transfer fails, keep the app and tracker stopped until the restore succeeds.

```bash
(
  set -euo pipefail
  cd /opt/trackarr
  backup=/var/backups/trackarr/manual.sql.gz
  gzip -t "$backup"
  sql_bytes=$(gzip -cd "$backup" | wc -c)
  if (( sql_bytes == 0 )); then
    printf '%s\n' "The backup contains no SQL. The database was not changed." >&2
    exit 1
  fi
  sudo ./scripts/restore.sh --verify "$backup"
  sudo env BACKUP_RETENTION_DAYS=0 ./scripts/backup.sh

  docker compose -f docker-compose.prod.yml stop app tracker
  docker compose -f docker-compose.prod.yml exec -T postgres sh -c \
    'PGPASSWORD="$POSTGRES_PASSWORD" psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres \
       -c "DROP DATABASE \"$POSTGRES_DB\" WITH (FORCE)" -c "CREATE DATABASE \"$POSTGRES_DB\""'
  gunzip -c "$backup" \
    | docker compose -f docker-compose.prod.yml exec -T postgres sh -c \
    'PGPASSWORD="$POSTGRES_PASSWORD" psql -q -1 -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
  # Clear REST connections and activity before bringing the app back.
  docker compose -f docker-compose.prod.yml exec -T postgres sh -c \
    'PGPASSWORD="$POSTGRES_PASSWORD" psql -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
    < scripts/db-reset-rest-api.sql
  # Give the restored tables to the application role.
  sudo ./scripts/db-split-role.sh
  docker compose -f docker-compose.prod.yml up -d
)
```

The single quotes matter: `$POSTGRES_PASSWORD` is read inside the database container, from its own environment. Never put the password itself on a command line (`PGPASSWORD=secret docker ...`, `-e PGPASSWORD=secret`): every user of the server can read the command lines of running programs.

## Changing Domains

If you're migrating to a new domain (e.g., `old-tracker.com` → `new-tracker.com`):

**1. Update DNS records**

Create A records for your new domain pointing to your server's IP:

| Name | Record Type | Value |
| --- | --- | --- |
| `new-tracker.com` | A | Your VPS IP |
| `announce.new-tracker.com` | A | Your VPS IP |
| `monitoring.new-tracker.com` | A | Your VPS IP |

**2. Update `.env`**

```bash
cd /opt/trackarr
sudo nano .env
```

```dotenv
DOMAIN=new-tracker.com
TRACKER_DOMAIN=announce.new-tracker.com
MONITORING_DOMAIN=monitoring.new-tracker.com
TRACKER_HTTP_URL=https://announce.new-tracker.com/announce
```

**3. Apply**

```bash
sudo docker compose -f docker-compose.prod.yml up -d
```

Caddy obtains the Let's Encrypt certificates for the new names by itself. There is no need to delete its data volume: that only throws away the certificates you may still want and counts against Let's Encrypt's rate limits.

::: warning
Changing the announce URL invalidates the `.torrent` files users already downloaded: they need to download them again, or edit the tracker URL in their client. Keep the old announce name pointing to the server for a while if you can.
:::
