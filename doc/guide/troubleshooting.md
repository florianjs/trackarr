# Troubleshooting

## Run a support report {#support-report}

Connect over SSH and run the diagnostic as the owner of your trusted Trackarr checkout. Change the directory if you installed elsewhere.

```bash
cd /opt/trackarr &&
bash scripts/diagnose.sh
```

The script prints a report to your terminal. It does not upload data, run an update, read `.env` contents or collect logs. It checks the local Git state, app versions, standard Docker containers, resource availability, systemd units and recent database dumps in the default backup directory.

**Review before posting.** The report includes software versions, hardware capacity, service states and backup availability. Remove anything you prefer to keep private. Copy only the text between the diagnostic markers. Keep shell prompts, domains, IPs, credentials, environment files, raw logs and Git diffs out of public issues.

### Older installation without the script

Download a separate copy without changing your checkout. Run these commands in the same SSH session from the Trackarr directory.

```bash
report=$(mktemp) &&
curl -q -fsS https://raw.githubusercontent.com/florianjs/trackarr/main/scripts/diagnose.sh -o "$report" &&
less "$report"
```

Review the script, press `q` to leave the viewer, then run it if you trust it.

```bash
bash "$report"
```

### Reading the results

- **Behind or overlapping edits** — Git compares against the last locally cached `origin/main`. Use `git status --short` and `git diff` privately. Preserve any changes you want before [updating](./getting-started#updating). A failed pull leaves the installer building the same files.
- **Unsure whether the cache is current?** Add `--check-main` to the command. This requests the public package version from GitHub over HTTPS, revealing the usual connection metadata to GitHub. It sends no report. Different commits can share a version.
- **Versions differ** — Check that the installer ran in the correct checkout and recreated the app container. Matching versions alone do not prove that the build is current.
- **Docker unavailable** — The diagnostic checks the standard local Docker socket and production container names. Use an account with access to that socket. Rootless Docker, custom names, other hosts or restricted permissions can leave checks unavailable.
- **Unhealthy or restarting** — Inspect that service privately. Check the memory limit for an out-of-memory kill. A missing health check is normal for some services.
- **No recent dump** — Check the [backup schedule and destination](./backup-restore). A custom backup directory is outside this check. A detected file still needs a restore test.

## Installation Issues

### SSL Certificate Fails to Generate

**Symptoms:** The installer fails with certificate errors during Let's Encrypt setup.

**Causes:**

- DNS not properly configured
- DNS propagation not complete
- Ports 80/443 blocked by firewall

**Solutions:**

1. Verify DNS records are correct:

   ```bash
   dig tracker.your-domain.com +short
   dig announce.your-domain.com +short
   dig monitoring.your-domain.com +short
   ```

   Each should return your VPS IP address.

2. Check if ports are open:

   ```bash
   sudo ufw status
   # Or for iptables:
   sudo iptables -L -n
   ```

3. Wait for DNS propagation (up to 24-48 hours, usually a few minutes).

4. Run the installer again after fixing the issue.

---

### Docker Build Fails

**Symptoms:** `docker compose up -d --build` fails with errors.

**Solutions:**

1. Clear Docker cache and rebuild:

   ```bash
   docker system prune -a
   docker compose -f docker-compose.prod.yml build --no-cache
   docker compose -f docker-compose.prod.yml up -d
   ```

2. Check available disk space:

   ```bash
   df -h
   ```

3. Ensure Docker is running:
   ```bash
   sudo systemctl status docker
   ```

---

## Update and Settings Issues

### The Version Does Not Change After an Update

**Symptoms:** The installer ends without an error, but the site still shows the old version.

**Cause:** Git refused to update the checkout, usually because files were edited by hand. The installer then rebuilt the old code ([#225](https://github.com/florianjs/trackarr/issues/225)).

**Solutions:**

1. Compare the version of the files with the one that runs, and list the edited files:

   ```bash
   cd /opt/trackarr
   git status --short
   grep -m1 '"version"' package.json
   sudo docker exec trackarr-app node -p "require('/app/package.json').version"
   ```

2. Put your edits aside. They stay in the stash, nothing is lost:

   ```bash
   git stash
   ```

3. Run the [update commands](./getting-started#updating) again. They stop before the installer if Git fails.

4. To get your edits back, run `git stash pop`. They will block the next update again if it changes the same files.

---

### A Change in `.env` Has No Effect

**Symptoms:** You added a setting, such as `TELEGRAM_BOT_TOKEN`, and restarted, but the option stays disabled in the admin panel ([#358](https://github.com/florianjs/trackarr/issues/358)).

**Cause:** `docker compose restart` keeps the old environment. The container must be recreated.

**Solution:**

```bash
cd /opt/trackarr
docker compose -f docker-compose.prod.yml up -d
```

The [local production](/guide/local-production) install reads `.env.local-prod`, not `.env`:

```bash
docker compose -f docker-compose.local.yml --env-file .env.local-prod up -d
```

To change a database password, follow [these steps](#changing-a-database-password) instead.

---

### "Required Variable Is Missing a Value" {#missing-env-values}

**Symptoms:** Every Docker Compose command, or `backup.sh`, stops with a message like this one:

```
required variable REDIS_PASSWORD is missing a value: REDIS_PASSWORD is required
```

**Cause:** The `.env` in this folder has empty secrets. Either the site runs from another folder or stack, or `.env` was replaced by a copy of `.env.example`.

::: danger Do not invent new values
While the site still runs, its containers hold the real secrets. Until `.env` is repaired, do not run `docker compose down`, remove a container, run `install.sh` or update. New passwords would not open your existing database.
:::

**Solutions:**

1. See which files the site was started with:

   ```bash
   sudo docker compose ls
   ```

2. **Another folder is listed:** run your commands from that folder.

3. **`docker-compose.local.yml` is listed:** you have the local production install. Use its [own commands](/guide/local-production).

4. **`docker-compose.prod.yml` of this same folder is listed:** the content of `.env` was lost. Restore it from your private copy if you have one. Otherwise, the secrets can be read back from the running containers: [this answer](https://github.com/florianjs/trackarr/issues/358#issuecomment-8155248790) gives a script that does it. It dates from December 2026, so check the result against `.env.example` for newer settings.

Then keep a copy of `.env` off the server: database backups do not replace it.

---

## Runtime Issues

### Application Won't Start

**Symptoms:** Container keeps restarting or exits immediately.

**Solutions:**

1. Check container logs:

   ```bash
   docker compose -f docker-compose.prod.yml logs -f app
   ```

2. Verify environment variables are set:

   ```bash
   docker compose -f docker-compose.prod.yml config
   ```

3. Check database connectivity:

   ```bash
   docker exec trackarr-db pg_isready
   ```

4. Check Redis connectivity:
   ```bash
   docker exec trackarr-redis redis-cli ping
   ```

5. It started with an update? Go back to the previous version: see [Rolling Back](/guide/rollback).

---

### Database Connection Errors

**Symptoms:** "Connection refused" or "ECONNREFUSED" errors.

**Solutions:**

1. Verify database container is running:

   ```bash
   docker ps | grep trackarr-db
   ```

2. Check database logs:

   ```bash
   docker compose -f docker-compose.prod.yml logs postgres
   ```

3. Restart the database:

   ```bash
   docker compose -f docker-compose.prod.yml restart postgres
   ```

4. `password authentication failed for user ...` in the logs of `pgbouncer` or `app`: `DB_PASSWORD` in `.env` is not the password of the role `DB_USER`. Set it again, see [Changing a database password](#changing-a-database-password).

5. `permission denied for table ...` after restoring a dump by hand: the tables belong to the superuser who loaded them, not to the role the app connects with. Give them back:

   ```bash
   sudo ./scripts/db-split-role.sh
   ```

---

### PgBouncer Configuration Error

**Symptoms:** PgBouncer fails to start with `syntax error in configuration`.

```
ERROR syntax error in configuration (/etc/pgbouncer/pgbouncer.ini:3), stopping loading
FATAL cannot load config file
```

The generated config shows something like:

```ini
[databases]
e21V5@postgres:5432/trackarr = host=postgres port=5432 auth_user=tracker
```

**Cause:** Your `DB_PASSWORD` contains special characters (`@`, `:`, `/`, `#`) that break the `DATABASE_URL` parsing in the PgBouncer image.

**Solution:** give the role a password made of letters and digits only, as described below.

---

### Changing a Database Password

Two roles exist in PostgreSQL (see [Configuration](/guide/configuration#database)): the one the app connects with (`DB_USER` / `DB_PASSWORD`) and the administration role (`PG_SUPERUSER` / `PG_SUPERUSER_PASSWORD`). On an install from before the role split there is only `DB_USER`, and the steps are the same.

1. **Open psql as the administration role.** Its password is read inside the container, you do not type it:

   ```bash
   cd /opt/trackarr
   docker compose -f docker-compose.prod.yml exec postgres \
     sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" psql -U "$POSTGRES_USER" -d postgres'
   ```

2. **Set the new password** at the `postgres=#` prompt. `\password` asks for it twice and sends it already hashed, so it appears neither on a command line nor in the PostgreSQL log (an `ALTER USER ... PASSWORD '...'` typed by hand would be logged in clear):

   ```
   \password trackarr_app
   \q
   ```

   Use the name that `DB_USER` has in your `.env`; `\password` alone changes the administration role itself. Letters and digits only (`openssl rand -hex 24` gives one): the password goes into connection URLs.

3. **Write the same password in `.env`**: `DB_PASSWORD` (and the `DATABASE_URL` line if there is one) for the app's role, `PG_SUPERUSER_PASSWORD` for the administration role.

   ```bash
   sudo nano .env
   ```

4. **Recreate the containers that use it.** `restart` is not enough: it keeps the old settings.

   ```bash
   docker compose -f docker-compose.prod.yml up -d
   ```

Re-running `scripts/install.sh` does not change database passwords: it keeps the ones in `.env`.

---

### Redis Connection Errors

**Symptoms:** Session errors, rate limiting not working, "ECONNREFUSED" to Redis.

**Solutions:**

1. Verify Redis container is running:

   ```bash
   docker ps | grep trackarr-redis
   ```

2. Test Redis connection:

   ```bash
   docker exec trackarr-redis redis-cli ping
   # Should return: PONG
   ```

3. Check Redis password matches `.env`:
   ```bash
   docker exec trackarr-redis redis-cli -a YOUR_PASSWORD ping
   ```

---

## Backup Issues

### The Backup Script Fails

**Solutions:**

1. `has no value for: ...` or `required variable ... is missing a value`: see [missing values in `.env`](#missing-env-values).

2. Local production install: add `--local` (v2.8.0 or later).

   ```bash
   sudo ./scripts/backup.sh --local
   ```

3. `The database container is not running` while the site works: before v2.4.0 the script gave this message for any Docker error ([#249](https://github.com/florianjs/trackarr/issues/249)). See the real one with:

   ```bash
   sudo docker compose -f docker-compose.prod.yml ps
   ```

---

### The Uploads Archive Is Almost Empty

This is normal ([#382](https://github.com/florianjs/trackarr/issues/382)). Images and `.torrent` files are stored in the database, so they are in the database backup. The uploads archive only holds older files left on disk, and most sites have none.

To check that a backup is usable, without touching the live site:

```bash
sudo ./scripts/restore.sh --verify BACKUP_FILE
```

---

## Tracker Issues

### Torrents Show 0 Seeders/Leechers

**Symptoms:** Torrent pages display "0 seeders / 0 leechers" despite active peers.

**Causes:**

- The `tracker` service is not running (with `NODE_ENV=production` it refuses to start without an `IP_HASH_SECRET` of at least 32 characters)
- The tracker just started without a snapshot (crash, failover, first start): counters are published only after the warm-up (`TRACKER_WARMUP`, ~11 minutes by default), then every 60 s. Until then the site keeps the last published counters (none on a fresh install). A graceful restart reloads its swarm snapshot and publishes right away.
- Peers not announcing correctly
- Redis cache issues

**Solutions:**

1. Verify `IP_HASH_SECRET` is set in your `.env` file.

2. Check the tracker status (`GET /api/admin/debug/tracker-status` as admin). `unreachable` means the app cannot reach the tracker's private API: check that `TRACKER_INTERNAL_TOKEN` is set in `.env`.

3. Restart the tracker:

   ```bash
   docker compose -f docker-compose.prod.yml restart tracker
   ```

4. Check tracker logs (`TRACKER_DEBUG=true` for more detail):
   ```bash
   docker compose -f docker-compose.prod.yml logs -f tracker
   ```

   Caddy omits accepted announces from `tracker.log` to limit disk writes.
   Refused announces still appear, including those returning HTTP 200 with
   a BitTorrent failure reason. Use the tracker status counters to measure
   activity. Counting lines in the access log will understate traffic.

---

### Announce URL Not Working

**Symptoms:** Torrent clients show "tracker offline" or connection errors.

**Solutions:**

1. Verify announce domain DNS:

   ```bash
   dig announce.your-domain.com +short
   ```

2. Test announce endpoint:

   ```bash
   curl -I https://announce.your-domain.com/announce
   ```

3. Check Caddy logs for SSL issues:
   ```bash
   docker compose -f docker-compose.prod.yml logs caddy
   ```

4. Check that the tracker runs:

   ```bash
   docker compose -f docker-compose.prod.yml ps tracker
   ```

   `Restarting (0)` with empty logs is the v1.6.1 image bug ([#162](https://github.com/florianjs/trackarr/issues/162)): update to v1.6.2 or later. After any other update, you can [roll back](/guide/rollback).

---

### "Torrent Not Found or Inactive"

**Symptoms:** The torrent client shows this message as the tracker error.

**Causes:**

- You seed your original `.torrent`. Trackarr adds the private flag to files that do not have it, which changes the info hash, so the tracker does not know the original ([#49](https://github.com/florianjs/trackarr/issues/49)).
- The torrent waits for moderation: until then only its uploader and the staff can announce it.
- The torrent was removed or disabled.

**Solution:** remove the torrent from your client, download the `.torrent` from its page on the site, and add that file with the same data folder. The client checks the data and starts seeding.

---

### Torrents Point to `localhost`

**Symptoms:** The announce URL in the site or in downloaded `.torrent` files is `http://localhost:8080/announce`.

**Cause:** `TRACKER_HTTP_URL` is missing from `.env`, so the default is used. Versions before v0.6.0 also ignored it ([#49](https://github.com/florianjs/trackarr/issues/49)).

**Solution:**

1. Set your announce domain in `.env`:

   ```bash
   TRACKER_HTTP_URL=https://announce.your-domain.com/announce
   ```

2. Recreate the app. No rebuild is needed:

   ```bash
   docker compose -f docker-compose.prod.yml up -d app
   ```

3. Download the `.torrent` files again: those already in a client keep the old address.

---

### Prowlarr Cannot Connect

Use the **Generic Torznab** indexer with the URL `https://your-domain.com/api/torznab`, the API path `/api`, and the API key from the **Integrations** page. That page also has a **Test connection** button. See [Torznab](/integrations/torznab#troubleshooting) for the other errors.

---

## Authentication Issues

### "Invalid or Expired Challenge"

**Symptoms:** Login fails with "Invalid or expired challenge" error.

**Causes:**

- Session expired during login
- Clock skew between client and server
- Redis session storage issues

**Solutions:**

1. Refresh the page and try again.

2. Clear browser cache and cookies.

3. Check Redis is running and accessible.

4. Verify server time is correct:
   ```bash
   date
   timedatectl
   ```

---

### Can't Register First Admin

**Symptoms:** Registration form doesn't appear or fails.

**Solutions:**

1. Ensure no users exist in the database (first user becomes admin).

2. Check for JavaScript errors in browser console.

3. Verify the PoW challenge is completing:
   ```bash
   docker compose -f docker-compose.prod.yml logs -f app | grep challenge
   ```

---

## Monitoring Issues

### Beszel Shows No System / Agent Not Running

**Symptoms:** Beszel loads but lists no system, or the system stays down.

**Causes:**

- The agent was never paired: it exits without a key
- `COMPOSE_PROFILES=monitoring` is missing from `.env`, so the agent is not started

**Solutions:**

1. Pair the agent as described in [Monitoring](/guide/monitoring#pairing-the-agent): add the system in Beszel (host `/beszel_socket/beszel.sock`), then run `sudo ./scripts/pair-monitoring.sh` in the Trackarr directory. It writes these lines to `.env`:

   ```
   BESZEL_AGENT_KEY=...
   BESZEL_AGENT_TOKEN=...
   COMPOSE_PROFILES=monitoring
   ```

2. Start it and check its logs:
   ```bash
   docker compose -f docker-compose.prod.yml up -d
   docker logs trackarr-beszel-agent
   ```

---

### Monitoring Keeps Asking for a Login

**Cause:** an install from before this fix still has Caddy basic auth in front of Beszel. The Beszel UI sends its own token in the `Authorization` header, basic auth rejects it, and the browser asks again.

**Solution:** update (`git pull`, or re-run `install.sh`), then restart Caddy:

```bash
docker compose -f docker-compose.prod.yml up -d caddy
```

Then log in with your Beszel account only. `MONITORING_USER` and `MONITORING_PASSWORD_HASH` can be removed from `.env`.

---

### Monitoring Login Refused or Password Forgotten {#forgot-the-monitoring-password}

Monitoring has its own Beszel account: your Trackarr admin account does not work there. The first login is `BESZEL_ADMIN_EMAIL` and `BESZEL_ADMIN_PASSWORD` in `.env`. After a reinstall over existing data, Beszel keeps the old account ([#169](https://github.com/florianjs/trackarr/issues/169)).

**Solutions:**

`BESZEL_ADMIN_PASSWORD` is only read on Beszel's first start: changing it does nothing afterwards. Create a Beszel superuser instead:

```bash
docker exec trackarr-beszel /beszel superuser upsert you@example.com 'a-long-password'
```

Open `https://monitoring.your-domain.com/_/`, log in with it, open the **users** collection and set a new password on your account.

---

## Performance Issues

### Slow Page Loads

**Solutions:**

1. Check system resources:

   ```bash
   htop
   docker stats
   ```

2. Increase Redis memory if needed (in `docker-compose.prod.yml`).

3. Check for long-running database queries:
   ```bash
   echo "SELECT pid, usename, now() - query_start AS running, left(query, 80) FROM pg_stat_activity WHERE state = 'active';" \
     | docker compose -f docker-compose.prod.yml exec -T postgres \
       sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" psql -U "$POSTGRES_USER" -d postgres'
   ```

---

### High Memory Usage

**Solutions:**

1. Set memory limits in Docker Compose:

   ```yaml
   services:
     app:
       deploy:
         resources:
           limits:
             memory: 512M
   ```

2. Restart containers to free memory:
   ```bash
   docker compose -f docker-compose.prod.yml restart
   ```

---

## Fixed by an Update

If you see one of these, [update](./getting-started#updating) to the version shown or later.

| Problem | Fixed in |
| --- | --- |
| Tracker container restarts in a loop with empty logs ([#162](https://github.com/florianjs/trackarr/issues/162)) | v1.6.2 |
| A second category with a name in Arabic, or without Latin letters, is refused ([#177](https://github.com/florianjs/trackarr/issues/177)) | v1.9.0 |
| Arabic and other non-Latin letters disappear from the name of downloaded `.torrent` files ([#213](https://github.com/florianjs/trackarr/issues/213)) | v2.0.0 |

## Common Commands

### Full Restart

```bash
cd /opt/trackarr
docker compose -f docker-compose.prod.yml down
docker compose -f docker-compose.prod.yml up -d
```

### Restart with Rebuild

```bash
cd /opt/trackarr
docker compose -f docker-compose.prod.yml down
docker compose -f docker-compose.prod.yml up -d --build --force-recreate
```

### View All Logs

```bash
docker compose -f docker-compose.prod.yml logs -f
```

### View Specific Service Logs

```bash
docker compose -f docker-compose.prod.yml logs -f app    # Application
docker compose -f docker-compose.prod.yml logs -f tracker # Tracker
docker compose -f docker-compose.prod.yml logs -f postgres # PostgreSQL
docker compose -f docker-compose.prod.yml logs -f redis  # Redis
docker compose -f docker-compose.prod.yml logs -f caddy  # Reverse proxy
```

### Check Container Health

```bash
docker ps
docker compose -f docker-compose.prod.yml ps
```

### Database Backup and Restore

```bash
cd /opt/trackarr
sudo ./scripts/backup.sh                          # writes to /var/backups/trackarr
sudo ./scripts/restore.sh --verify BACKUP_FILE    # proves it restores, touches nothing
sudo ./scripts/restore.sh BACKUP_FILE             # replaces the database
```

See [Backup & Restore](/guide/backup-restore) for encryption, the nightly timer and a restore on a new server.

## Still Need Help?

If you're still experiencing issues:

1. Check the [GitHub Issues](https://github.com/florianjs/trackarr/issues) for similar problems
2. Open a new issue with:
   - Description of the problem
   - A reviewed [support report](#support-report) for server issues
   - Your environment (OS, Docker version)
   - Steps to reproduce
3. [Get professional support](/support/professional) if you need hands-on help
