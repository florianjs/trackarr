#!/bin/bash
# =============================================================================
# Trackarr - Restore a database backup
# =============================================================================
# Loads a backup made by scripts/backup.sh into the production database
# (docker-compose.prod.yml, service "postgres"), or proves that a backup
# restores without touching anything (--verify).
#
# Usage:
#   sudo ./scripts/restore.sh --verify BACKUP
#       Load it into a scratch database, count what is in it, drop it again.
#       The live database is not touched: run it as often as you like.
#
#   sudo ./scripts/restore.sh BACKUP [--uploads ARCHIVE] [--yes]
#       REPLACE the database with the backup (the current one is dumped
#       first), then start Trackarr again. --uploads puts an uploads archive
#       back too. A dump with federation state stays stopped for review.
#
#   sudo ./scripts/restore.sh --isolated BACKUP --identity FILE
#       Restore to a fenced installation and invalidate restored agreements.
#       Leave services stopped. Verify legacy uploads separately with --verify.
#
# Options:
#   --local               local production stack (docker-compose.local.yml,
#                         .env.local-prod)
#   --identity FILE       age private key, for .age backups (or the
#                         BACKUP_AGE_IDENTITY variable). It does not belong on
#                         the server: copy it over for the restore, remove it
#                         afterwards.
#   --no-safety-backup    do not dump the current database before replacing it
#   --yes                 no confirmation question
#   --require-legacy-imports   for --verify, check compatibility with older import routes
#
# Exit status: 0 done, 1 failed, 3 database restored but kept offline because
# the backup holds federation state (without --isolated). Services are stopped
# and an --uploads archive was checked, not restored.
# =============================================================================

set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
COMPOSE_FILE="docker-compose.prod.yml"
ENV_FILE="$PROJECT_DIR/.env"
COMPOSE=(docker compose -f "$COMPOSE_FILE")
LOCAL=false
TRANSFER_SQL="$SCRIPT_DIR/db-transfer-ownership.sql"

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

VERIFY=false
REQUIRE_LEGACY_IMPORTS=false
ISOLATE=false
ASSUME_YES=false
SAFETY_BACKUP=true
BACKUP=""
UPLOADS=""
IDENTITY="${BACKUP_AGE_IDENTITY:-}"

while [[ $# -gt 0 ]]; do
    case $1 in
        --local)
            LOCAL=true
            COMPOSE_FILE="docker-compose.local.yml"
            ENV_FILE="$PROJECT_DIR/.env.local-prod"
            COMPOSE=(docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE")
            ;;
        --verify) VERIFY=true ;;
        --require-legacy-imports) REQUIRE_LEGACY_IMPORTS=true ;;
        --isolated) ISOLATE=true ;;
        --yes | -y) ASSUME_YES=true ;;
        --no-safety-backup) SAFETY_BACKUP=false ;;
        --uploads)
            [[ $# -ge 2 ]] || die "--uploads needs an archive (trackarr-uploads-*.tar.gz)"
            UPLOADS=$2
            shift
            ;;
        --identity)
            [[ $# -ge 2 ]] || die "--identity needs the age private key file"
            IDENTITY=$2
            shift
            ;;
        -h | --help)
            sed -n '2,37p' "$0" | sed 's/^# \{0,1\}//'
            exit 0
            ;;
        -*) die "Unknown option: $1 (see --help)" ;;
        *)
            [[ -z $BACKUP ]] || die "One backup at a time (see --help)"
            BACKUP=$1
            ;;
    esac
    shift
done

[[ -n $BACKUP ]] || die "Which backup? e.g. $0 --verify /var/backups/trackarr/trackarr-db-....sql.gz.age"
[[ $REQUIRE_LEGACY_IMPORTS == false || $VERIFY == true ]] || die "--require-legacy-imports requires --verify"

if [[ $ISOLATE == true && ( $VERIFY == true || -n $UPLOADS ) ]]; then
    die "Run --verify with the uploads archive separately before --isolated"
fi
ISOLATION_SQL="$SCRIPT_DIR/db-isolate-federation.sql"
REST_RESET_SQL="$SCRIPT_DIR/db-reset-rest-api.sql"
if [[ $VERIFY != true ]]; then
    for safeguard in "$ISOLATION_SQL" "$REST_RESET_SQL"; do
        [[ -r $safeguard ]] || die "Missing restoration safeguard: $safeguard"
    done
