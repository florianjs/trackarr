---
description: Find out how many Trackarr members your own VPS or server can hold, with one command and a throwaway test installation.
---

# Test Your Server

How many members can your server hold? One command measures it, on the machine you already have or on a VPS you are trying out.

## Run the test {#run}

You need a Linux server with [Docker](https://docs.docker.com/engine/install/) (Compose 2.24.4 or later), Git, Python 3 and 10 GB of free disk.

```bash
curl -fsSL https://raw.githubusercontent.com/florianjs/trackarr/main/scripts/capacity-test.sh -o capacity-test.sh
sudo bash capacity-test.sh
```

Expect 15 to 40 minutes, plus the build the first time. Over SSH, start it inside `tmux` or `screen`: the test stops if the connection drops.

If Trackarr is already installed, run `sudo ./scripts/capacity-test.sh` from its folder. It reuses the installed images when they match the version of the folder.

> [!WARNING]
> The test pushes the CPU to its limit. An existing Trackarr keeps its data, settings and domain, but its visitors will find it slow or unreachable. Prefer a server without users.

## What happens {#what-happens}

1. A **throwaway Trackarr** starts with the production settings, apart from any existing install and with no open port.
2. Simulated members sign in, browse and announce their torrents. Their number doubles until pages get slow.
3. The test removes its containers and data, also after Ctrl+C. Docker images and the build cache stay for a next run: the end of the output gives the commands to delete them.

## Read the result {#result}

This is the result of a VPS with 5 shared vCPUs (Xeon E5-2680 v2) and 6 GB of RAM, on 23 December 2026:

```text
In theory, this server can host about 8,900 members:
445 browsing at the same time, 178,000 torrents seeded or downloaded.
Measured, with the load generator on the same server: 8,000 members.
```

- **Measured** is the largest size that kept 95% of pages under 500 ms, 95% of announces under 1 second and errors under 1%.
- **In theory** adds the CPU used by the load generator, which a real server does not run. It stays within 70% of the CPU, and within 70% of the one core the web app can use, so it can be lower than the measured size on a busy server.
- **A member** is 20 torrents announced every 10 minutes. 5% of the members browse at the same moment. If yours seed more or browse more, expect fewer.
- A size that fails while the CPU is not busy is tried a second time, and the report says so.

The [3-vCPU, 8 GB VPS report](./server-sizing#capacity-3-vcpu) shows what happens when every step passes. The test stopped at the chosen cap of 16,000 members. The script estimated at least 17,000 members without the load generator.

The test does not measure your network, the traffic quota of your provider, or how the database behaves after years of history. For those, see [server size and costs](./server-costs).

## Share your result {#share-your-result}

The test ends with a report in English. **[Paste it in a capacity report](https://github.com/florianjs/trackarr/issues/new?template=capacity_report.yml)** with the name and price of your plan: these reports feed the [sizing guide](./server-sizing) and help others pick a server.

The script sends nothing by itself. The report has the CPU model, RAM, disk size, system and measurements, with no hostname or IP address.

## Options {#options}

| Option | Effect |
| --- | --- |
| `--max-members 5000` | Stop at this size, for a shorter test |
| `--rebuild` | Build Trackarr from the folder even if it is installed |
| `--yes` | No confirmation. Add `--beside-live-site` if a Trackarr site runs on the server |

To play a precise load instead, see [load testing](./load-testing).
