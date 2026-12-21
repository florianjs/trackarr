#!/usr/bin/env bash
# Read-only report for a trusted Trackarr checkout. Only emit fixed labels,
# validated versions, counters and known states. Never dump a failing command.
set +x
set -u -o pipefail
export LC_ALL=C
exec 2>/dev/null
unset DOCKER_CONTEXT DOCKER_HOST

case ${1:-} in
    --help|-h) echo 'From the Trackarr directory, run bash scripts/diagnose.sh [--check-main]'; exit 0 ;;
    --check-main|'') ;;
    *) echo 'Unknown option. Use --help.'; exit 2 ;;
esac
if [[ ! -f docker-compose.prod.yml || ! -f package.json ]]; then
    echo 'Start in the Trackarr directory containing docker-compose.prod.yml and package.json.'
    exit 2
fi

# Bound unavailable daemons. GNU timeout is available on Linux install hosts.
probe() {
    if command -v timeout >/dev/null; then timeout 8 "$@"; else "$@"; fi
}

version() {
    local value
    value=$(sed -nE 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"([0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4})"[[:space:]]*,?[[:space:]]*$/\1/p')
    if [[ $value =~ ^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$ ]]; then echo "$value"; else echo unknown; fi
}

git_read() {
    GIT_NO_LAZY_FETCH=1 GIT_TERMINAL_PROMPT=0 probe git --no-optional-locks \
        -c core.fsmonitor=false -c core.quotePath=true -c color.ui=false "$@"
}

checkout() {
    local branch origin changes incoming counts ahead behind overlap
    if [[ ! -d .git && ! -f .git ]]; then
        echo 'Git metadata missing. This copy cannot be updated with git pull.'
        return
    fi
    if ! git_read rev-parse --verify HEAD >/dev/null; then
        echo 'Git unavailable. Check Git installation, checkout ownership and permissions.'
        return
    fi
    branch=$(git_read symbolic-ref -q HEAD)
    case "$branch" in
        refs/heads/main) echo 'Branch main' ;;
        '') echo 'Detached checkout. Review your release or rollback before updating.' ;;
        *) echo 'Branch other than main. Check your update target.' ;;
    esac
    origin=$(git_read config --get remote.origin.url)
    case "${origin%.git}" in
        https://github.com/florianjs/trackarr|git@github.com:florianjs/trackarr|ssh://git@github.com/florianjs/trackarr)
            echo 'Origin matches official repository' ;;
        '') echo 'No origin configured' ;;
        *) echo 'Custom origin. Verify it points to the intended repository.' ;;
    esac
    # Keep path names private. Git quotes embedded newlines identically in
    # both listings. Include staged and unstaged edits but ignore untracked files.
    if changes=$(git_read status --porcelain=v1 --no-renames --untracked-files=no | cut -c4- | sort -u); then
        if [[ -n $changes ]]; then
            echo "Modified tracked files $(wc -l <<< "$changes" | tr -d ' ')"
            echo 'Review git status locally. Preserve local changes before updating.'
        else
            echo 'Tracked files clean'
        fi
    else
        changes=''
        echo 'Tracked changes unknown'
    fi
    if ! counts=$(git_read rev-list --left-right --count HEAD...refs/remotes/origin/main); then
        echo 'Cached origin/main unavailable. Cannot compare revisions.'
        return
    fi
    read -r ahead behind <<< "$counts"
    [[ $ahead =~ ^[0-9]+$ && $behind =~ ^[0-9]+$ ]] || return
    echo "Cached origin/main (no fetch) — ahead $ahead, behind $behind"
    if [[ $behind != 0 ]]; then
        echo 'Checkout is behind. Running the installer in place reuses local files.'
        if [[ $ahead != 0 ]]; then
            echo 'History diverged. Review local commits before updating.'
        elif [[ -n $changes ]] && incoming=$(git_read diff --no-ext-diff --no-textconv --no-renames --name-only HEAD refs/remotes/origin/main | sort -u); then
            overlap=$(comm -12 <(printf '%s\n' "$changes") <(printf '%s\n' "$incoming") | wc -l | tr -d ' ')
            if [[ $overlap =~ ^[1-9][0-9]*$ ]]; then
                echo "Possible update blocker — $overlap modified file(s) also changed upstream."
            fi
        fi
    fi
}

# Standard production deployment only. Ignore remote Docker contexts.
engine() {
    probe docker --host unix:///var/run/docker.sock "$@"
}

