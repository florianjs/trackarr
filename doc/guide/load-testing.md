# Load Testing

## How many members can my server hold? {#capacity-test}

One command answers with an estimate for your own VPS or server. On a Linux server with [Docker](https://docs.docker.com/engine/install/), Git and Python 3:

```bash
curl -fsSL https://raw.githubusercontent.com/florianjs/trackarr/main/scripts/capacity-test.sh -o capacity-test.sh
sudo bash capacity-test.sh
```

If Trackarr is already installed, run `sudo ./scripts/capacity-test.sh` from its folder instead: it reuses the images when they match the version of the folder.

The test starts a **throwaway Trackarr** with the production settings, adds members and peers, then doubles the traffic until pages get slow. It removes everything it started at the end, also after Ctrl+C. Only Docker images and the build cache stay, for a next run: the end of the output gives the commands to delete them. Expect 15 to 40 minutes, plus the build the first time.

> [!WARNING]
> Every CPU of the server is busy during the test. An existing Trackarr keeps its data, settings and domain, but its visitors will find it slow or unreachable. Prefer a server without users.

The result looks like this:

```text
In theory, this server can host about 6,000 members:
300 browsing at the same time, 120,000 torrents seeded or downloaded.
Measured, with the load generator on the same server: 4,000 members.
```

- **Measured** is the largest size that kept 95% of pages under 500 ms, 95% of announces under 1 second and errors under 1%.
- **In theory** adds the CPU used by the load generator, which a real server does not run. It stays within 70% of the CPU, and within 70% of the one core the web app can use, so it can be lower than the measured size on a busy server.
- **A member** is 20 torrents announced every 10 minutes. 5% of the members browse at the same moment. If yours seed more or browse more, expect fewer.
- A size that fails while the CPU is not busy is tried a second time, and the report says so.
- The test does not measure your network, the traffic quota of your provider, or how the database behaves after years of history.

| Option | Effect |
| --- | --- |
| `--max-members 5000` | Stop at this size, for a shorter test |
| `--rebuild` | Build Trackarr from the folder even if it is installed |
| `--yes` | No confirmation. Add `--beside-live-site` if a Trackarr site runs on the server |

### Share your result {#share-your-result}

The test ends with a report in English. **[Paste it in a capacity report](https://github.com/florianjs/trackarr/issues/new?template=capacity_report.yml)** with the name and price of your plan: these reports feed the [sizing guide](./server-sizing). The script sends nothing by itself. The report has the CPU model, RAM, disk size, system and measurements, with no hostname or IP address.

## Advanced: play a given load {#advanced}

Trackarr also ships the tooling of its load audits in `tests/load/`. It plays the traffic of a tracker of a given size against a real install: announces, open browser tabs, logins and Torznab requests, each simulated member with its own IP address.

> [!WARNING]
> Only against a disposable test server. The tooling fills the database with fake accounts and makes Caddy take the client address from a header.

## What it measures

- Announces, with one new HTTPS connection per announce, as BitTorrent clients do
- Open tabs replaying what a real browser sends: page data, background polling, full page loads
- Logins and Torznab requests at a chosen rate
- CPU and memory of every container, with the stack pinned to a chosen number of cores to stand for a server of that size

## Quick start

On a fresh Ubuntu VM, install Trackarr with a domain ending in `.localhost`, so that Caddy issues its own certificate:

```bash
DOMAIN=trackarr.localhost ACME_EMAIL=ops@example.test MONITORING_PASSWORD=change-me-123 \
  BACKUP_ENABLED=false MONERO_ENABLED=false sudo ./scripts/install.sh --yes
```

Then, in `/opt/trackarr/tests/load`:

```bash
sudo ./prepare-server.sh --yes-this-is-a-test-server
sudo ./seed.sh 1 10000
sudo ./k6.sh announce.js populate USERS=10000 TORRENTS=20000 MODE=populate VUS=30

# 10,000 members on a 2-core server
sudo ./run.sh t10k 2 USERS=10000 ANN_RATE=333 WEB_VUS=500 WEB_RAMP=120s WARMUP=140 \
  DURATION=320s LOGIN_PER_MIN=100 TORZNAB_PER_MIN=133
```

The run prints latencies per page, error rates, and CPU and memory per container. Raw results go to `tests/load/out/`.

Every parameter and the load model are described in `tests/load/README.md`.

## Targets

| Metric | Target |
| --- | --- |
| Pages (95th percentile) | under 500 ms |
| Errors | under 1 % |
| Containers | none killed for memory |

A run only counts if the load generator had CPU to spare: its own usage is printed next to the results.
