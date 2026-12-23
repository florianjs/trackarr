#!/usr/bin/env python3
"""How many members can this server hold? Started by scripts/capacity-test.sh.

Starts a throwaway Trackarr next to whatever runs on the host (own Compose
project, no published port), plays the traffic of a growing tracker until
pages get slow, prints an estimate and a report to share, removes everything.
"""
import argparse
import atexit
import json
import os
import platform
import re
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
PROJECT = 'trackarr-capacity-throwaway'
K6_IMAGE = 'grafana/k6:2.4.0'
K6_WEB, K6_ANNOUNCE = f'{PROJECT}-k6-web', f'{PROJECT}-k6-announce'
SERVICES = ['app', 'postgres', 'caddy', 'pgbouncer', 'redis', 'tracker']
ISSUE_URL = 'https://github.com/florianjs/trackarr/issues/new?template=capacity_report.yml'

# The load model of tests/load/README.md, per member
PEERS_PER_MEMBER = 20
MEMBERS_PER_TAB = 20  # 5 % of the members browse at peak
INTERVAL_S = 600

# Targets of the Server Sizing guide
PAGE_P95_MS = 500
ANNOUNCE_P95_MS = 1000
MAX_ERRORS = 0.01

FIRST_TIER = 1000
SMALLEST_TIER = 250
SETTLE_S, HOLD_S = 15, 75
# Share of the CPU a server can use at peak without queueing
CPU_BUDGET = 0.7


