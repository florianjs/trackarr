#!/bin/bash
# =============================================================================
# Trackarr - Database backup
# =============================================================================
# Dumps the production database (docker-compose.prod.yml, service "postgres"),
# compresses it, encrypts it with age when BACKUP_AGE_RECIPIENT is set, and
# writes it outside the repository. Old backups are removed after a number of
# days. Safe to run from cron or a systemd timer.
#
# Usage: sudo ./scripts/backup.sh [--uploads] [--local]
#
#   --uploads   also archive the uploads volume
#   --local     local production stack (docker-compose.local.yml, .env.local-prod)
#
# Settings: environment variables, or the same names in .env
#   BACKUP_DIR             where backups go (default: /var/backups/trackarr)
#   BACKUP_AGE_RECIPIENT   age public key (age1...) or a recipients file:
#                          backups are encrypted for it. Unset: NOT encrypted
#   BACKUP_RETENTION_DAYS  days to keep (default: 14, 0 keeps everything)
#   BACKUP_UPLOADS         true: also archive the uploads volume (--uploads)
#
# Restore, or test that a backup restores: ./scripts/restore.sh --help
# =============================================================================

set -euo pipefail
# Nothing this script writes is readable by another account
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
ENV_FILE="$PROJECT_DIR/.env"
COMPOSE_FILE="docker-compose.prod.yml"
COMPOSE=(docker compose -f "$COMPOSE_FILE")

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

