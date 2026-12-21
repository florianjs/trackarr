---
description: Estimate how many registered members, concurrent visitors and active peers fit a monthly Trackarr hosting budget.
---

<script setup>
import ServerBudget from '../.vitepress/theme/ServerBudget.vue'
import AnnounceRate from '../.vitepress/theme/AnnounceRate.vue'
</script>

# Server Size & Costs

With 20 active peers per account and 5% of members browsing at peak, **€5/month** gives a starting estimate of **2,250 members**. At **€10/month**, it rises to **3,015**. These projections use example VPS prices and leave 25% of the measured workload in reserve.

<ServerBudget />

## How many members per budget?

Each row assumes the same 5% peak browsing share, 10-minute renewals and 25% reserve. Prices cover the server alone. Pick a column using **all active peers divided by registered accounts**, including people who rarely visit.

| Server / month | 5 peers each | 20 peers each | 50 peers each |
| --- | ---: | ---: | ---: |
| €4.57 · 2 vCPUs | 3,360 | 2,250 | 900 |
| €8.65 · 4 vCPUs | 12,060¹ | 3,015 | 1,206 |

¹ The test database contained 10,000 accounts. The 12,060 figure extrapolates beyond that dataset. The €12.48 plan has more resources, but we have no equivalent mixed test for six vCPUs.

**Why does the same €8.65 server range from 1,206 to 12,060 members?** Both groups contribute 60,300 peers. At ten-minute intervals they each generate about 100.5 renewals/s. In the first group about 61 members browse simultaneously, compared with 603 in the second.

## What budget for my community?

These examples start with a membership target. They use 20 peers per account, 5% browsing at peak, the default 600-second intervals and the same reserve. Each member browsing has one tab open.

| Registered | Browsing | Peers | Renewals/s | First server to test |
| ---: | ---: | ---: | ---: | --- |
| 1,000 | 50 | 20,000 | 33 | €4.57/month |
| 2,500 | 125 | 50,000 | 83 | €8.65/month |
| 3,000 | 150 | 60,000 | 100 | €8.65/month |
| 5,000 | 250 | 100,000 | 167 | Above both test profiles |
| 10,000 | 500 | 200,000 | 333 | Above both test profiles |
| 100,000 | 5,000 | 2 million | 3,333 | Benchmark dedicated hardware |

At **5,000 members**, a 30-minute seed interval with 10-minute downloads would reduce the estimate to **67 renewals/s** if 90% of peers seed. That puts the projected traffic inside the four-vCPU profile. [Longer intervals](./server-sizing#options-to-test) also delay credit and the discovery of disconnected peers. Test this trade-off before changing your settings.

For a rough budget beyond the measured range, the [v1.5 planning estimates](./server-sizing#v15-costs) allowed **€100–190/month for 20,000 members**, **€140–280 for 30,000** and **€260–600 for 100,000**. These were projections at 20–25 peers per member. We have no equivalent validated v2 prices at those sizes.

## How the estimate works {#how-much-work-will-the-server-do}

The calculator subtracts extras from your monthly budget. It uses the largest of the two priced configurations you can afford that has a corresponding [mixed HTTPS test](./server-sizing#v20-costs). The hosts and processors differed from the advertised plans.

| Services in the test | Browsing tabs | Announces/s | Active peers in memory |
| --- | ---: | ---: | ---: |
| 2 shared vCPUs | 225 | 100 | 200,000 |
| 4 shared vCPUs, two web processes | 1,000 | 134 | 200,000 |

These loads ran together for short periods. The generator imposed the announce rate independently of the resident peers. On four service vCPUs, navigation p95 was **308 ms** in the final minute and **2.36 seconds** overall including sign-ins. Keep more headroom for synchronized logins.

The calculator takes the smallest of three estimates after subtracting the reserve.

- **Browsing** divides the remaining whole tabs by the fraction of members browsing.
- **Announces** divides the remaining announces/s by each member's periodic renewal rate. The model assumes 90% seeders and 10% leechers, with 600 seconds for downloads.
- **Resident peers** divides the remaining peer count by peers per member. This keeps the estimate within the mixed test's memory workload.

The 25% reserve is a planning choice. Starts, stops, retries, searches and noisy VPS neighbours can use more. The [million-peer trial](./server-sizing#maintenance-and-client-limits) excluded web traffic and still missed starts. It does not justify a higher mixed workload.

### Already tracking your peer counts?

Enter actual seeders and leechers to check the periodic rate against the two test profiles. This independent calculator also supports different download intervals.

<AnnounceRate />

At **12 million active peers**, ten-minute renewals alone average **20,000/s**. Run a full HTTPS test with representative browsing and database writes before committing to a budget at this scale.

## What to budget

These [OVHcloud France VPS offers](https://www.ovhcloud.com/fr/vps/) show starting prices including French VAT, recorded on **21 December 2026**. The annual column assumes twelve months at the same price. Trackarr's [shared VPS tests](./server-sizing#v20-costs) ran on different machines.

| Candidate | vCores | RAM | NVMe | Monthly | Annual |
| --- | ---: | ---: | ---: | ---: | ---: |
| VPS-1 | 2 | 4 GB | 40 GB | €4.57 | €54.84 |
| VPS-2 | 4 | 8 GB | 75 GB | €8.65 | €103.80 |
| VPS-3 | 6 | 12 GB | 100 GB | €12.48 | €149.76 |

Check the renewal price, minimum term, region and transfer allowance. Add the domain, off-site backups, any extra storage or traffic, and setup fees. For example, an €8.65 VPS with €3/month for backups and a €12/year domain would cost **€12.65/month or €151.80/year**. The extras are illustrative.

For sustained CPU demand, compare a dedicated-vCPU instance with a physical server. The [December 2026 audit](./server-sizing#vps-or-dedicated-server) budgeted about **€140/month** for 8 dedicated vCPUs and 32 GB, or **€100–190/month** for a physical server with 8 cores and 64 GB. Get a fresh quote and benchmark the processor before committing.

## When to upgrade

- **CPU** — If sign-ins or HTTPS handshakes slow down other requests, check CPU per service and time lost to other VPS tenants. Compare faster or dedicated cores under the same traffic.
- **RAM** — Measure the whole stack during a restart, a large search and a release build. Check container limits as well as available host memory.
- **Storage** — Measure database growth including torrent files, download history and write-ahead logs. Leave room for a backup and restore. If pending accounting keeps growing, check write latency and PostgreSQL CPU.

Use [monitoring](./monitoring) and the [load tests](https://github.com/florianjs/trackarr/blob/main/tests/load/README.md) to check missed starts, errors and latency through login bursts and steady traffic.

## What changed between releases?

The [v1.5 audit](./server-sizing#v15-costs) estimated €9–20/month for 10,000 members on a shared VPS, assuming 250,000 peers and 500 open tabs at the upper end. The [v2 measurements](./server-sizing#v20-costs) use explicit traffic rates and different hardware. A lower advertised VPS price alone cannot establish a saving.

On the [same 12-million-peer workload](./server-sizing#version-comparison), the compact v2 tracker used **2.94 GB** of peak memory versus **3.44 GB** in the v1.5 audit. Compare the [dated server and cost history](./server-sizing#historical-sizing-estimates) before changing an existing deployment.
