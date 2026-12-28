#!/bin/bash
# =============================================================================
# Trackarr - Roll back to an earlier release
# =============================================================================
# Puts this server back on an earlier release when an update goes wrong.
# install.sh keeps the images of the last versions that worked: going back to
# one of them takes seconds. Any other release is built again from its git tag.
#
# Usage:
#   sudo ./scripts/rollback.sh --list
#       The version running now, the releases to go back to, the backups.
#
#   sudo ./scripts/rollback.sh VERSION [options]
#       Go back to VERSION (e.g. v1.6.0). Nothing running is touched until the
#       images of that version are ready.
#
#   sudo ./scripts/rollback.sh --save
#       Keep the version running now, and dump the database if the code was
#       already updated. install.sh does it; run it yourself before updating
#       by hand.
#
# Options, when the database changed between the two versions (the script says
# so and stops until one of them is given):
#   --backup FILE      restore this backup, made while VERSION was running.
#                      Everything written since is lost
#   --identity FILE    age private key, for an encrypted (.age) backup
#   --keep-database    keep the current data. An older version may delete
#                      unknown columns. Missing or changed federation SQL blocks it.
#
# Other options:
#   --rebuild          build the images again even if they were kept
#   --yes              no confirmation question
# =============================================================================

set -euo pipefail
umask 022

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
COMPOSE_FILE="docker-compose.prod.yml"
COMPOSE=(docker compose -f "$COMPOSE_FILE")
# First release that can restore a backup (scripts/restore.sh)
MIN_VERSION="v1.5.0"
# Versions whose images are kept (about 1 GB each, less what they share)
KEEP_VERSIONS=2
# From this release on, the database only gains tables and columns that older
# versions ignore: they can run on it as it is
IGNORES_NEWER_SCHEMA="v2.5.5"
# What the app applies to the database when it starts
SCHEMA_PATHS=(server/db/schema.ts server/db/migrations)

if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
    RED='\033[0;31m'
    GREEN='\033[0;32m'
    YELLOW='\033[1;33m'
    CYAN='\033[0;36m'
    DIM='\033[2m'
    BOLD='\033[1m'
    NC='\033[0m'
else
    RED='' GREEN='' YELLOW='' CYAN='' DIM='' BOLD='' NC=''
fi

log_info() { echo -e "  ${DIM}•${NC} $1"; }
log_success() { echo -e "  ${GREEN}✓${NC} $1"; }
log_warn() { echo -e "  ${YELLOW}!${NC} $1" >&2; }
log_error() { echo -e "  ${RED}✗${NC} $1" >&2; }
die() {
    log_error "$1"
    exit 1
}

# =============================================================================
# VERSIONS
# =============================================================================