# A setting: the environment first, then the same name in .env. The file is
# searched for that one name, never loaded: it holds every other secret.
setting() {
    local name=$1 default=${2:-} value=""
    if [[ -n ${!name:-} ]]; then
        echo "${!name}"
        return
    fi
    if [[ -f $ENV_FILE ]]; then
        value=$(grep -m1 "^${name}=" "$ENV_FILE" | cut -d= -f2- || true)
        # Quotes around the value, as some write them in .env
        value=${value#[\"\']}
        value=${value%[\"\']}
    fi
    echo "${value:-$default}"
}

human_size() {
    local bytes
    bytes=$(wc -c < "$1" | tr -d ' ')
    if ((bytes >= 1048576)); then
        echo "$((bytes / 1048576)) MB"
    else
        echo "$(((bytes + 1023) / 1024)) KB"
    fi
}

# Last stage of every pipeline: to the recipient with age, or as it is
seal() {
    if [[ -z $RECIPIENT ]]; then
        cat
    elif [[ -f $RECIPIENT ]]; then
        age -R "$RECIPIENT"
    else
        age -r "$RECIPIENT"
    fi
}

# Compose names every missing variable, not the reason: usually the site runs
# from another folder or stack, and this .env was never filled
explain_compose_failure() {
    local name missing=""
    for name in NUXT_SESSION_SECRET DB_PASSWORD REDIS_PASSWORD IP_HASH_SECRET TRACKER_INTERNAL_TOKEN; do
        [[ -n $(setting "$name") ]] || missing+=" $name"
    done
    [[ -n $missing ]] || return 0
    log_error "$ENV_FILE has no value for:$missing"
    log_info "Is this the folder your site runs from? To see it: ${CYAN}docker compose ls${NC}" >&2
    if [[ $COMPOSE_FILE == docker-compose.prod.yml && -f "$PROJECT_DIR/.env.local-prod" ]]; then
        log_info "For the local production stack, add ${CYAN}--local${NC}" >&2
    fi
    log_info "Do not invent new values: a backup needs the ones the site already uses" >&2
}

INCLUDE_UPLOADS=""
LOCAL_FLAG=""
while [[ $# -gt 0 ]]; do
    case $1 in
        --uploads) INCLUDE_UPLOADS=true ;;
        --local)
            LOCAL_FLAG=" --local"
            COMPOSE_FILE="docker-compose.local.yml"
            ENV_FILE="$PROJECT_DIR/.env.local-prod"
            COMPOSE=(docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE")
            ;;
        -h | --help)
            sed -n '2,23p' "$0" | sed 's/^# \{0,1\}//'
            exit 0
            ;;
        *) die "Unknown option: $1 (see --help)" ;;
    esac
    shift
done

BACKUP_DIR=$(setting BACKUP_DIR /var/backups/trackarr)
RECIPIENT=$(setting BACKUP_AGE_RECIPIENT)
RETENTION=$(setting BACKUP_RETENTION_DAYS 14)
INCLUDE_UPLOADS=${INCLUDE_UPLOADS:-$(setting BACKUP_UPLOADS false)}

[[ $BACKUP_DIR == /* ]] || die "BACKUP_DIR must be an absolute path: $BACKUP_DIR"
[[ $RETENTION =~ ^[0-9]+$ ]] || die "BACKUP_RETENTION_DAYS must be a number of days: $RETENTION"
[[ -f "$PROJECT_DIR/$COMPOSE_FILE" ]] || die "$COMPOSE_FILE not found in $PROJECT_DIR"
[[ -f $ENV_FILE ]] || die "$ENV_FILE not found: Trackarr is not installed here"
command -v docker > /dev/null || die "Docker is not installed"

SUFFIX=""
if [[ -n $RECIPIENT ]]; then
    # Never fall back to a dump in clear when encryption was asked for
    command -v age > /dev/null || die "BACKUP_AGE_RECIPIENT is set but age is not installed (apt install age)"
    SUFFIX=".age"
fi

mkdir -p "$BACKUP_DIR" || die "Cannot create $BACKUP_DIR (run with sudo?)"
# A dump inside the repository would be sent to the next image build and
# sits one "git add" away from being published. Compared as real paths, so
# that a symlink or a ".." cannot hide it.
BACKUP_DIR=$(cd "$BACKUP_DIR" && pwd -P)
case "$BACKUP_DIR/" in
    "$(cd "$PROJECT_DIR" && pwd -P)"/*)
        rmdir "$BACKUP_DIR" 2> /dev/null || true
        die "BACKUP_DIR is inside $PROJECT_DIR: choose a directory outside the repository"
        ;;
esac
chmod 700 "$BACKUP_DIR"
[[ -w $BACKUP_DIR ]] || die "Cannot write to $BACKUP_DIR (run with sudo?)"

cd "$PROJECT_DIR"
POSTGRES_CONTAINER=$("${COMPOSE[@]}" ps --status running -q postgres) || {
    explain_compose_failure
    die "Could not query Docker Compose for the database container"
}
[[ -n $POSTGRES_CONTAINER ]] \
    || die "The database container is not running: ${COMPOSE[*]} up -d postgres"

STAMP=$(date -u +%Y%m%d-%H%M%S)
# Two runs in the same second: never write over an existing backup
while [[ -e "$BACKUP_DIR/trackarr-db-${STAMP}.sql.gz${SUFFIX}" ]]; do
    sleep 1
    STAMP=$(date -u +%Y%m%d-%H%M%S)
done
PARTIAL=""
cleanup() {
    if [[ -n $PARTIAL ]]; then
        rm -f "$PARTIAL"
    fi
}
trap cleanup EXIT

echo ""
echo -e "  ${BOLD}Trackarr · backup${NC}"
echo ""

# --- Database ----------------------------------------------------------------
# The password never appears on a command line: pg_dump runs inside the
# database container and takes it from that container's own environment.
# No owner and no grants in the dump: role names differ from one server to
# the next, and restore.sh gives everything to the application role of the
# server it restores on. Keep the REST schema and policy, but leave out
# client grants and short-lived activity so a backup never reinstates access.
DB_FILE="$BACKUP_DIR/trackarr-db-${STAMP}.sql.gz${SUFFIX}"
PARTIAL="${DB_FILE}.partial"
# shellcheck disable=SC2016  # expanded by the shell inside the container
"${COMPOSE[@]}" exec -T postgres sh -c \
    'PGPASSWORD="$POSTGRES_PASSWORD" exec pg_dump --no-owner --no-privileges \
        --exclude-table-data=public.mcp_oauth_records --exclude-table-data=public.mcp_connections \
        --exclude-table-data=public.mcp_activity_logs --exclude-table-data=public.mcp_activity_stats \
        -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
    | gzip -9 | seal > "$PARTIAL" \
    || die "The database dump failed: nothing was kept"
# An empty database still dumps to a few kilobytes of schema
[[ $(wc -c < "$PARTIAL" | tr -d ' ') -ge 512 ]] || die "The dump is almost empty: nothing was kept"
mv "$PARTIAL" "$DB_FILE"
PARTIAL=""
log_success "Database: $DB_FILE ($(human_size "$DB_FILE"))"

# --- Configuration -----------------------------------------------------------
# .env holds the secrets a restored database needs (IP hashes, sessions). It
# is only copied when the copy can be encrypted.
if [[ -n $RECIPIENT && -f $ENV_FILE ]]; then
    ENV_COPY="$BACKUP_DIR/trackarr-env-${STAMP}.age"
    PARTIAL="${ENV_COPY}.partial"
    seal < "$ENV_FILE" > "$PARTIAL" || die "Could not encrypt the copy of $ENV_FILE"
    mv "$PARTIAL" "$ENV_COPY"
    PARTIAL=""
    log_success "Configuration: $ENV_COPY"
fi

# --- Uploads (optional) ------------------------------------------------------
STATUS=0
if [[ $INCLUDE_UPLOADS == true ]]; then
    UPLOADS_FILE="$BACKUP_DIR/trackarr-uploads-${STAMP}.tar.gz${SUFFIX}"
    PARTIAL="${UPLOADS_FILE}.partial"
    if "${COMPOSE[@]}" exec -T app tar -C /app/public -cf - uploads | gzip | seal > "$PARTIAL"; then
        mv "$PARTIAL" "$UPLOADS_FILE"
        log_success "Uploads: $UPLOADS_FILE ($(human_size "$UPLOADS_FILE"))"
    else
        rm -f "$PARTIAL"
        log_error "The uploads could not be archived (is the app container running?)"
        STATUS=1
    fi
    PARTIAL=""
fi

# --- Retention ---------------------------------------------------------------
# Only after a good dump: a failing backup never eats the older ones
if ((RETENTION > 0)); then
    REMOVED=$(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'trackarr-*' -mtime +"$RETENTION" -print -delete | wc -l | tr -d ' ')
    if ((REMOVED > 0)); then
        log_info "Removed $REMOVED file(s) older than $RETENTION days"
    fi
fi

echo ""
if [[ -z $RECIPIENT ]]; then
    log_warn "${BOLD}NOT ENCRYPTED.${NC} This dump holds every account, passkey and login verifier in clear,"
    log_warn "and ${ENV_FILE##*/} was not copied for that reason. Set BACKUP_AGE_RECIPIENT in it"
    log_warn "(an age public key: ${CYAN}age-keygen${NC} on your own computer) before copying it anywhere."
fi
log_info "A backup on this server dies with this server: copy $BACKUP_DIR elsewhere (rclone, rsync, scp)."
log_info "Test it from time to time: ${CYAN}${SCRIPT_DIR}/restore.sh${LOCAL_FLAG} --verify $DB_FILE${NC}"
echo ""
exit "$STATUS"
