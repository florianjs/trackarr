# High Availability

Run Trackarr on several servers in different datacenters: if one goes down, another takes over with the same data.

> [!NOTE]
> This is an advanced setup. A single server with good [backups](./backup-restore.md) is enough for most trackers.

## How it works

Three sites, connected by a private network (WireGuard recommended):

| Site | Runs | Role |
| --- | --- | --- |
| **dc1** | app, tracker, PostgreSQL, Redis, etcd, Sentinel | Active site (initial primary) |
| **dc2** | app, tracker, PostgreSQL, Redis, etcd, Sentinel | Standby, replicates dc1 continuously |
| **dc3** | etcd, Sentinel | Witness: a small VPS that only votes |

- **PostgreSQL** runs under [Patroni](https://patroni.readthedocs.io) ([Spilo](https://github.com/zalando/spilo) image) with streaming replication. etcd (one member per site) decides which node is primary.
- **Redis** is a master/replica pair watched by three **Sentinels** (quorum 2).
- **Uploads** (avatars, logo, favicon) are stored in PostgreSQL, so replication carries them.
- **The app** connects to every PostgreSQL node (`target_session_attrs=primary`) and to the Sentinels: after a failover it finds the new primaries on its own.
- **The tracker** (`trackarr-tracker` service, `node` profile) connects to PostgreSQL and the Sentinels the same way. It keeps swarms in memory and writes credit to PostgreSQL every few seconds.
- **Torrent clients** can try the installation's other tracker endpoints when the current one fails. Their retry schedule determines how long this takes.

::: tip Why a third site?
With only two sites, a network cut between them looks like a crash to both: each would promote itself and the data would diverge (*split brain*). The witness breaks the tie: only the side that still reaches a majority (2 of 3) can be primary.
:::

## Requirements

- 3 machines in 3 different datacenters (the witness can be tiny: 1 vCPU, 512 MB)
- A private network between them, e.g. WireGuard `10.8.0.1`, `10.8.0.2`, `10.8.0.3`
- Docker with the Compose plugin on each
- A firewall that keeps the data ports private:

```bash
# On every site: only the web, the tracker and WireGuard are public
ufw default deny incoming
ufw allow 22/tcp
ufw allow 80,443/tcp
ufw allow 51820/udp            # WireGuard
ufw allow in on wg0            # etcd, PostgreSQL, Redis, Sentinel between sites
# The app container reaches this node's data services through its Docker
# bridge (named br-trackarr in docker/ha/compose.yml)
ufw allow in on br-trackarr to any port 5432,6379,26379 proto tcp
```

::: danger
Never expose ports 2379/2380 (etcd), 5432 (PostgreSQL), 8008 (Patroni), 8080 (Spilo's read-only stats), 6379 (Redis) or 26379 (Sentinel) on a public interface.
:::

The control plane also requires authentication, so a machine that does get onto the private network cannot take over failover:

- **etcd**: the `etcd-auth` service turns authentication on once the cluster is up (on every site, idempotent). Patroni uses a `patroni` user limited to its own keys (`ETCD_PATRONI_PASSWORD`); `root` (`ETCD_ROOT_PASSWORD`) is for you.
- **Sentinel**: clients and the other Sentinels authenticate with `REDIS_SENTINEL_PASSWORD`.
- **Patroni REST API**: switchover, restart and reinitialize need `patroni` / `PATRONI_API_PASSWORD`; read-only health checks stay open.
- **Redis** and **Sentinel** run as the `redis` user; `FLUSHALL`, `FLUSHDB` and `DEBUG` are disabled.

`docker compose exec` commands keep working without extra flags: the containers carry the credentials for `etcdctl` and `redis-cli`.

## Setup

On each site, copy the `docker/ha/` directory and create its `.env` from `docker/ha/.env.example`:

- `NODE_NAME` and `NODE_IP` change per site
- Passwords end up in connection URLs: generate URL-safe ones, e.g. `openssl rand -hex 24`
- `COMPOSE_PROFILES=node` on dc1 and dc2, empty on the witness
- `TRACKER_DOMAIN` is this site's tracker hostname (`tracker1.example.com` on dc1, `tracker2.example.com` on dc2)
- Everything else (passwords, host lists, `TRACKER_INTERNAL_TOKEN`, `TRACKER_HTTP_URL`, `TRACKER_BACKUP_HTTP_URLS`) is **identical on every site**. `TRACKER_INTERNAL_TOKEN` is required: generate it with `openssl rand -hex 32`

Start the sites **in this order**, so dc1 bootstraps the cluster:

```bash
# 1. Witness (dc3)
docker compose up -d

# 2. dc1: wait until it is the PostgreSQL leader
docker compose up -d
docker compose exec postgres patronictl list

# 3. dc2: joins as a replica
docker compose up -d
docker compose exec postgres patronictl list   # dc2 shows "streaming"
```

On first start, `db-init` creates the application role and database on the primary. App nodes apply schema migrations one at a time (advisory lock), whichever starts first.

## Public endpoints

**Tracker**. Each replica serves its own tracker hostname. New downloads from the website and Torznab use this order.

```
TRACKER_HTTP_URL=https://tracker1.example.com/announce
TRACKER_BACKUP_HTTP_URLS=https://tracker2.example.com/announce
```

::: danger One operator only
Every listed endpoint receives the **same member passkey**. By listing a URL you authorize that endpoint. Trackarr cannot verify who operates a domain. Check ownership, HTTPS and the shared account database before deployment. Never list an independent federation partner, backup custodian or successor. Removing an endpoint only affects new downloads.
:::

Use plain announce endpoints without embedded credentials, passkeys or fragments. The app ignores invalid backup entries and duplicate URLs. An HTTPS primary excludes HTTP backups. Configure the same list on all app replicas. Verify a fresh download from each route privately before telling members that standby service is available.

**Website**: point the main domain at the active site with a DNS provider that supports health-checked failover (Cloudflare Load Balancing, AWS Route 53, NS1, Bunny DNS…), checking `https://<site>/api/health` with a short TTL (30-60s). Any provider works; pick the one you already use.

::: warning HTTPS on the standby
Caddy on dc2 can only obtain the certificate for the main domain once DNS points to it, which adds ~30s to a failover. The tracker hostnames are not affected: each site always holds its own certificate.
:::

## Announce continuity

The client's saved tracker list controls its next request. [BEP 12](https://www.bittorrent.org/beps/bep_0012.html) defines the tiers. [BEP 27](https://www.bittorrent.org/beps/bep_0027.html) requires private clients to use one tracker at a time and disconnect previous peers when switching. Client versions differ in retry timing. A successful website health check does not tell you when clients will return.

| Situation | What to do |
| --- | --- |
| A trusted replica is already in the task | Check the client's tracker status. Allow time for retries. Repeated forced announces can overwhelm the standby. |
| The task has only one URL and you still control it | Restore service at that exact endpoint, including its path and TLS certificate. Route it only to your own healthy installation, with one active authority. A change to the website alone may leave the announce hostname unchanged. |
| The old domain is lost or untrusted | Warn members through a trusted channel to stop affected tasks, remove the old address and replace any exposed passkeys on the installation they belong to. Verify every saved tracker before resuming. Even a failed HTTP request can disclose the old passkey to whoever now answers. |
| A different operator has recreated the catalogue | Use [assisted migration](./cross-seed.md#my-old-tracker-is-gone) with a new local account on one trusted successor. Check existing files before seeding. Catalogue reconstruction does not move accounts, ratios, files on disk or client settings. |

**No server setting can rewrite an existing task.** To update it, stop it and edit the trackers in the client. A fresh personalized download can supply the new addresses. Avoid adding a second task with the same hash. A federation link, a canary reset or a new backup host never authorizes forwarding member announces to another community.

## What happens when a datacenter goes down

Measured with the local test (`docker/ha/test/failover-test.sh`), dc1 cut off the network:

| Step | Time |
| --- | --- |
| PostgreSQL promoted on dc2 | ~25-35s |
| Redis promoted on dc2 | ~1s |
| App on dc2 healthy on the new primaries | right after, ~40s total |
| Torrent clients | depend on saved tiers, timeouts and client retry policy |

- No member data is lost in the test, but replication is **asynchronous**: in a real crash, the last second or so of writes may not have reached dc2 (some upload/download stats, a message). Credit not yet flushed by dc1's tracker (up to `TRACKER_FLUSH_INTERVAL`, 5 s) is lost too.
- Swarms are not replicated: they live in each tracker's memory (the snapshot written on graceful stop only helps the same node's restarts). dc2's tracker starts with empty swarms and rebuilds them as clients re-announce (one interval, 600 s). Until its warm-up ends, it publishes nothing and the site shows the last counters.
- The first announce of each peer on dc2 only sets a baseline: upload/download transferred since that peer's last announce on dc1 is **not credited** (up to one announce interval per peer).
- When dc1 comes back, it rejoins automatically as a replica and catches up.

## Switching back

Once dc1 is healthy again, move the primaries back during a quiet moment:

```bash
# PostgreSQL: hand the primary role back to dc1
docker compose exec postgres patronictl switchover --candidate <dc1-member-name>

# Redis: force a failover (Sentinel picks the replica, now dc1)
docker compose exec sentinel redis-cli -p 26379 sentinel failover mymaster
```

Then point the main domain back to dc1 if your DNS does not do it automatically.

## Monitoring

```bash
docker compose exec postgres patronictl list                                   # roles and replication lag
docker compose exec sentinel redis-cli -p 26379 sentinel get-master-addr-by-name mymaster
docker compose exec etcd etcdctl endpoint health --cluster
```

## Migrating an existing installation

1. Set up the three sites as above (fresh cluster).
2. Put the old server in maintenance and dump its database: `pg_dump -Fc`.
3. Restore into the new primary: `pg_restore --no-owner --role=<DB_USER> -d <DB_NAME>`.
4. Copy the old `uploads` volume into `uploads_data` on dc1: the app imports those files into the database at startup.
5. Reuse the old `NUXT_SESSION_SECRET` and `IP_HASH_SECRET` so sessions and passkeys keep working.

## Upgrading a cluster set up before control plane auth

Authentication has to be turned on in order, or a site still running without credentials loses etcd or Sentinel:

1. On every site, add `REDIS_SENTINEL_PASSWORD`, `ETCD_ROOT_PASSWORD`, `ETCD_PATRONI_PASSWORD` and `PATRONI_API_PASSWORD` to `.env` (same values everywhere).
2. Sentinels, site by site: `docker compose up -d --no-deps sentinel redis`.
3. App and tracker, site by site: `docker compose up -d --no-deps app tracker`.
4. Patroni, standby first: `docker compose up -d --no-deps postgres` on dc2, then `docker compose exec postgres patronictl switchover` to move the primary there, then the same on dc1. Patroni now sends credentials, which etcd accepts while its auth is still off.
5. Last, on every site: `docker compose up -d`. `etcd-auth` turns etcd authentication on.

## Limitations

- **Active/passive**: one site serves at a time. Swarms live in each tracker's memory, so spreading announces over both sites would split swarms. A passive tracker (no announces) publishes nothing.
- Asynchronous replication (see above).
- Redis holds short-lived data (swarm counters, rate limits, caches): a failover may reset some of it.

## Testing locally

The whole scenario runs on one machine:

```bash
docker build -t trackarr:ha-test --build-arg TRACKER_HTTP_URL=http://tracker1.test/announce .
docker build -t trackarr-tracker:ha-test tracker
docker/ha/test/failover-test.sh
```

It starts three simulated sites, writes through dc1, cuts dc1 off, checks that dc2 takes over with the data, then reconnects dc1.