# ---------------------------------------------------------------------------
# Decisions (pure, see test_capacity.py)
# ---------------------------------------------------------------------------
def load_for(members):
    tabs = max(1, members // MEMBERS_PER_TAB)
    return {
        'tabs': tabs,
        'announces': max(1, round(members * PEERS_PER_MEMBER / INTERVAL_S)),
        'logins_per_min': max(1, members // 100),
        'torznab_per_min': max(1, members // 75),
        # Tabs sign in as they open: at most 6 per second
        'ramp': max(45, tabs // 6),
    }


def next_tier(results, limit):
    """Double until a tier fails, then try once between the two. None: done."""
    passed = [r['members'] for r in results if not r['problems']]
    failed = [r['members'] for r in results if r['problems']]
    if not results:
        return min(FIRST_TIER, limit)
    if not failed:
        best = max(passed)
        return min(best * 2, limit) if best < limit else None
    if not passed:
        lower = min(failed) // 2
        return lower if lower >= SMALLEST_TIER else None
    best, worst = max(passed), min(failed)
    middle = (best + worst) // 2
    # One refinement: the doubling left a gap of a factor two
    return middle if worst >= best * 2 and middle >= SMALLEST_TIER else None


def problems_of(tier):
    found = []
    if tier.get('stopped'):
        found.append('stopped: ' + ', '.join(tier['stopped']))
    if tier.get('page_p95') is None or tier.get('announce_p95') is None:
        return found + ['no measurement']
    if tier['page_p95'] >= PAGE_P95_MS:
        found.append('slow pages')
    if tier['announce_p95'] >= ANNOUNCE_P95_MS:
        found.append('slow announces')
    if tier['errors'] >= MAX_ERRORS:
        found.append('errors')
    if tier['missed'] >= MAX_ERRORS:
        found.append('missed announces')
    return found


def round_down(value):
    """Two significant digits: the figure is not more precise than that."""
    if value < 100:
        return int(value)
    unit = 10 ** (len(str(int(value))) - 2)
    return int(value) // unit * unit


def estimate(best, cores):
    """Members the server could hold without the load generator beside it.

    Never above what giving the generator's CPU back can explain, and with
    headroom on the CPU and on the one core of the Nuxt process: a size that
    passed with a nearly full CPU is measured, but not advised.
    """
    members, cpu = best['members'], best['cpu']
    stack = sum(cpu.values())
    if stack <= 0 or cpu['app'] <= 0:
        return members
    ceilings = [
        members * CPU_BUDGET * cores / stack,
        members * CPU_BUDGET / cpu['app'],
        members * (stack + best['generator_cpu']) / stack,
    ]
    return round_down(min(ceilings))


UNEXPLAINED = 'response times, with CPU to spare'


def bottleneck(failed, cores):
    if failed.get('stopped'):
        return 'a container was stopped or ran out of memory'
    if failed['steal'] >= 0.1:
        return 'CPU taken by other customers of the host (steal)'
    if failed['cpu']['app'] >= 0.85 and cores > 1:
        return 'the web app (one Node.js process, one core)'
    if failed['busy'] + failed['steal'] >= 0.85:
        return 'CPU'
    if failed['iowait'] >= 0.15:
        return 'disk'
    return UNEXPLAINED


def number(value):
    return f'{value:,}'


def report(host, results, cores):
    """The Markdown to paste in the issue. Nothing that identifies the server."""
    passed = [r for r in results if not r['problems']]
    failed = [r for r in results if r['problems']]
    lines = ['### Trackarr capacity report v1', '']
    if passed:
        best = max(passed, key=lambda r: r['members'])
        lines += [f"- **Estimate: {'about' if failed else 'at least'} {number(estimate(best, cores))} members**",
                  f"- Measured, load generator on the same server: {number(best['members'])} members, "
                  f"{number(best['tabs'])} open tabs, {number(best['announces'])} announces/s"]
    else:
        lines.append(f"- **Below {number(min(r['members'] for r in failed))} members**")
    if failed:
        first = min(failed, key=lambda r: r['members'])
        lines.append(f"- Limit met at {number(first['members'])} members: {bottleneck(first, cores)} ({', '.join(first['problems'])})")
    else:
        lines.append('- Limit not reached')
    lines += ['', '| Server | |', '| --- | --- |']
    lines += [f'| {name} | {value} |' for name, value in host]
    lines += ['', '| Members | Tabs | Announces/s | Page p95 | Sign-in p95 | Announce p95 | Errors | Missed | Stack CPU | Generator CPU | Host busy | Steal | I/O wait | Stack RAM | Result |',
              '| ---: ' * 14 + '| --- |']

    def ms(value):
        return 'n/a' if value is None else f'{value:.0f} ms'

    def percent(value, digits=0):
        return f'{value * 100:.{digits}f}%'

    for r in sorted(results, key=lambda r: r['members']):
        lines.append('| ' + ' | '.join([
            number(r['members']), number(r['tabs']), number(r['announces']),
            ms(r['page_p95']), ms(r['login_p95']), ms(r['announce_p95']),
            percent(r['errors'], 2), percent(r['missed'], 2),
            f"{sum(r['cpu'].values()):.2f}", f"{r['generator_cpu']:.2f}",
            percent(r['busy']), percent(r['steal']), percent(r['iowait']), f"{r['memory']:.0f} MiB",
            (', '.join(r['problems']) or 'OK') + (' (2nd try)' if r.get('retried') else '')]) + ' |')
    lines += ['', '| Cores used | ' + ' | '.join(SERVICES) + ' |', '| ---: ' * (len(SERVICES) + 1) + '|']
    for r in sorted(results, key=lambda r: r['members']):
        lines.append(f"| {number(r['members'])} members | " + ' | '.join(f"{r['cpu'].get(s, 0):.2f}" for s in SERVICES) + ' |')
    lines += ['', f'Model: {PEERS_PER_MEMBER} torrents per member announced every {INTERVAL_S // 60} minutes, '
              f'{100 // MEMBERS_PER_TAB}% of members browsing at peak. '
              f'Targets: page p95 under {PAGE_P95_MS} ms, announce p95 under {ANNOUNCE_P95_MS} ms, under 1% errors.']
    return '\n'.join(lines)


# ---------------------------------------------------------------------------
# Host readings
# ---------------------------------------------------------------------------
def host_cpu():
    with open('/proc/stat') as f:
        values = [int(v) for v in f.readline().split()[1:9]]
    idle, iowait, steal = values[3], values[4], values[7]
    total = sum(values)
    return {'total': total, 'busy': total - idle - iowait - steal, 'steal': steal, 'iowait': iowait}


def cpu_count():
    return len(os.sched_getaffinity(0))


def meminfo(key):
    with open('/proc/meminfo') as f:
        for line in f:
            if line.startswith(key + ':'):
                return int(line.split()[1]) // 1024
    return 0


class Cgroup:
    """CPU and memory of a container, read from the kernel (cgroup v2)."""

    def __init__(self, container):
        pid = docker('inspect', '--format', '{{.State.Pid}}', container)
        with open(f'/proc/{pid}/cgroup') as f:
            path = next(line.strip().split('::', 1)[1] for line in f if line.startswith('0::'))
        self.path = '/sys/fs/cgroup' + path

    def field(self, name, key):
        try:
            with open(f'{self.path}/{name}') as f:
                return next((int(line.split()[1]) for line in f if line.startswith(key + ' ')), 0)
        except OSError:
            return None  # the container stopped

    def cpu(self):
        return self.field('cpu.stat', 'usage_usec')

    def oom_kills(self):
        return self.field('memory.events', 'oom_kill') or 0

    def memory(self):
        try:
            with open(f'{self.path}/memory.current') as f:
                return (int(f.read()) - (self.field('memory.stat', 'inactive_file') or 0)) / 1048576
        except OSError:
            return 0


def git(*args):
    result = subprocess.run(['git', '-c', 'safe.directory=*', '-C', ROOT, *args], capture_output=True, text=True)
    return result.stdout.strip() if result.returncode == 0 else ''


def source_version():
    with open(f'{ROOT}/package.json') as f:
        return json.load(f)['version']


def describe_host(app_source):
    cpu = ''
    with open('/proc/cpuinfo') as f:
        for line in f:
            if line.lower().startswith('model name'):
                cpu = line.split(':', 1)[1].strip()
                break
    system = 'Linux'
    with open('/etc/os-release') as f:
        for line in f:
            if line.startswith('PRETTY_NAME='):
                system = line.split('=', 1)[1].strip().strip('"')
    virtual = 'unknown'
    if shutil.which('systemd-detect-virt'):
        virtual = subprocess.run(['systemd-detect-virt'], capture_output=True, text=True).stdout.strip() or 'unknown'
    disk = shutil.disk_usage(docker_root())
    commit = git('rev-parse', '--short', 'HEAD') or 'unknown commit'
    if git('status', '--porcelain', '--untracked-files=no'):
        commit += ', modified'
    others = len(docker('ps', '-q').split())
    if not cpu and shutil.which('lscpu'):  # ARM: the kernel gives numbers only
        names = re.findall(r'^Model name:\s*(\S.*)$', subprocess.run(['lscpu'], capture_output=True, text=True, env={**os.environ, 'LC_ALL': 'C'}).stdout, re.M)
        cpu = names[0] if names and names[0] != '-' else ''
    rows = [
        ('Trackarr', f'{source_version()} ({commit}, {app_source})'),
        ('CPU', f"{cpu_count()} x {cpu or 'unknown model'} ({platform.machine()})"),
        ('Virtualization', virtual),
        ('RAM', f"{meminfo('MemTotal'):,} MiB, swap {meminfo('SwapTotal'):,} MiB"),
        ('Disk', f'{disk.total / 1e9:.0f} GB, {disk.free / 1e9:.0f} GB free'),
        ('System', f'{system}, kernel {platform.release()}'),
        ('Docker', docker('version', '--format', '{{.Server.Version}}')),
        ('Other containers running', str(others)),
    ]
    return [(name, value.replace('|', '/')) for name, value in rows]


# ---------------------------------------------------------------------------
# Docker
# ---------------------------------------------------------------------------
class Failure(Exception):
    pass


def docker(*args, check=True, **options):
    result = subprocess.run(['docker', *args], capture_output=True, text=True, **options)
    if check and result.returncode:
        raise Failure(f"docker {args[0]} failed:\n{result.stderr.strip()[-1500:]}")
    return result.stdout.strip()


def docker_root():
    path = docker('info', '--format', '{{.DockerRootDir}}')
    return path if os.path.exists(path) else '/'


def say(text=''):
    try:
        print(text, flush=True)
    except OSError:
        pass  # the terminal is gone (SSH closed): the cleanup must still run


def test_caddyfile():
    """The production Caddyfile with one address per simulated member.

    The app blocks an address that sends too many requests, and the generator
    is one machine. Never for a real site: visitors could choose their address.
    """
    with open(f'{ROOT}/docker/caddy/Caddyfile') as f:
        text, changed = re.subn(r'(header_up X-(?:Real-IP|Forwarded-For)) \{remote_host\}',
                                r'\1 {http.request.header.X-Test-Client}', f.read())
    if changed != 4:
        raise Failure('docker/caddy/Caddyfile changed: update test_caddyfile() in tests/load/capacity.py')
    return text


class Stack:
    def __init__(self, work):
        self.work = work
        self.out = os.path.join(work, 'out')
        os.mkdir(self.out)
        self.ids = {}
        self.groups = {}
        self.app_image = self.tracker_image = ''
        with open(f'{work}/Caddyfile', 'w') as f:
            f.write(test_caddyfile())

    def write_env(self):
        # A file of its own: Compose would otherwise read the .env of the install
        values = {
            'DOMAIN': 'trackarr.localhost', 'TRACKER_DOMAIN': 'announce.trackarr.localhost',
            'MONITORING_DOMAIN': 'monitoring.trackarr.localhost',
            'TRACKER_HTTP_URL': 'https://announce.trackarr.localhost/announce',
            'DB_USER': 'tracker', 'DB_NAME': 'trackarr', 'PG_SUPERUSER': 'trackarr_admin',
            **{name: secrets.token_hex(32) for name in (
                'DB_PASSWORD', 'PG_SUPERUSER_PASSWORD', 'REDIS_PASSWORD', 'NUXT_SESSION_SECRET',
                'IP_HASH_SECRET', 'TRACKER_INTERNAL_TOKEN')},
            'CAPACITY_CADDYFILE': f'{self.work}/Caddyfile',
            'CAPACITY_APP_IMAGE': self.app_image, 'CAPACITY_TRACKER_IMAGE': self.tracker_image,
        }
        with open(f'{self.work}/env', 'w') as f:
            f.writelines(f'{name}={value}\n' for name, value in values.items())

    def compose(self, *args, quiet=True):
        # Nothing from the caller's environment may override the test values
        env = {k: v for k, v in os.environ.items() if k in ('PATH', 'HOME', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG')}
        command = ['docker', 'compose', '-p', PROJECT, '--project-directory', ROOT, '--env-file', f'{self.work}/env',
                   '-f', f'{ROOT}/docker-compose.prod.yml', '-f', f'{HERE}/capacity.yml', *args]
        result = subprocess.run(command, env=env, capture_output=quiet, text=True)
        if result.returncode:
            detail = (result.stderr or '').strip()[-2000:]
            raise Failure(f'docker compose {args[0]} failed\n{detail}')
        return (result.stdout or '').strip()

    def choose_images(self, rebuild):
        """Reuse the images of an install of the same version, else build ours."""
        installed = docker('run', '--rm', '--network', 'none', '--entrypoint', 'cat', 'trackarr:latest', '/app/package.json', check=False) \
            if docker('image', 'ls', '-q', 'trackarr:latest') else ''
        tracker = docker('image', 'ls', '-q', 'trackarr-tracker:latest')
        same = bool(installed and tracker) and json.loads(installed).get('version') == source_version()
        if same and not rebuild:
            self.app_image, self.tracker_image = 'trackarr:latest', 'trackarr-tracker:latest'
            self.write_env()
            say('  Using the Trackarr images already on this server')
            return 'installed images'
        # Never trackarr:latest: a real install would start on it at its next restart
        self.app_image, self.tracker_image = f'{PROJECT}-app', f'{PROJECT}-tracker'
        self.write_env()
        say('  Building Trackarr (5 to 15 minutes the first time)')
        self.compose('build', 'app', 'tracker', quiet=False)
        return 'built from source'

    def start(self):
        self.compose('up', '-d', '--no-build', '--wait', '--wait-timeout', '420', *SERVICES)
        for service in SERVICES:
            self.ids[service] = self.compose('ps', '-q', service)
            self.groups[service] = Cgroup(self.ids[service])
        # Caddy checks the app every 30 seconds
        deadline = time.time() + 120
        while time.time() < deadline:
            if '"' in docker('exec', self.ids['caddy'], 'wget', '-qO-', '--no-check-certificate',
                             'https://trackarr.localhost/api/health', check=False):
                return
            time.sleep(3)
        raise Failure('Trackarr did not answer through Caddy')

    def seed(self, low, high, creds):
        with open(f'{HERE}/seed.sql') as sql:
            docker('exec', '-i', '-e', f'LO={low}', '-e', f'HI={high}', '-e', f"SALT={creds['salt']}", '-e', f"STORED={creds['stored']}",
                   self.ids['postgres'], 'sh', '-c',
                   'PGPASSWORD=$POSTGRES_PASSWORD psql -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" '
                   '-v lo="$LO" -v hi="$HI" -v salt="$SALT" -v stored="$STORED"', stdin=sql)

    def forget_limits(self):
        docker('exec', self.ids['redis'], 'sh', '-c',
               'for p in "*ddos:*" "*ratelimit:*"; do redis-cli --scan --pattern "$p" | xargs -r redis-cli del >/dev/null; done')

    def k6(self, name, script, **env):
        address = docker('inspect', '--format', f'{{{{(index .NetworkSettings.Networks "{PROJECT}_trackarr-public").IPAddress}}}}', self.ids['caddy'])
        command = ['docker', 'run', '--rm', '--name', name, '--user', 'root', '--network', f'{PROJECT}_trackarr-public',
                   '--ulimit', 'nofile=65536:65536', '--sysctl', 'net.ipv4.ip_local_port_range=1024 65535',
                   '-v', f'{HERE}/k6:/scripts:ro', '-v', f'{self.out}:/out', '-e', f'CADDY_IP={address}']
        for key, value in env.items():
            command += ['-e', f'{key}={value}']
        log = open(f'{self.out}/{name}.log', 'w')
        return subprocess.Popen([*command, K6_IMAGE, 'run', '--quiet', '--no-usage-report', f'/scripts/{script}'],
                                stdout=log, stderr=subprocess.STDOUT)

    def populate(self, members):
        """Exactly the peers of this size, in a new tracker.

        The swarm of a peer depends on the number of torrents, and peers stay
        30 minutes: those of the previous size would be counted on top.
        """
        self.compose('rm', '--stop', '--force', 'tracker')
        docker('volume', 'rm', f'{PROJECT}_tracker_data')  # the saved swarms
        self.compose('up', '-d', '--no-build', '--no-deps', '--wait', '--wait-timeout', '120', 'tracker')
        self.ids['tracker'] = self.compose('ps', '-q', 'tracker')
        self.groups['tracker'] = Cgroup(self.ids['tracker'])
        self.forget_limits()
        self.k6(K6_ANNOUNCE, 'announce.js', MODE='populate', VUS=30, USERS=members, TORRENTS=members * 2).wait()
        with open(f'{self.out}/{K6_ANNOUNCE}.log') as f:
            log = f.read()
        ok = re.search(r'announce_ok ([0-9.]+)%', log)
        if not ok or float(ok.group(1)) < 99:
            raise Failure(f'Peers could not be added to the tracker:\n{log[-800:]}')

    def stopped(self, kills):
        down = []
        for service, container in self.ids.items():
            running = docker('inspect', '--format', '{{.State.Running}}', container, check=False) == 'true'
            if not running or self.groups[service].oom_kills() > kills[service]:
                down.append(service)
        return down

    def measure(self, members, creds, hold=HOLD_S, torrents=None):
        load = load_for(members)
        warmup = load['ramp'] + SETTLE_S
        duration = warmup + hold
        for name in ('web', 'announce'):
            if os.path.exists(f'{self.out}/{name}.json'):
                os.remove(f'{self.out}/{name}.json')
        self.forget_limits()
        kills = {s: g.oom_kills() for s, g in self.groups.items()}
        common = {'USERS': members, 'TORRENTS': torrents or members * 2, 'WARMUP': warmup, 'DURATION': f'{duration}s'}
        started = time.time()
        runs = [
            self.k6(K6_WEB, 'load.js', **common, OUT='/out/web.json', VERIFIER=creds['verifier'], WEB_VUS=load['tabs'],
                    WEB_RAMP=f"{load['ramp']}s", LOGIN_PER_MIN=load['logins_per_min'], TORZNAB_PER_MIN=load['torznab_per_min']),
            # One new HTTPS connection per announce, as BitTorrent clients do
            self.k6(K6_ANNOUNCE, 'announce.js', **common, OUT='/out/announce.json', MODE='steady', RATE=load['announces'], SPREAD=1),
        ]
        time.sleep(max(0, started + warmup + 3 - time.time()))
        generators = [Cgroup(name) for name, run in zip((K6_WEB, K6_ANNOUNCE), runs) if run.poll() is None]
        groups = {**self.groups, **{f'k6-{i}': g for i, g in enumerate(generators)}}
        before, host_before, t0 = {n: g.cpu() for n, g in groups.items()}, host_cpu(), time.time()
        after, memory = dict(before), 0
        while time.time() < started + duration - 1:
            time.sleep(2)
            memory = max(memory, sum(g.memory() for g in self.groups.values()))
            for name, group in groups.items():
                value = group.cpu()
                if value is not None:
                    after[name] = value
        host_after, elapsed = host_cpu(), max(1, time.time() - t0)
        for run in runs:
            try:
                run.wait(timeout=90)
            except subprocess.TimeoutExpired:
                docker('rm', '-f', K6_WEB, K6_ANNOUNCE, check=False)
        used = {n: ((after[n] or 0) - (before[n] or 0)) / 1e6 / elapsed for n in groups}
        total = max(1, host_after['total'] - host_before['total'])
        tier = {
            'members': members, **load, **self.latencies(),
            'cpu': {s: used[s] for s in SERVICES},
            'generator_cpu': sum(v for n, v in used.items() if n.startswith('k6-')),
            **{k: (host_after[k] - host_before[k]) / total for k in ('busy', 'steal', 'iowait')},
            'memory': memory, 'stopped': self.stopped(kills),
        }
        tier['problems'] = problems_of(tier)
        return tier

    def latencies(self):
        def read(name):
            try:
                with open(f'{self.out}/{name}.json') as f:
                    return json.load(f)
            except (OSError, ValueError):
                return {}
        web, announce = read('web'), read('announce')

        def p95(metric):
            return metric.get('p(95)') if metric and metric.get('count') else None

        rates = [web.get('web_ok'), web.get('login_ok'), web.get('torznab_ok'), announce.get('announce_ok')]
        # Both over the whole run: k6 does not date the starts it missed
        sent, dropped = announce.get('requests', 0), announce.get('dropped', 0)
        return {
            'page_p95': p95(web.get('web_page_ms')), 'login_p95': p95(web.get('login_total')),
            'announce_p95': p95(announce.get('announce_total_ms')),
            # The worst of pages, sign-ins, Torznab and announces
            'errors': max((1 - r['rate'] for r in rates if r and r.get('passes', 0) + r.get('fails', 0)), default=0),
            'missed': dropped / (dropped + sent) if dropped + sent else 0,
        }

    def remove(self):
        docker('rm', '-f', K6_WEB, K6_ANNOUNCE, check=False)
        if os.path.exists(f'{self.work}/env'):
            try:
                self.compose('down', '-v', '--remove-orphans', '--timeout', '5')
            except Failure as error:
                raise Failure(f'{error}\nPart of the Compose project {PROJECT} is still there (its settings: {self.work}).\n'
                              'Running this test again removes it.')


# ---------------------------------------------------------------------------
# Run
# ---------------------------------------------------------------------------
def lock():
    """One test at a time: they share the Compose project. Freed on exit."""
    held = socket.socket(socket.AF_UNIX)
    try:
        held.bind(f'\0{PROJECT}')
    except OSError:
        raise Failure('Another capacity test is running on this server.')
    return held


def remove_download():
    if os.environ.get('CAPACITY_DOWNLOAD') == ROOT:
        shutil.rmtree(ROOT, ignore_errors=True)


def confirm(question):
    try:
        with open('/dev/tty', 'r+') as tty:
            tty.write(f'{question} [y/N] ')
            tty.flush()
            return tty.readline().strip().lower() in ('y', 'yes')
    except OSError:
        raise Failure('No terminal to ask for confirmation: pass --yes')


def check_host(options):
    if not os.path.exists('/sys/fs/cgroup/cgroup.controllers'):
        raise Failure('This test needs cgroup v2 (Debian 11, Ubuntu 22.04 or later).')
    docker('info')
    version = [int(n) for n in re.findall(r'\d+', docker('compose', 'version', '--short'))[:3]]
    if version < [2, 24, 4]:
        raise Failure('This test needs Docker Compose 2.24.4 or later.')
    running = docker('ps', '--format', '{{.Names}}').split()
    if shutil.disk_usage(docker_root()).free < 10e9:
        raise Failure('This test needs 10 GB of free disk space.')
    if meminfo('MemTotal') + meminfo('SwapTotal') < 3500:
        say('Warning: under 4 GB of RAM and swap together, building Trackarr may run out of memory.')
    if 'trackarr-app' in running:
        say('Warning: a Trackarr site runs on this server. Its data is not touched, but it WILL be')
        say('slow or unreachable during the test, and the result will be too low.')
        if options.yes and not options.beside_live_site:
            raise Failure('Add --beside-live-site to accept that.')
    elif running:
        say(f'Note: {len(running)} other containers run on this server. They will be slowed down, and lower the result.')


def main():
    # A kill, a closed SSH session: the cleanups still run
    for name in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(name, lambda *_: sys.exit(130))
    atexit.register(remove_download)
    parser = argparse.ArgumentParser(prog='capacity-test.sh', description='Estimate how many Trackarr members this server can hold.')
    parser.add_argument('--yes', action='store_true', help='do not ask for confirmation')
    parser.add_argument('--max-members', type=int, default=64000, metavar='N', help='stop at this size (default: 64000)')
    parser.add_argument('--rebuild', action='store_true', help='build Trackarr from this checkout even if it is installed')
    parser.add_argument('--beside-live-site', action='store_true', help='with --yes: accept to slow down the Trackarr site of this server')
    options = parser.parse_args()
    if options.max_members < SMALLEST_TIER:
        parser.error(f'--max-members must be at least {SMALLEST_TIER}')

    say('Trackarr capacity test')
    say('It starts a throwaway Trackarr, separate from any install, loads it until it slows down,')
    say('then removes it. Expect 15 to 40 minutes with every CPU busy. Use tmux or screen over SSH.')
    say('Nothing is sent anywhere: you decide whether to share the report.')
    say()
    held = lock()  # noqa: F841 (kept until exit)
    check_host(options)
    if not options.yes and not confirm('Start?'):
        return 1

    work = tempfile.mkdtemp(prefix='trackarr-capacity-')
    stack = None
    results = []
    cores = cpu_count()
    try:
        stack = Stack(work)
        say('\n1/3 Preparing')
        source = stack.choose_images(options.rebuild)
        host = describe_host(source)
        docker('pull', '-q', K6_IMAGE)
        stack.compose('down', '-v', '--remove-orphans')  # left by an interrupted run
        say('  Starting the throwaway stack')
        stack.start()
        creds = json.loads(subprocess.check_output([sys.executable, f'{HERE}/creds.py', f'{work}/creds.json']))

        say('\n2/3 Measuring')
        seeded = 0
        while (members := next_tier(results, options.max_members)) is not None:
            if members > seeded:
                stack.seed(seeded + 1, members, creds)
                seeded = members
            stack.populate(members)
            if not results:
                say('  Warm-up')
                stack.measure(members // 2, creds, hold=30, torrents=members * 2)
            tier = stack.measure(members, creds)
            if tier['problems'] and bottleneck(tier, cores) == UNEXPLAINED:
                # A passing hiccup (neighbour, disk, checkpoint) is not the limit
                say(f"  {number(members):>7} members: {', '.join(tier['problems'])} without a busy CPU, trying again")
                tier = {**stack.measure(members, creds), 'retried': True}
            results.append(tier)
            pages = 'no data' if tier['page_p95'] is None else f"pages {tier['page_p95']:.0f} ms"
            say(f"  {number(members):>7} members, {number(tier['tabs']):>5} tabs, {number(tier['announces']):>5} announces/s: "
                f"{pages}, CPU {tier['busy'] * 100:.0f}%  {', '.join(tier['problems']) or 'OK'}")
            if tier['stopped']:
                break  # nothing left to load
    finally:
        # A second Ctrl+C must not leave the stack behind
        for name in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
            signal.signal(name, signal.SIG_IGN)
        say('\n3/3 Removing the throwaway stack')
        if stack:
            stack.remove()
        shutil.rmtree(work, ignore_errors=True)

    text = report(host, results, cores)
    path = os.path.abspath(f"trackarr-capacity-{time.strftime('%Y%m%d-%H%M%S')}.md")
    with open(path, 'w') as f:
        f.write(text + '\n')
    passed = [r for r in results if not r['problems']]
    say('\n' + '=' * 72)
    if passed:
        best = max(passed, key=lambda r: r['members'])
        size = estimate(best, cores)
        how = 'about' if len(passed) < len(results) else 'at least'
        say(f'  In theory, this server can host {how} {number(size)} members:')
        say(f'  {number(size // MEMBERS_PER_TAB)} browsing at the same time, {number(size * PEERS_PER_MEMBER)} torrents seeded or downloaded.')
        say(f"  Measured, with the load generator on the same server: {number(best['members'])} members.")
    else:
        say(f"  This server did not hold {number(min(r['members'] for r in results))} members.")
    say('  Your members may be more or less active than the model: keep a margin.')
    say('=' * 72)
    say('\nPlease share this result, it helps everyone pick a server:')
    say(f'  {ISSUE_URL}')
    say('\nCopy everything between the two lines into the issue:')
    say('-' * 72)
    say(text)
    say('-' * 72)
    say(f'Also saved in {path}')
    if stack.app_image.startswith(PROJECT):
        say(f'Images and build cache kept for a next run. To delete the images: docker image rm {stack.app_image} {stack.tracker_image}')
        say('To free the build cache of the whole server, other projects included: docker builder prune')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Failure as error:
        say(f'\nStopped: {error}')
        sys.exit(1)
    except KeyboardInterrupt:
        say('\nInterrupted.')
        sys.exit(130)