# "1.6.0" or "v1.6.0" -> "v1.6.0"; anything else is refused
normalize_version() {
    local version="v${1#v}"
    [[ $version =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || return 1
    echo "$version"
}

# version_lt A B: A is older than B
version_lt() {
    [[ $1 != "$2" && $(printf '%s\n%s\n' "$1" "$2" | sort -V | head -n 1) == "$1" ]]
}

# The version field of a package.json on standard input
package_version() {
    sed -n 's/^  "version": "\([0-9][0-9.]*\)".*/v\1/p' | head -n 1
}

# Versions on standard input -> the ones to delete: all but the newest
# KEEP_VERSIONS, never one given as an argument
versions_to_prune() {
    local version
    sort -rV | tail -n "+$((KEEP_VERSIONS + 1))" | while read -r version; do
        [[ " $* " == *" $version "* ]] || echo "$version"
    done
}

# "git pull origin main", the update documented before, does not bring new tags
fetch_releases() {
    git fetch -q --tags origin 2> /dev/null || log_warn "GitHub cannot be reached: using the releases already here"
}

# schema_changed TARGET CURRENT: the database differs between TARGET and the
# code here, or between TARGET and the version running now (a failed update
# leaves the two apart). In doubt, it did change.
schema_changed() {
    ! git diff --quiet "$1" HEAD -- "${SCHEMA_PATHS[@]}" && return 0
    git rev-parse -q --verify "refs/tags/$2" > /dev/null || return 1
    ! git diff --quiet "$1" "$2" -- "${SCHEMA_PATHS[@]}"
}

# Old schema pushes may drop the journal, moderation decisions and consent
# records. Check the actual target tree, including staging builds that share
# a package version with the previous release.
loses_federation_schema() {
    local ref
    for ref in HEAD "refs/tags/$2"; do
        git rev-parse -q --verify "$ref^{commit}" >/dev/null || continue
        # A migration with the same filename may install different triggers.
        git diff --quiet --no-renames --diff-filter=DMT "$ref" "$1" -- \
            'server/db/migrations/*_federation*.sql' \
            'server/db/migrations/*_source_watch.sql' \
            server/db/migrations/federation-hooks.sql || return 0
    done
    return 1
}

# =============================================================================
# CONTAINERS AND IMAGES
# =============================================================================
container_image() { docker inspect --format '{{.Image}}' "$1" 2> /dev/null; }
image_id() { docker image inspect --format '{{.Id}}' "$1" 2> /dev/null; }
is_healthy() { [[ $(docker inspect --format '{{.State.Health.Status}}' "$1" 2> /dev/null) == healthy ]]; }
is_kept() { image_id "trackarr:$1" > /dev/null && image_id "trackarr-tracker:$1" > /dev/null; }
kept_versions() { docker image ls --format '{{.Tag}}' trackarr | grep -E '^v[0-9.]+$' | sort -rV || true; }

# Read in the image: the code next to this script may already be newer
running_version() {
    local image
    image=$(container_image trackarr-app) || return 1
    docker run --rm --network none --entrypoint cat "$image" /app/package.json 2> /dev/null | package_version
}

# Name the images running now after their version. Only a version that works
# is worth going back to.
keep_images() {
    local version=$1
    if ! is_healthy trackarr-app || ! is_healthy trackarr-tracker; then
        log_warn "$version is not healthy: its images are not kept for a rollback"
        return 0
    fi
    if docker tag "$(container_image trackarr-app)" "trackarr:$version" \
        && docker tag "$(container_image trackarr-tracker)" "trackarr-tracker:$version"; then
        log_success "Images of $version kept for a rollback"
    else
        log_warn "The images of $version could not be kept for a rollback"
    fi
}

# On updates only: a rollback under way may still need any of them
prune_images() {
    local old
    for old in $(kept_versions | versions_to_prune "$1"); do
        docker image rm "trackarr:$old" "trackarr-tracker:$old" > /dev/null 2>&1 || true
        log_info "Images of $old removed"
    done
}

backup_dir() {
    local dir=${BACKUP_DIR:-}
    [[ -n $dir ]] || dir=$(grep -m1 '^BACKUP_DIR=' "$PROJECT_DIR/.env" 2> /dev/null | cut -d= -f2- | tr -d "\"'" || true)
    echo "${dir:-/var/backups/trackarr}"
}

list_backups() {
    local file found=false
    while read -r file; do
        [[ -n $file ]] || continue
        found=true
        echo "      $file"
    done < <(find "$(backup_dir)" -maxdepth 1 -type f -name 'trackarr-db-*' ! -name '*.partial' 2> /dev/null | sort -r | head -n 5)
    [[ $found == true ]] || echo "      none in $(backup_dir)"
}

wait_until_healthy() {
    for _ in $(seq 1 90); do
        is_healthy trackarr-app && is_healthy trackarr-tracker && return 0
        sleep 2
    done
    return 1
}

# =============================================================================
# --save
# =============================================================================
save_current() {
    local running
    running=$(running_version) && [[ -n $running ]] || {
        log_info "Trackarr is not running here yet: nothing to keep"
        return 0
    }
    keep_images "$running"
    prune_images "$running"
    # Same version: settings changed, not the code
    [[ $(package_version < package.json) != "$running" ]] || return 0
    if bash "$SCRIPT_DIR/backup.sh" > /dev/null; then
        log_success "Database of $running saved in $(backup_dir)"
    else
        log_warn "The database could NOT be saved before this update (sudo ./scripts/backup.sh)"
    fi
}

# =============================================================================
# --list
# =============================================================================
show_list() {
    local running version note
    fetch_releases
    running=$(running_version) || running=""
    echo -e "  Running now: ${BOLD}${running:-nothing}${NC}"
    echo ""
    echo "  Releases to go back to:"
    for version in $(git tag --list 'v*' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -rV); do
        version_lt "$version" "$MIN_VERSION" && continue
        [[ -z $running ]] || version_lt "$version" "$running" || continue
        note="built again, 5-10 minutes"
        is_kept "$version" && note="images kept, immediate"
        schema_changed "$version" "${running:-$version}" && note="$note; the database changed since"
        echo "      $version  ($note)"
    done
    echo ""
    echo "  Newest database backups:"
    list_backups
    echo ""
}

# =============================================================================
# ROLLBACK
# =============================================================================
# Older builds still accept the legacy key. Refuse to start one while that
# access is disabled, including when a backup would restore a disabled policy.
supports_legacy_import_policy() {
    git cat-file -e "refs/tags/$1:server/utils/restLegacyImport.ts" 2> /dev/null
}

require_legacy_imports_enabled() {
    local legacy
    legacy=$("${COMPOSE[@]}" exec -T postgres sh -c \
        'PGPASSWORD="$POSTGRES_PASSWORD" exec psql -v ON_ERROR_STOP=1 -Atq -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<< "$1") \
        || die "Could not verify the current legacy import policy."
    [[ $legacy == t ]] || die "Legacy imports are disabled. Choose a rollback target that supports the legacy import policy."
}

# Until the new images are ready, any failure puts the code and the image
# names back as they were. The final legacy policy check runs with writers stopped.
ROLLBACK_STOPPED_FOR_POLICY=false
ROLLBACK_RUNNING_SERVICES=()
undo_preparation() {
    trap - EXIT
    local name restored=true
    git checkout -q "$ORIGINAL_REF" || {
        restored=false
        log_error "Could not go back to $ORIGINAL_REF: git checkout $ORIGINAL_REF"
    }
    for name in trackarr trackarr-tracker; do
        image_id "$name:$HOLD_TAG" > /dev/null || continue
        docker tag "$name:$HOLD_TAG" "$name:latest" || {
            restored=false
            log_error "Could not put $name:latest back"
        }
    done
    release_images
    if [[ $ROLLBACK_STOPPED_FOR_POLICY == true ]]; then
        if [[ $restored == true && ${ROLLBACK_RUNNING_SERVICES[0]+recorded} ]] &&
            "${COMPOSE[@]}" start "${ROLLBACK_RUNNING_SERVICES[@]}" > /dev/null 2>&1; then
            log_error "Rollback cancelled. Original containers started."
        else
            log_error "Rollback cancelled. Check the original release and service status before restarting."
        fi
    else
        log_error "Rollback cancelled: the version that was running still is"
    fi
}

# A second name for the current images: a build takes :latest away from them,
# and Docker may then delete an image left without a name
HOLD_TAG="before-rollback"
hold_images() {
    local name
    for name in trackarr trackarr-tracker; do
        image_id "$name:latest" > /dev/null || continue
        docker tag "$name:latest" "$name:$HOLD_TAG"
    done
}
release_images() {
    docker image rm "trackarr:$HOLD_TAG" "trackarr-tracker:$HOLD_TAG" > /dev/null 2>&1 || true
}

# With no server to reach, the tracker's healthcheck exits 1. The image of
# v1.6.1 could hold an empty program, which exits 0 (issue #162).
check_tracker_image() {
    local status=0
    docker run --rm --network none trackarr-tracker:latest --healthcheck > /dev/null 2>&1 || status=$?
    [[ $status -eq 1 ]]
}

# At each start, the app brings the database to its own schema. After a newer
# version, that means dropping what it does not know, and it refuses when there
# is data in it. This image starts the same app without that step.
runs_on_newer_schema() { ! version_lt "$1" "$IGNORES_NEWER_SCHEMA"; }
skip_schema_step() {
    printf 'FROM trackarr:latest\nENTRYPOINT ["node", ".output/server/index.mjs"]\n' \
        | docker build --pull=false -t trackarr:latest - > "$LOG_FILE" 2>&1 \
        || die "$TARGET could not be prepared for the current database. Full log: $LOG_FILE"
}

prepare_images() {
    if [[ $REBUILD != true ]] && is_kept "$TARGET"; then
        docker tag "trackarr:$TARGET" trackarr:latest
        docker tag "trackarr-tracker:$TARGET" trackarr-tracker:latest
        log_success "Using the images kept for $TARGET"
    else
        log_info "Building $TARGET (5-10 minutes, the site stays up)"
        "${COMPOSE[@]}" build app tracker > "$LOG_FILE" 2>&1 || {
            tail -n 20 "$LOG_FILE" | sed 's/^/      /' >&2
            die "$TARGET does not build. Full log: $LOG_FILE"
        }
        log_success "$TARGET built"
    fi
    if [[ $KEEP_DATABASE == true ]] && runs_on_newer_schema "$TARGET"; then skip_schema_step; fi
    check_tracker_image || die "The tracker image of $TARGET does not work: choose another version"
}

rollback() {
    local current answer legacy_policy_sql=''
    fetch_releases
    git rev-parse -q --verify "refs/tags/$TARGET^{commit}" > /dev/null \
        || die "There is no release $TARGET (see --list)"
    ! version_lt "$TARGET" "$MIN_VERSION" || die "$MIN_VERSION is the oldest version this script can go back to"
    [[ -z $(git status --porcelain --untracked-files=no) ]] \
        || die "Files of $PROJECT_DIR were edited by hand: see git status, then git stash"

    current=$(running_version) || current=""
    [[ -n $current ]] || current=$(package_version < package.json)
    if [[ $TARGET == "$current" ]]; then
        [[ $REBUILD == true ]] || die "$TARGET is the version running now (--rebuild to build it again)"
    elif version_lt "$current" "$TARGET"; then
        die "$TARGET is newer than $current. To update: git checkout main && git fetch --tags origin && git merge --ff-only \"\$(git describe --tags --abbrev=0 --match 'v[0-9]*' --exclude '*-*' origin/main 2> /dev/null || echo origin/main)\" && sudo ./scripts/install.sh"
    fi

    if ! supports_legacy_import_policy "$TARGET"; then
        legacy_policy_sql=$(cat "$SCRIPT_DIR/db-legacy-import-policy.sql") \
            || die "Could not read the legacy import safeguard."
        require_legacy_imports_enabled "$legacy_policy_sql"
    fi

    if schema_changed "$TARGET" "$current"; then
        if [[ -z $BACKUP ]] && loses_federation_schema "refs/tags/$TARGET" "$current"; then
            die "The target removes or changes installed federation SQL. Pause links and select a schema-compatible build. See doc/guide/federation-release.md."
        fi
        if [[ -z $BACKUP && $KEEP_DATABASE != true ]]; then
            log_error "The database changed between $TARGET and $current. Choose one:"
            log_error "  --backup FILE     restore a backup made while $TARGET was running;"
            log_error "                    everything written since then is lost"
            if runs_on_newer_schema "$TARGET"; then
                log_error "  --keep-database   keep all the data, and what only $current uses, unused"
            else
                log_error "  --keep-database   keep the data; $TARGET removes the tables and columns it"
                log_error "                    does not know, or refuses to start"
            fi
            echo "    Newest backups:" >&2
            list_backups >&2
            exit 1
        fi
    elif [[ $KEEP_DATABASE == true ]]; then
        log_info "The database did not change since $TARGET: --keep-database is not needed"
        KEEP_DATABASE=false
    fi

    echo -e "  ${BOLD}$current → $TARGET${NC}"
    if [[ -n $BACKUP ]]; then
        log_warn "The database is REPLACED with $BACKUP."
        log_warn "Everything written since that backup was made is lost (the current one is dumped first)."
    elif [[ $KEEP_DATABASE == true ]]; then
        if runs_on_newer_schema "$TARGET"; then
            log_info "The database is kept whole, with what only $current uses (a dump is made first)"
        else
            log_warn "$TARGET will remove the tables and columns it does not know (a dump is made first)."
        fi
    else
        log_info "The database is kept as it is"
    fi
    if [[ $ASSUME_YES != true ]]; then
        read -rp "  Type 'rollback' to continue: " answer || answer=""
        [[ $answer == rollback ]] || {
            echo ""
            log_info "Nothing was changed"
            exit 0
        }
    fi

    local restore_args=() verify_args=()
    [[ -z $IDENTITY ]] || restore_args+=(--identity "$IDENTITY")
    if [[ -n $BACKUP ]]; then
        [[ -z $legacy_policy_sql ]] || verify_args+=(--require-legacy-imports)
        bash "$SCRIPT_DIR/restore.sh" --verify "$BACKUP" ${restore_args[@]+"${restore_args[@]}"} ${verify_args[@]+"${verify_args[@]}"} \
            || die "This backup cannot be restored: nothing was changed"
    elif [[ $KEEP_DATABASE == true ]]; then
        bash "$SCRIPT_DIR/backup.sh" > /dev/null || die "Could not dump the database first: nothing was changed"
        log_success "Current database saved in $(backup_dir)"
    fi
    [[ $TARGET == "$current" ]] || keep_images "$current"

    ORIGINAL_REF=$(git symbolic-ref -q --short HEAD || git rev-parse HEAD)
    hold_images
    trap undo_preparation EXIT
    git checkout -q --detach "refs/tags/$TARGET"
    prepare_images
    if [[ -n $legacy_policy_sql ]]; then
        local running_services service
        running_services=$("${COMPOSE[@]}" ps --services --status running app tracker) \
            || die "Could not check which services are running before the final legacy import policy check."
        while IFS= read -r service; do
            case "$service" in
                app | tracker) ROLLBACK_RUNNING_SERVICES+=("$service") ;;
            esac
        done <<< "$running_services"
        ROLLBACK_STOPPED_FOR_POLICY=true
        "${COMPOSE[@]}" stop app tracker > /dev/null 2>&1 || die "Could not stop app and tracker for the final legacy import policy check."
        require_legacy_imports_enabled "$legacy_policy_sql"
        if [[ -n $BACKUP ]]; then
            # A failed safety dump still leaves the database unchanged. Keep
            # preparation reversible until the dump has succeeded.
            log_info "Dumping the current database before restoring the rollback backup"
            BACKUP_UPLOADS=false BACKUP_RETENTION_DAYS=0 bash "$SCRIPT_DIR/backup.sh" > /dev/null \
                || die "Could not back up the current database: no restore was started."
            log_success "Current database saved in $(backup_dir)"
            restore_args+=(--no-safety-backup)
        fi
    fi
    trap - EXIT
    release_images

    if [[ -n $BACKUP ]]; then
        # Stops the app and the tracker, replaces the database, starts $TARGET
        local restored=0
        bash "$SCRIPT_DIR/restore.sh" "$BACKUP" ${restore_args[@]+"${restore_args[@]}"} --yes || restored=$?
        if [[ $restored -eq 3 ]]; then
            log_warn "$TARGET is installed and the database is restored. Services stay stopped on purpose."
            log_warn "The backup holds federation state: finish the offline review, then start Trackarr."
            log_warn "See doc/guide/archive-storage.md, \"Restore one origin\"."
            exit 3
        fi
        [[ $restored -eq 0 ]] || exit "$restored"
    else
        "${COMPOSE[@]}" up -d > "$LOG_FILE" 2>&1 || {
            tail -n 20 "$LOG_FILE" | sed 's/^/      /' >&2
            die "$TARGET did not start: ${COMPOSE[*]} up -d"
        }
    fi

    log_info "Waiting for $TARGET to answer"
    if ! wait_until_healthy; then
        "${COMPOSE[@]}" ps -a app tracker >&2 || true
        "${COMPOSE[@]}" logs --tail 30 app tracker >&2 || true
        log_error "$TARGET is installed but not healthy after 3 minutes: see the logs above"
        [[ $KEEP_DATABASE != true ]] || runs_on_newer_schema "$TARGET" \
            || log_error "\"data loss\" in them: $TARGET refuses to delete data it does not know, use --backup"
        log_error "To return to $current: git checkout $ORIGINAL_REF && sudo ./scripts/install.sh"
        exit 1
    fi
    log_success "Trackarr runs $TARGET"
    echo ""
    if [[ $KEEP_DATABASE == true ]] && runs_on_newer_schema "$TARGET"; then
        log_warn "Until then, do not run install.sh or rebuild $TARGET: it would refuse to start on this database"
    fi
    log_info "The code stays on $TARGET. Once a fixed release is out:"
    echo -e "      ${CYAN}cd $PROJECT_DIR && git checkout main && git fetch --tags origin && git merge --ff-only \"\$(git describe --tags --abbrev=0 --match 'v[0-9]*' --exclude '*-*' origin/main 2> /dev/null || echo origin/main)\" && sudo ./scripts/install.sh${NC}"
    echo ""
}

usage() { sed -n '2,32p' "$SCRIPT_DIR/rollback.sh" | sed 's/^# \{0,1\}//'; }

absolute() {
    case $1 in
        /*) echo "$1" ;;
        *) echo "$PWD/$1" ;;
    esac
}

# In a function: bash reads all of it before the checkout replaces this file
main() {
    local action=""
    TARGET="" BACKUP="" IDENTITY="" KEEP_DATABASE=false REBUILD=false ASSUME_YES=false
    LOG_FILE="${LOG_FILE:-/var/log/trackarr-rollback.log}"

    while [[ $# -gt 0 ]]; do
        case $1 in
            --list) action=list ;;
            --save) action=save ;;
            --backup)
                [[ $# -ge 2 ]] || die "--backup needs a file (trackarr-db-*.sql.gz)"
                BACKUP=$(absolute "$2")
                shift
                ;;
            --identity)
                [[ $# -ge 2 ]] || die "--identity needs the age private key file"
                IDENTITY=$(absolute "$2")
                shift
                ;;
            --keep-database) KEEP_DATABASE=true ;;
            --rebuild) REBUILD=true ;;
            --yes | -y) ASSUME_YES=true ;;
            -h | --help)
                usage
                exit 0
                ;;
            -*) die "Unknown option: $1 (see --help)" ;;
            *)
                [[ -z $TARGET ]] || die "One version at a time (see --help)"
                TARGET=$(normalize_version "$1") || die "Not a version: $1 (e.g. v1.6.0, see --list)"
                ;;
        esac
        shift
    done
    [[ -n $action || -n $TARGET ]] || {
        usage
        exit 1
    }
    [[ -z $BACKUP || $KEEP_DATABASE == false ]] || die "Choose --backup or --keep-database, not both"
    [[ -z $BACKUP || -r $BACKUP ]] || die "Cannot read $BACKUP"

    [[ $EUID -eq 0 ]] || die "Run this script as root: sudo $0"
    command -v docker > /dev/null || die "Docker is not installed"
    cd "$PROJECT_DIR"
    [[ -f .env ]] || die "$PROJECT_DIR/.env not found: Trackarr is not installed here"
    if [[ $action == save ]]; then
        save_current
        return
    fi
    git rev-parse --git-dir > /dev/null 2>&1 || die "$PROJECT_DIR is not a git copy of Trackarr: releases cannot be read"

    echo ""
    echo -e "  ${BOLD}Trackarr · rollback${NC}"
    echo ""
    if [[ $action == list ]]; then
        show_list
    else
        rollback
    fi
}

# Sourced (tests): define the functions only
[[ "${BASH_SOURCE[0]}" != "$0" ]] && return 0

main "$@"
exit $?
