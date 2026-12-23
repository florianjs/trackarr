---
description: Estimate how many registered members, concurrent visitors and active peers fit a monthly Trackarr hosting budget.
---

<script setup>
import ServerBudget from '../.vitepress/theme/ServerBudget.vue'
import AnnounceRate from '../.vitepress/theme/AnnounceRate.vue'
</script>

# Server Size & Costs

Choose a monthly budget or enter **1 to 500,000 registered members**. This guide uses Trackarr v2 measurements including the post-release optimizations. At 20 peers per member, the first two server examples cost **€8.26/month for 2,250 members** and **€14.50/month for 3,015 members**. Larger estimates project CPU costs beyond the tested workloads.

Already have a server, or trying one out? [Test how many members it can hold](./test-your-server) with one command.

<ServerBudget />

## How much bandwidth for tracker renewals?

In a [local HTTPS test with Caddy and the Rust tracker](https://github.com/florianjs/trackarr/blob/main/tests/load/README.md#tracker-and-caddy), a fresh connection with 50 compact IPv4 peers used about **2,011 incoming bytes and 3,004 outgoing bytes**. The calculator uses these editable example values. A shorter peer list, a different certificate chain, IPv6 or connection reuse can change the result substantially.

| Active peers | Outbound Mbit/s · 10 min | Outbound per 30 days · 10 min | Outbound per 30 days · 30 min |
| ---: | ---: | ---: | ---: |
| 10,000 | 0.40 | 129.77 GB | 51.91 GB |
| 100,000 | 4.01 | 1.30 TB | 519.09 GB |
| 1 million | 40.05 | 12.98 TB | 5.19 TB |
| 10 million | 400.53 | 129.77 TB | 51.91 TB |

These projections hold peer counts and average bytes per renewal constant day and night. With 90% seeders, changing only the seed interval from 10 to 30 minutes cuts scheduled renewals by 60%. [Check the credit and expiry trade-offs](./server-sizing#options-to-test). The tracker honours `numwant=0` for clients requesting counts without addresses. In the same local tests this saved about 10% on a busy torrent and 0.7% across a dispersed catalogue, only for requests asking for zero peers.

Multiply renewals/s by bytes per renewal and by 2,592,000 seconds for a 30-day month. Units are decimal. Check whether your provider bills outbound traffic or both directions. Allow extra capacity for starts, stops, retries, scrapes, transport headers, bursts, website traffic and backups. File contents travel between peers.

## What budget for my community?

These v2 examples assume 5% of members browsing at peak, 20 active peers per account, 90% seeders and 25% headroom. Compare **10, 30 and 60 minutes between seed announces**. Downloads always renew every ten minutes. Amounts are monthly server costs before extras.

| Registered | Browsing | Peers | 10 min | 30 min | 60 min |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 50 | 20,000 | €8.26 | €8.26 | €8.26 |
| 2,500 | 125 | 50,000 | €14.50 | €8.26 | €8.26 |
| 3,000 | 150 | 60,000 | €14.50 | €8.26 | €8.26 |
| 5,000 | 250 | 100,000 | €26.92 | €14.50 | €14.50 |
| 10,000 | 500 | 200,000 | €26.92 | €26.92 | €26.92 |
| 20,000 | 1,000 | 400,000 | €45.36 | €26.92 | €26.92 |
| 30,000 | 1,500 | 600,000 | €45.36 | €26.92 | €26.92 |
| 50,000 | 2,500 | 1 million | €134.22 | €67.11 | €45.36 |
| 100,000 | 5,000 | 2 million | €201.33 | €134.22 | €134.22 |
| 200,000 | 10,000 | 4 million | €335.55 | €201.33 | €201.33 |
| 250,000 | 12,500 | 5 million | €402.66 | €268.44 | €268.44 |
| **500,000** | **25,000** | **10 million** | **€738.21** | **€469.77** | **€402.66** |

**Read the prices as tiers.** The €8.26 and €14.50 examples use short mixed tests on different hardware. All higher amounts are CPU budget projections. The cents come from the price list. Real costs depend on processor speed, disk I/O, network capacity, redundancy and backups. No listed plan has been benchmarked directly.

**Is an hour worth it?** At 5,000 members, moving from 30 to 60 minutes cuts renewals from about 67 to 42/s but keeps the same €14.50 tier. At 50,000 members it drops one tier, from €67.11 to €45.36.

At 60 minutes, a late announce can cost a member seed time. Trackarr credits at most one hour per renewal, so a 65-minute gap earns 60 minutes. A disconnected seeder can remain listed for 70 minutes. [Compare the trade-offs](./server-sizing#options-to-test) before changing the default.

### Planning for 500,000 members

With **10 million active peers** and **25,000 people browsing**, estimated compute costs range from **€403 to €738/month**. The website load stays the same across all three scenarios.

| Seed interval | Renewals/s | Estimated vCPUs | 16-vCPU price units |
| --- | ---: | ---: | ---: |
| 10 min | 16,667 | 170 | 11 |
| 30 min | 6,667 | 110 | 7 |
| 60 min | 4,167 | 95 | 6 |

Renewal rates are averages before retries and bursts. This is a way to price CPU demand. **Do not run independent trackers behind a load balancer.** Keep one active tracker for the swarm and test the database, TLS termination and web workers separately. The [12-million-peer memory test](./server-sizing#version-comparison) did not include 25,000 simultaneous visitors or sustained renewals. All three scenarios need full-scale testing before purchase.

## How many members per budget?

Divide active peers by **all registered accounts**, including people who rarely visit. Keep the 5% browsing share, 10-minute renewals and 25% reserve. Larger CPU-only projections are rounded down to hundreds.

| Monthly spend | 5 peers each | 20 peers each | 50 peers each |
| --- | ---: | ---: | ---: |
| €8.26 | 3,360 | 2,250 | 900 |
| €14.50 | 12,060 | 3,015 | 1,206 |
| €26.92 | 35,600 | 19,700 | 9,200 |
| €45.36 | 57,000 | 31,600 | 16,700 |
| €67.11 | 78,400 | 43,500 | 23,000 |
| €134.22 | 164,200 | 91,000 | 48,100 |
| €201.33 | 249,900 | 138,500 | 73,200 |

**Why can €14.50 correspond to 1,206 or 12,060 members?** Both groups contribute 60,300 peers. At ten-minute intervals they each generate about 100.5 renewals/s. About 61 people browse simultaneously in the first case and 603 in the second. The test database contained 10,000 accounts, so the 12,060 figure also extrapolates beyond its size.

## How the estimate works {#how-much-work-will-the-server-do}

The calculator subtracts extras from the budget. It first checks both [mixed HTTPS profiles](./server-sizing#v20-costs). The hosts and processors differed from the advertised plans.

| Services in the test | Browsing tabs | Announces/s | Active peers in memory |
| --- | ---: | ---: | ---: |
| 2 shared vCPUs | 225 | 100 | 200,000 |
| 4 shared vCPUs, two web processes | 1,000 | 134 | 200,000 |

These loads ran together for short periods. The generator imposed the announce rate independently of the resident peers. On four service vCPUs, navigation p95 was **308 ms** in the final minute and **2.36 seconds** overall including sign-ins. Keep more headroom for synchronized logins.

The calculator takes the smallest of three estimates after subtracting the reserve.

- **Browsing** divides the remaining whole tabs by the fraction of members browsing.
- **Announces** divides the remaining announces/s by each member's periodic renewal rate. The model assumes 90% seeders and 10% leechers, with 600 seconds for downloads.
- **Resident peers** divides the remaining peer count by peers per member. This keeps the estimate within the mixed test's memory workload.

### Projecting beyond four vCPUs

For larger workloads, the model reserves four vCPUs for the reference traffic. It divides projected tabs and announces/s by the usable fraction (0.75 by default) and adds CPU for each excess above the reference.

```text
extra tabs = max(0, peak tabs / usable fraction − 1,000)
extra rate = max(0, announces per second / usable fraction − 134)
CPU estimate = 4 + 0.00205 × extra tabs + 0.0045 × extra rate
```

The [optimized v2 runs](https://github.com/florianjs/trackarr/blob/main/tests/load/README.md#maintenance-and-generator-limits-21-december-2026) used roughly 1.45–1.50 combined CPU cores for Nginx, Rust and PostgreSQL near 333/s. We round to 4.5 ms of CPU per announce. The [mixed run](./server-sizing#five-vcpu-shared-vps-21-december-2026) averaged 2.65 cores in its final minute. Subtracting the estimated cost of 134 announces/s leaves about 2.05 cores per 1,000 tabs.

This assumes linear CPU growth across different proxies and traffic mixes. The 333/s runs still missed starts. Above the mixed tests the calculator prices **CPU alone**, with a minimum of eight vCPUs. It cannot predict database contention or whether the working set fits in RAM. The 25% reserve is adjustable.

### Already tracking your peer counts?

Enter actual seeders and leechers to check the periodic rate against the two test profiles. This independent calculator also supports different download intervals.

<AnnounceRate />

At **12 million active peers**, ten-minute renewals alone average **20,000/s**. Run a full HTTPS test with representative browsing and database writes before committing to a budget at this scale.

## What to budget

These [netcup G12.5 VPS prices](https://www.netcup.com/en/server/vps) were recorded on **21 December 2026** using the displayed 12-month rates in euros with 19% VAT. Check your location, tax rate, term, transfer limits and renewal price. Prices are illustrative.

| Reference | vCores | RAM | SSD | Monthly | Annual |
| --- | ---: | ---: | ---: | ---: | ---: |
| VPS 500 | 2 | 4 GB | 64 GB | €8.26 | €99.12 |
| VPS 1000 | 4 | 8 GB | 128 GB | €14.50 | €174.00 |
| VPS 2000 | 8 | 16 GB | 256 GB | €26.92 | €323.04 |
| VPS 4000 | 12 | 32 GB | 512 GB | €45.36 | €544.32 |
| VPS 8000 | 16 | 64 GB | 1 TB | €67.11 | €805.32 |

Above 16 vCPUs, the model rounds up to whole 16-vCPU units at €67.11 each. Compare quotes for dedicated hardware before buying. The calculator does not optimize the mix of plans. Add off-site backups, setup fees and your domain separately. For example, a €14.50 VPS plus €3/month for backups and a €12/year domain comes to **€18.50/month or €222/year**.

## When to upgrade

- **CPU** — If sign-ins or HTTPS handshakes slow down other requests, check CPU per service and time lost to other VPS tenants. Compare faster or dedicated cores under the same traffic.
- **RAM** — Measure the whole stack during a restart, a large search and a release build. Check container limits as well as available host memory.
- **Storage** — Measure database growth including torrent files, download history and write-ahead logs. Leave room for a backup and restore. If pending accounting keeps growing, check write latency and PostgreSQL CPU.

Use [monitoring](./monitoring) and the [load tests](https://github.com/florianjs/trackarr/blob/main/tests/load/README.md) to check missed starts, errors and latency through login bursts and steady traffic.

## Version history {#what-changed-between-releases}

See the [dated benchmarks and historical prices](./server-sizing#historical-sizing-estimates) for older versions and the [same workload across releases](./server-sizing#version-comparison). The estimates on this page use v2 data only.
