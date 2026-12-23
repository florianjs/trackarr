#!/usr/bin/env bash
# How many members can this server hold? Loads a throwaway Trackarr, separate
# from any install, until it slows down, then prints an estimate and a report.
#
#   sudo ./scripts/capacity-test.sh            from a Trackarr folder
#   sudo bash capacity-test.sh                 alone: downloads Trackarr first
#
# Options: --help
set -euo pipefail

REPOSITORY=https://github.com/florianjs/trackarr.git

die() { echo "Error: $*" >&2; exit 1; }

[[ $(uname -s) == Linux ]] || die "this test runs on the Linux server you want to measure"
command -v python3 >/dev/null || die "python3 is missing (apt install python3)"
command -v docker >/dev/null || die "Docker is missing: https://docs.docker.com/engine/install/"
docker info >/dev/null 2>&1 || die "Docker is not running, or this user cannot use it (try sudo)"

here=$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)
root=$(dirname "$here")
if [[ ! -f $root/tests/load/capacity.py || ! -f $root/docker-compose.prod.yml ]]; then
    command -v git >/dev/null || die "git is missing (apt install git)"
    root=$(mktemp -d -t trackarr-source-XXXXXX)
    trap 'rm -rf "$root"' EXIT
    # Python removes it once done: its cleanup needs the Compose files
    export CAPACITY_DOWNLOAD=$root
    echo "Downloading Trackarr"
    git clone --quiet --depth 1 "$REPOSITORY" "$root"
fi

# exec: Ctrl+C, a hangup or a kill reach Python directly, which cleans up
exec python3 "$root/tests/load/capacity.py" "$@"