services() {
    local engine_version compose name state health restarts oom extra running image latest
    if ! engine_version=$(engine version --format '{{.Server.Version}}'); then
        echo 'Local Docker unavailable. Check daemon status and socket permissions.'
        return
    fi
    if [[ $engine_version =~ ^([0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}) ]]; then
        echo "Docker Engine ${BASH_REMATCH[1]}"
    fi
    compose=$(engine compose version --short)
    if [[ $compose =~ ^v?([0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}) ]]; then
        echo "Docker Compose ${BASH_REMATCH[1]}"
    else
        echo 'Docker Compose version unknown'
    fi
    for name in app tracker caddy db pgbouncer redis beszel; do
        if ! state=$(engine inspect --type container --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} {{.RestartCount}} {{.State.OOMKilled}}' "trackarr-$name"); then
            echo "$name — missing or inaccessible"
            continue
        fi
        read -r state health restarts oom extra <<< "$state"
        case "$state" in running|restarting|created|paused|removing|exited|dead) ;; *) state=unknown ;; esac
        case "$health" in healthy|unhealthy|starting|none) ;; *) health=unknown ;; esac
        [[ $restarts =~ ^[0-9]{1,9}$ ]] || restarts=unknown
        case "$oom" in true|false) ;; *) oom=unknown ;; esac
        echo "$name — $state, health $health, restarts $restarts, OOM killed $oom"
    done
    running=$(engine exec trackarr-app cat /app/package.json | version) || running=unknown
    echo "Running app version $running"
    if [[ $running != unknown && $source_version != unknown && $running != "$source_version" ]]; then
        echo 'Checkout and running app differ. Check the build and container recreation.'
    fi
    image=$(engine inspect --type container --format '{{.Image}}' trackarr-app)
    latest=$(engine image inspect --format '{{.Id}}' trackarr:latest)
    if [[ -n $image && -n $latest && $image != "$latest" ]]; then
        echo 'The app container uses a different image from the local trackarr:latest tag.'
    fi
}

echo '--- Trackarr diagnostic v1 ---'
source_version=$(version < package.json) || source_version=unknown
echo "Checkout version $source_version"
if [[ -f .env ]]; then echo 'Environment file present'; else echo 'Environment file missing'; fi
checkout
if [[ ${1:-} == --check-main ]]; then
    remote=$(curl -q -fsS --max-time 8 https://raw.githubusercontent.com/florianjs/trackarr/main/package.json | version) || remote=unknown
    echo "Official main package version $remote"
    if [[ $remote != unknown && $source_version != unknown && $remote != "$source_version" ]]; then
        echo 'Local version differs from official main. Verify your checkout before rebuilding.'
    fi
fi
echo '--- Services ---'
services
echo '--- Host ---'
case "$(uname -s)" in
    Linux)
        os=$(sed -nE 's/^ID="?([a-z]+)"?$/\1/p' /etc/os-release)
        case "$os" in ubuntu|debian|fedora|centos|rocky|almalinux|rhel|alpine|arch) echo "Linux ($os)" ;; *) echo Linux ;; esac
        ;;
    Darwin) echo macOS ;;
    *) echo 'OS unknown' ;;
esac
case "$(uname -m)" in
    x86_64|amd64) echo 'Architecture x86_64' ;;
    aarch64|arm64) echo 'Architecture arm64' ;;
    *) echo 'Other architecture' ;;
esac
cores=$(getconf _NPROCESSORS_ONLN)
if [[ $cores =~ ^[0-9]{1,5}$ ]]; then echo "Logical CPUs $cores"; fi
if [[ -r /proc/meminfo ]]; then
    awk '/^(MemTotal|MemAvailable|SwapFree):/ && $2 ~ /^[0-9]+$/ {printf "%s %d MiB\n", $1, $2/1024}' /proc/meminfo
fi
for storage in checkout docker; do
    path=.
    [[ $storage == docker ]] && path=/var/lib/docker
    available=$(df -Pk "$path" | awk 'END {if ($4 ~ /^[0-9]+$/) printf "%d", $4/1024}')
    if [[ $available =~ ^[0-9]+$ ]]; then echo "$storage disk free $available MiB"; else echo "$storage disk free unknown"; fi
done
for unit in trackarr.service trackarr-backup.timer trackarr-update.path; do
    status=$(probe systemctl is-active "$unit")
    case "$status" in active|inactive|failed|activating|deactivating) ;; *) status=unknown ;; esac
    echo "$unit $status"
done
backups=/var/backups/trackarr
if [[ ! -r $backups || ! -x $backups ]]; then
    echo 'Default backup directory missing or inaccessible'
elif recent=$(find "$backups" -maxdepth 1 -type f -size +0c -mtime -2 \( -name 'trackarr-db-*.sql.gz' -o -name 'trackarr-db-*.sql.gz.age' \) -print -quit); then
    if [[ -n $recent ]]; then echo 'Database dump found in default directory within 48h (unverified)'
    else echo 'No database dump found in default directory within 48h'; fi
else
    echo 'Backup status unknown'
fi
echo '--- End Trackarr diagnostic ---'
