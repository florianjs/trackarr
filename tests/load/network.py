"""Sample Linux container network namespaces. Never add internal hops to client traffic."""
import csv
import json
import os
import subprocess
import sys
import time
from collections import defaultdict
from pathlib import Path


def counters(lines):
    rx = tx = 0
    for line in lines:
        name, sep, values = line.partition(':')
        if not sep or name.strip() == 'lo':
            continue
        fields = values.split()
        rx += int(fields[0])
        tx += int(fields[8])
    return rx, tx


def docker_counters(socket, container):
    # With a Docker VM the PIDs returned by inspect belong to a different
    # machine. Ask that daemon for raw counters instead of reading host PIDs.
    raw = subprocess.check_output([
        'curl', '--disable', '--silent', '--show-error', '--fail', '--max-time', '3',
        '--noproxy', '*', '--unix-socket', socket,
        f'http://localhost/v1.47/containers/{container}/stats?stream=false&one-shot=true',
    ])
    interfaces = json.loads(raw)['networks']
    return tuple(sum(values[key] for name, values in interfaces.items() if name != 'lo')
                 for key in ('rx_bytes', 'tx_bytes'))


def snapshot():
    socket = os.environ.get('TRACKARR_STATS_SOCKET')
    docker = ['docker']
    if socket:
        docker += ['--host', 'unix://' + socket]
    prefix = os.environ.get('TRACKARR_STATS_PREFIX', 'trackarr-')
    ids = subprocess.check_output([*docker, 'ps', '-q', '--filter', 'name=^/' + prefix], text=True).split()
    if not ids:
        return
    fmt = '{{.Id}} {{.Name}} {{.State.Pid}} {{.HostConfig.NetworkMode}}'
    rows = subprocess.check_output([*docker, 'inspect', '--format', fmt, *ids], text=True)
    for row in rows.splitlines():
        container, name, pid, mode = row.split()
        if mode == 'host' or mode.startswith('container:'):
            continue
        try:
            if socket:
                rx, tx = docker_counters(socket, container)
            else:
                rx, tx = counters(Path(f'/proc/{pid}/net/dev').read_text().splitlines())
        except (OSError, KeyError, ValueError, subprocess.CalledProcessError) as exc:
            print(f'No network sample for {name}: {exc}', file=sys.stderr)
            continue
        print(f'{time.monotonic():.6f},{name.lstrip("/")},{pid},{rx},{tx}')


def rates(rows):
    previous = {}
    totals = defaultdict(list)
    for stamp, name, pid, rx, tx in rows:
        current = float(stamp), int(rx), int(tx)
        last = previous.get(name)
        previous[name] = pid, current
        if not last or last[0] != pid:
            continue
        dt, inbound, outbound = (a - b for a, b in zip(current, last[1]))
        if dt > 0 and min(inbound, outbound) >= 0:
            totals[name].append((dt, inbound, outbound))
    for name, samples in sorted(totals.items()):
        seconds = sum(s[0] for s in samples)
        avg = [sum(s[i] for s in samples) * 8e-6 / seconds for i in (1, 2)]
        peak = [max(s[i] / s[0] for s in samples) * 8e-6 for i in (1, 2)]
        yield name, seconds, avg, peak


if __name__ == '__main__':
    if len(sys.argv) == 1:
        snapshot()
    else:
        with open(sys.argv[1]) as source:
            summaries = list(rates(csv.reader(source)))
        if not summaries:
            print('Container traffic unavailable. Check Linux /proc access and run length.')
        for name, duration, avg, peak in summaries:
            print(f'container_network {name} seconds={duration:.1f} Mbit/s '
                  f'in_avg={avg[0]:.4f} out_avg={avg[1]:.4f} '
                  f'in_peak={peak[0]:.4f} out_peak={peak[1]:.4f}')