fi

# Absolute paths: the script changes directory below
absolute() {
    case $1 in
        /*) echo "$1" ;;
        *) echo "$PWD/$1" ;;
    esac
}
BACKUP=$(absolute "$BACKUP")
[[ -z $UPLOADS ]] || UPLOADS=$(absolute "$UPLOADS")
[[ -z $IDENTITY ]] || IDENTITY=$(absolute "$IDENTITY")

for file in "$BACKUP" "$UPLOADS"; do
    [[ -z $file ]] && continue
    [[ -f $file && -r $file ]] || die "Cannot read $file"
    if [[ $file == *.age ]]; then
        command -v age > /dev/null || die "$file is encrypted and age is not installed (apt install age)"
        [[ -n $IDENTITY ]] || die "$file is encrypted: give the age private key with --identity FILE"
        [[ -f $IDENTITY && -r $IDENTITY ]] || die "Cannot read the age private key: $IDENTITY"
    fi
done
[[ -f "$PROJECT_DIR/$COMPOSE_FILE" ]] || die "$COMPOSE_FILE not found in $PROJECT_DIR"
[[ -f $ENV_FILE ]] || die "$ENV_FILE not found: install Trackarr first, or see --local in --help"
command -v docker > /dev/null || die "Docker is not installed"

cd "$PROJECT_DIR"

# The file as it was before encryption (still compressed)
open_backup() {
    if [[ $1 == *.age ]]; then
        age -d -i "$IDENTITY" "$1"
    else
        cat "$1"
    fi
}

# psql inside the database container, SQL on standard input. The password
# comes from the container's own environment, never from a command line.
db_psql() {
    local database=$1
    shift
    # shellcheck disable=SC2016  # expanded by the shell inside the container
    "${COMPOSE[@]}" exec -T -e TARGET_DB="$database" postgres sh -c \
        'PGPASSWORD="$POSTGRES_PASSWORD" exec psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$TARGET_DB" "$@"' sh "$@"
}

# Database names are checked against [A-Za-z0-9_]+ before they get here
recreate_database() {
    db_psql postgres -q << SQL
DROP DATABASE IF EXISTS "$1" WITH (FORCE);
CREATE DATABASE "$1";
SQL
}

# All or nothing: one transaction, stops at the first error
load_backup() {
    open_backup "$BACKUP" | gunzip | db_psql "$1" -q -1 > /dev/null
}

# The dump is loaded by the superuser, so the superuser owns what it created.
# The app connects with its own role (DB_USER), which must own all of it to
# read, write and migrate: hand everything over. Nothing to do on an install
# from before the role split, where the app still is the superuser.
give_to_app_role() {
    [[ -n $APP_ROLE ]] || return 0
    db_psql "$1" -q -At -v app_role="$APP_ROLE" < "$TRANSFER_SQL" > /dev/null
}

count_rows() {
    db_psql "$1" -At 2> /dev/null <<< "SELECT count(*) FROM $2;" || echo "?"
}

echo ""
echo -e "  ${BOLD}Trackarr · restore${NC}"
echo ""

POSTGRES_CONTAINER=$("${COMPOSE[@]}" ps --status running -q postgres) \
    || die "Could not query Docker Compose for the database container. Is this the folder Trackarr runs from? (docker compose ls)"
[[ -n $POSTGRES_CONTAINER ]] \
    || die "The database container is not running: ${COMPOSE[*]} up -d postgres"

# Decrypts and reads the whole file before anything is dropped
open_backup "$BACKUP" | gzip -t || die "$BACKUP cannot be read (wrong key, or a damaged file)"
log_success "The backup can be read: $BACKUP"
if [[ -n $UPLOADS ]]; then
    open_backup "$UPLOADS" | gzip -t || die "$UPLOADS cannot be read (wrong key, or a damaged file)"
    log_success "The uploads archive can be read: $UPLOADS"
fi

# shellcheck disable=SC2016  # expanded by the shell inside the container
DB_NAME=$("${COMPOSE[@]}" exec -T postgres sh -c 'printf %s "$POSTGRES_DB"')
[[ $DB_NAME =~ ^[A-Za-z0-9_]+$ && ${#DB_NAME} -le 63 ]] || die "Unexpected database name: '$DB_NAME'"

# The role the app connects with: DB_USER of .env (a name, not a secret).
# Empty when it is the superuser itself (install from before the role split).
# shellcheck disable=SC2016  # expanded by the shell inside the container
SUPERUSER=$("${COMPOSE[@]}" exec -T postgres sh -c 'printf %s "$POSTGRES_USER"')
APP_ROLE=$(grep -m1 '^DB_USER=' "$ENV_FILE" | cut -d= -f2- || true)
APP_ROLE=${APP_ROLE#[\"\']}
APP_ROLE=${APP_ROLE%[\"\']}
APP_ROLE=${APP_ROLE:-tracker}
[[ $APP_ROLE =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || die "Unexpected DB_USER in .env: '$APP_ROLE'"
if [[ $APP_ROLE == "$SUPERUSER" ]]; then
    APP_ROLE=""
elif [[ $VERIFY != true ]]; then
    [[ -f $TRANSFER_SQL ]] || die "$TRANSFER_SQL is missing from this copy"
    [[ $(db_psql postgres -q -At <<< "SELECT count(*) FROM pg_roles WHERE rolname = '$APP_ROLE'") == 1 ]] \
        || die "The role '$APP_ROLE' (DB_USER in .env) does not exist in PostgreSQL: .env does not match this database server"
fi

# =============================================================================
# --verify: a real restore, next to the live database
# =============================================================================
if [[ $VERIFY == true ]]; then
    # PostgreSQL truncates identifiers past 63 bytes. Use a short name and
    # only clean up a database that this verification actually created.
    SCRATCH="trackarr_restore_$$_${RANDOM}_${RANDOM}"
    [[ $SCRATCH != "$DB_NAME" && ${#SCRATCH} -le 63 ]] || die "Invalid scratch database name"
    drop_scratch() {
        db_psql postgres -q <<< "DROP DATABASE IF EXISTS \"$SCRATCH\" WITH (FORCE);" > /dev/null
    }
    log_info "Verifying the backup in scratch database '$SCRATCH'"
    db_psql postgres -q <<< "CREATE DATABASE \"$SCRATCH\";" \
        || die "Could not create the scratch database $SCRATCH"
    trap 'drop_scratch || log_error "Could not remove the scratch database $SCRATCH"' EXIT

    load_backup "$SCRATCH" || die "The backup does NOT restore: see the error above. Make a new backup now."
    TABLES=$(count_rows "$SCRATCH" "information_schema.tables WHERE table_schema = 'public'")
    USERS=$(count_rows "$SCRATCH" users)
    TORRENTS=$(count_rows "$SCRATCH" torrents)
    if [[ $REQUIRE_LEGACY_IMPORTS == true ]]; then
        legacy=$(db_psql "$SCRATCH" -q -At < "$SCRIPT_DIR/db-legacy-import-policy.sql") \
            || die "Could not verify the legacy import policy in the backup."
        [[ $legacy == t ]] || die "This backup disables legacy imports. Choose a target that supports the legacy import policy."
    fi
    drop_scratch || die "Could not remove the scratch database $SCRATCH"
    trap - EXIT

    [[ $TABLES =~ ^[0-9]+$ && $TABLES -gt 0 ]] || die "The backup restores to an EMPTY database: make a new backup now."
    [[ $USERS =~ ^[0-9]+$ && $TORRENTS =~ ^[0-9]+$ ]] || die "The restored database is missing Trackarr tables."
    log_success "The backup restores: $TABLES tables, $USERS users, $TORRENTS torrents"
    log_info "The live database '$DB_NAME' was not touched; the scratch copy is gone"
    echo ""
    exit 0
fi

# =============================================================================
# Restore over the live database
# =============================================================================
log_warn "This REPLACES the database '$DB_NAME' on this server with the backup."
log_warn "Everything written since that backup was made is lost."
log_warn "REST clients will need to reconnect after the restore."
log_warn "Isolated restores and backups with federation state revoke old agreements and sessions and leave services stopped."
if [[ $ASSUME_YES != true ]]; then
    read -rp "  Type 'restore' to continue: " answer || answer=""
    [[ $answer == restore ]] || {
        log_info "Nothing was changed"
        exit 0
    }
fi

if [[ $SAFETY_BACKUP == true ]]; then
    log_info "Dumping the current database first, in case this restore is a mistake"
    # Retention off for this run: it must not delete the old backup being restored
    # An isolated restore never touches the uploads, and the app that archives
    # them may be stopped
    SAFETY_ENV=(BACKUP_RETENTION_DAYS=0)
    [[ $ISOLATE != true ]] || SAFETY_ENV+=(BACKUP_UPLOADS=false)
    SAFETY_BACKUP_CMD=(bash "$SCRIPT_DIR/backup.sh")
    [[ $LOCAL != true ]] || SAFETY_BACKUP_CMD+=(--local)
    env "${SAFETY_ENV[@]}" "${SAFETY_BACKUP_CMD[@]}" > /dev/null \
        || die "Could not back up the current database: fix that, or pass --no-safety-backup to go on without"
    log_success "Current database saved (newest file in the backup directory)"
fi

# Nothing may write while the database is replaced
"${COMPOSE[@]}" stop app tracker > /dev/null 2>&1 || die "Could not stop app and tracker. Database unchanged."
log_success "App and tracker stopped"

if ! recreate_database "$DB_NAME" || ! load_backup "$DB_NAME" || ! give_to_app_role "$DB_NAME"; then
    log_error "The restore failed: the database '$DB_NAME' is now EMPTY or incomplete."
    log_error "The app and the tracker are left stopped on purpose: on an empty database, the"
    log_error "first visitor to register would become the administrator."
    log_error "Restore another backup (the dump made a minute ago is the newest file in the"
    log_error "backup directory). Check isolation before restarting any service."
    log_error "If the error above is 'role \"...\" does not exist': the backup was made by hand on a"
    log_error "server whose app used that role. Create it empty (CREATE ROLE name NOLOGIN, as the"
    log_error "superuser), then run this again: ownership moves to '${APP_ROLE:-$SUPERUSER}' at the end."
    exit 1
fi
if [[ -n $APP_ROLE ]]; then
    log_success "Database restored and owned by '$APP_ROLE': $(count_rows "$DB_NAME" users) users, $(count_rows "$DB_NAME" torrents) torrents"
else
    log_success "Database restored: $(count_rows "$DB_NAME" users) users, $(count_rows "$DB_NAME" torrents) torrents"
fi

db_psql "$DB_NAME" -q < "$REST_RESET_SQL" \
    || die "REST authorization reset failed. Leave services stopped and inspect the restored schema."
MODE=$(db_psql "$DB_NAME" -q -At -v isolate="$ISOLATE" < "$ISOLATION_SQL") \
    || die "Isolation failed. Leave services stopped and inspect the restored schema."
if [[ $MODE == isolated ]]; then
    log_warn "Recovery hold applied. Old agreements and sessions are invalid. App and tracker remain stopped."
    log_warn "Reconcile withdrawals and succession decisions before reconnecting. See the private archive recovery guide."
    if [[ -n $UPLOADS ]]; then log_warn "Legacy uploads checked only. Restore them offline before startup."; fi
    [[ $ISOLATE == true ]] || exit 3
    exit 0
fi
[[ $MODE == standalone ]] || die "Unknown recovery status. Leave services stopped."

# The app applies pending schema migrations when it starts
"${COMPOSE[@]}" up -d > /dev/null 2>&1 || die "Database restored, but Trackarr did not start: ${COMPOSE[*]} up -d"
log_success "Trackarr started"

if [[ -n $UPLOADS ]]; then
    if open_backup "$UPLOADS" | gunzip | "${COMPOSE[@]}" exec -T app tar -C /app/public -xf -; then
        log_success "Uploads restored"
    else
        log_error "The database is restored, the uploads are not: the app container must be"
        log_error "running to receive them (${COMPOSE[*]} ps). Then run this command again."
        exit 1
    fi
fi

echo ""
log_info "Sessions and peer IP hashes only match with the .env of the server the backup"
log_info "came from (NUXT_SESSION_SECRET, IP_HASH_SECRET). backup.sh keeps an encrypted"
log_info "copy next to each dump: ${CYAN}age -d -i KEY trackarr-env-....age${NC}"
echo ""
