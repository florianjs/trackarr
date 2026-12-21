---
description: Compare Trackarr VPS sizes and monthly budgets, estimate your announce rate and decide when to test dedicated hardware.
---

<script setup>
import AnnounceRate from '../.vitepress/theme/AnnounceRate.vue'
</script>

# Server Size & Costs

For a small community, start by testing **2 vCPUs, 4 GB of RAM and 40 GB of NVMe storage**. If several hundred people browse at once or you build releases on the same machine, try **4 vCPUs and 8 GB** first. Choose a plan you can resize. The number of registered accounts alone tells you little about peak load.

## What to budget

These [OVHcloud France VPS offers](https://www.ovhcloud.com/fr/vps/) show starting prices including French VAT, recorded on **21 December 2026**. The annual column assumes twelve months at the same price. Trackarr's [shared VPS tests](./server-sizing#v20-costs) ran on different machines.

| Candidate | vCores | RAM | NVMe | Monthly | Annual |
| --- | ---: | ---: | ---: | ---: | ---: |
| VPS-1 | 2 | 4 GB | 40 GB | €4.57 | €54.84 |
| VPS-2 | 4 | 8 GB | 75 GB | €8.65 | €103.80 |
| VPS-3 | 6 | 12 GB | 100 GB | €12.48 | €149.76 |

Check the renewal price, minimum term, region and transfer allowance. Add the domain, off-site backups, any extra storage or traffic, and setup fees. For example, an €8.65 VPS with €3/month for backups and a €12/year domain would cost **€12.65/month or €151.80/year**. The extras are illustrative.

For sustained CPU demand, compare a dedicated-vCPU instance with a physical server. The [December 2026 audit](./server-sizing#vps-or-dedicated-server) budgeted about **€140/month** for 8 dedicated vCPUs and 32 GB, or **€100–190/month** for a physical server with 8 cores and 64 GB. Get a fresh quote and benchmark the processor before committing.

## How much work will the server do?

Count active torrent connections. One member seeding 100 torrents contributes 100 peers, even with the website closed. Enter both groups below to estimate the average renewal rate. Allow extra traffic for starts, stops, completions, scrapes and retries.

<AnnounceRate />

Measure simultaneous browsing and sign-ins separately. Here is how to read the [v2 test results](./server-sizing#v20-costs) when picking a machine to trial.

| Workload | What the tests support |
| --- | --- |
| 150 browsing tabs and 100 HTTPS announces/s | Two shared vCPUs for services delivered 95% of navigations in 408 ms or less over the final 75 seconds. |
| 1,000 tabs and 134/s | Four shared vCPUs and two web processes reached 308 ms in the final minute. The overall 95th percentile was 2.36 s including the sign-in surge. |
| 200,000 peers renewing every 600 seconds | This needs about 333/s. A separate 500-tab trial missed scheduled starts. Allow more CPU or [test longer seed intervals](./server-sizing#options-to-test). |
| One million peers or more | At 600 seconds, one million peers need about 1,667/s before bursts. [The million-peer test](./server-sizing#one-million-resident-peers-21-december-2026) measured memory and lower rates. There is no validated monthly budget at this load. |

These were short tests. For example, a tracker with **12 million peers** needs roughly **20,000 renewals/s** at 600 seconds. The [large swarm benchmark](./server-sizing#version-comparison) measures Rust memory and processing time in isolation. Use a full HTTPS test with representative browsing and database writes before buying hardware at this scale.

## When to upgrade

- **CPU** — If sign-ins or HTTPS handshakes slow down other requests, check CPU per service and time lost to other VPS tenants. Compare faster or dedicated cores under the same traffic.
- **RAM** — Measure the whole stack during a restart, a large search and a release build. Check container limits as well as available host memory.
- **Storage** — Measure database growth including torrent files, download history and write-ahead logs. Leave room for a backup and restore. If pending accounting keeps growing, check write latency and PostgreSQL CPU.

Use [monitoring](./monitoring) and the [load tests](https://github.com/florianjs/trackarr/blob/main/tests/load/README.md) to check missed starts, errors and latency through login bursts and steady traffic.

## What changed between releases?

The [v1.5 audit](./server-sizing#v15-costs) estimated €9–20/month for 10,000 members on a shared VPS, assuming 250,000 peers and 500 open tabs at the upper end. The [v2 measurements](./server-sizing#v20-costs) use explicit traffic rates and different hardware. A lower advertised VPS price alone cannot establish a saving.

On the [same 12-million-peer workload](./server-sizing#version-comparison), the compact v2 tracker used **2.94 GB** of peak memory versus **3.44 GB** in the v1.5 audit. Compare the [dated server and cost history](./server-sizing#historical-sizing-estimates) before changing an existing deployment.
