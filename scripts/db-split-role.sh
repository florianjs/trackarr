#!/bin/bash
# =============================================================================
# Trackarr - Stop running the app as the PostgreSQL superuser
# =============================================================================
# Installs made before the role split use one PostgreSQL role for everything,
# and that role is the superuser: with it, a single SQL injection in the app
# is enough to run commands on the database server (COPY ... FROM PROGRAM) or
# read its files. Run this script ONCE on such an install. It:
#
#   1. creates an application role with a generated password: no superuser,
#      no CREATEROLE, no CREATEDB;
#   2. gives it the application database and everything in it (tables,
#      sequences, types, functions, schemas, default privileges);
#   3. rewrites .env: DB_USER / DB_PASSWORD become the new role, the superuser
#      moves to PG_SUPERUSER / PG_SUPERUSER_PASSWORD and is no longer given to
#      the app, the tracker or PgBouncer. The previous .env is kept next to it;
#   4. restarts the containers that still hold the old settings.
#
# The site keeps working at every step: the running containers go on with the
# old role until they are restarted, and a run that stops halfway is completed
# by running the script again. On an install that is already split it changes
# nothing in .env: it checks the role, and gives it back anything a superuser
# created since (a restore by hand, for instance).
#
# Usage: sudo ./scripts/db-split-role.sh [--role NAME] [--yes | --no-restart]
#   --role NAME    name of the application role (default: trackarr_app)
#   --yes          restart the containers without asking
#   --no-restart   leave the restart to you (the command is printed)
# =============================================================================

set -euo pipefail
# The copies of .env this script writes are readable by their owner only
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
ENV_FILE="$PROJECT_DIR/.env"
COMPOSE_FILE="docker-compose.prod.yml"
TRANSFER_SQL="$SCRIPT_DIR/db-transfer-ownership.sql"
# Containers whose settings change, in start order
RESTART_SERVICES=(postgres pgbouncer app tracker)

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

ROLE_OPTION=""
RESTART=ask
while [[ $# -gt 0 ]]; do
    case $1 in
        --role)
            [[ $# -ge 2 ]] || die "--role needs a name"
            ROLE_OPTION=$2
            shift
            ;;
        --yes | -y) RESTART=yes ;;
        --no-restart) RESTART=no ;;
        -h | --help)
            sed -n '2,29p' "$0" | sed 's/^# \{0,1\}//'
            exit 0
            ;;
        *) die "Unknown option: $1 (see --help)" ;;
    esac
    shift
done

[[ -f "$PROJECT_DIR/$COMPOSE_FILE" ]] || die "$COMPOSE_FILE not found in $PROJECT_DIR"
[[ -f $ENV_FILE ]] || die "$ENV_FILE not found: Trackarr is not installed here"
[[ -f $TRANSFER_SQL ]] || die "$TRANSFER_SQL is missing from this copy"
[[ -w $ENV_FILE && -w $PROJECT_DIR ]] || die "Cannot write $ENV_FILE: run with sudo"
command -v docker > /dev/null || die "Docker is not installed"
# An older compose file would hand the new role to PostgreSQL as its superuser
grep -q 'PG_SUPERUSER' "$PROJECT_DIR/$COMPOSE_FILE" \
    || die "$COMPOSE_FILE is from before the role split: update Trackarr first (git pull)"

cd "$PROJECT_DIR"
COMPOSE=(docker compose -f "$COMPOSE_FILE")

# A value of .env. Only the names asked for are looked up; nothing is printed.
env_value() {
    local value
    value=$(grep -m1 "^$1=" "$ENV_FILE" | cut -d= -f2- || true)
    value=${value#[\"\']}
    value=${value%[\"\']}
    printf '%s' "$value"
}

# psql as the superuser, inside the database container, SQL on standard
# input. The password comes from that container's own environment: it is on
# no command line.
db_psql() {
    local database=$1
    shift
    # shellcheck disable=SC2016  # expanded by the shell inside the container
    "${COMPOSE[@]}" exec -T -e TARGET_DB="$database" postgres sh -c \
        'PGPASSWORD="$POSTGRES_PASSWORD" exec psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$TARGET_DB" "$@"' sh "$@"
}

# Whether a role gets in with a password, over the network path PgBouncer
# uses (not the local socket). The password arrives on standard input.
can_login() {
    # shellcheck disable=SC2016  # expanded by the shell inside the container
    "${COMPOSE[@]}" exec -T -e LOGIN_ROLE="$1" -e LOGIN_DB="$2" postgres sh -c \
        'IFS= read -r secret; PGPASSWORD="$secret" PGCONNECT_TIMEOUT=5 psql -X -h "$(hostname)" -U "$LOGIN_ROLE" -d "$LOGIN_DB" -Atc "SELECT 1" > /dev/null 2>&1'
}

# One fact about the application role, as a single value
role_fact() {
    db_psql "$DB_NAME" -q -At -v app_role="$APP_ROLE" <<< "$1"
}

echo ""
echo -e "  ${BOLD}Trackarr · database role split${NC}"
echo ""

if ! POSTGRES_CONTAINER=$("${COMPOSE[@]}" ps -q postgres); then
    die "Could not query Docker Compose for the database container"
fi
POSTGRES_CONTAINER=${POSTGRES_CONTAINER%%$'\n'*}
[[ -n $POSTGRES_CONTAINER ]] \
    && [[ $(docker inspect -f '{{.State.Running}}' "$POSTGRES_CONTAINER" 2> /dev/null || true) == true ]] \
    || die "The database container is not running: ${COMPOSE[*]} up -d postgres"

# shellcheck disable=SC2016  # expanded by the shell inside the container
SUPERUSER=$("${COMPOSE[@]}" exec -T postgres sh -c 'printf %s "$POSTGRES_USER"')
DB_NAME=$(env_value DB_NAME)
DB_NAME=${DB_NAME:-trackarr}
ENV_DB_USER=$(env_value DB_USER)
ENV_DB_USER=${ENV_DB_USER:-tracker}
ENV_SUPERUSER=$(env_value PG_SUPERUSER)

[[ $DB_NAME =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || die "Unexpected database name in .env: '$DB_NAME'"
[[ $SUPERUSER =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || die "Unexpected superuser name: '$SUPERUSER'"
[[ $(db_psql postgres -q -At <<< "SELECT rolsuper FROM pg_roles WHERE rolname = current_user" 2> /dev/null || true) == t ]] \
    || die "Cannot connect to PostgreSQL as its superuser '$SUPERUSER' (password of the database container out of date? see the Troubleshooting guide)"
[[ $(db_psql postgres -q -At <<< "SELECT count(*) FROM pg_database WHERE datname = '$DB_NAME'") == 1 ]] \
    || die "The database '$DB_NAME' does not exist"

# Already split: .env names a superuser of its own, and the app has another role
if [[ -n $ENV_SUPERUSER && $ENV_SUPERUSER != "$ENV_DB_USER" && -n $(env_value PG_SUPERUSER_PASSWORD) ]]; then
    STATE=split
    APP_ROLE=$ENV_DB_USER
    [[ $ENV_SUPERUSER == "$SUPERUSER" ]] \
        || die "PG_SUPERUSER in .env is '$ENV_SUPERUSER' but the database container runs with '$SUPERUSER': recreate it (${COMPOSE[*]} up -d postgres) and run this again"
else
    STATE=legacy
    APP_ROLE=${ROLE_OPTION:-trackarr_app}
    [[ $ENV_DB_USER == "$SUPERUSER" ]] \
        || die "DB_USER in .env is '$ENV_DB_USER' but the database container runs with '$SUPERUSER': recreate it (${COMPOSE[*]} up -d postgres) and run this again"
fi
[[ $APP_ROLE =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || die "Role name '$APP_ROLE': lower case letters, digits and _ only"
[[ $APP_ROLE != "$SUPERUSER" ]] || die "The application role cannot be the superuser '$SUPERUSER': choose another name with --role"
[[ $APP_ROLE != pg_* ]] || die "Role names starting with pg_ are reserved"

# The role and, on first run, its password. The statement that sets the
# password never reaches the server log: logging is off around it, and only
# around it (the rest stays in the log, as an audit trail).
ROLE_SQL=""
IFS= read -r -d '' ROLE_SQL << 'SQL' || true
\set ON_ERROR_STOP on
SELECT set_config('trackarr.app_role', :'app_role', false) AS application_role \gset
SELECT format('CREATE ROLE %I LOGIN', :'app_role')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_role') \gexec
DO $guard$
BEGIN
    IF (SELECT rolsuper FROM pg_roles WHERE rolname = current_setting('trackarr.app_role')) THEN
        RAISE EXCEPTION 'role "%" is a superuser: choose another name with --role',
            current_setting('trackarr.app_role');
    END IF;
END
$guard$;
SELECT format('ALTER ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS', :'app_role') \gexec
\if :{?app_password}
SET log_statement = 'none';
SET log_min_duration_statement = -1;
SET log_min_error_statement = 'panic';
SELECT format('ALTER ROLE %I PASSWORD %L', :'app_role', :'app_password') \gexec
RESET log_statement;
RESET log_min_duration_statement;
RESET log_min_error_statement;
\endif
-- No side door to the files or the shell of the server
SELECT format('REVOKE %I FROM %I', granted.rolname, :'app_role')
FROM pg_auth_members m
JOIN pg_roles granted ON granted.oid = m.roleid
JOIN pg_roles member ON member.oid = m.member
WHERE member.rolname = :'app_role'
  AND granted.rolname IN ('pg_read_server_files', 'pg_write_server_files', 'pg_execute_server_program') \gexec
-- No way into the other databases of this server
REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;
REVOKE CONNECT ON DATABASE template1 FROM PUBLIC;
SQL

# Creates or repairs the role, then gives it the database. $1: the password to
# set, empty to leave it alone. It reaches psql on standard input, as a line
# of the script (printf is part of the shell: no process, no command line).
apply_role() {
    local password=$1 output status=0
    output=$(
        {
            if [[ -n $password ]]; then
                printf '\\set app_password %s\n' "$password"
            fi
            printf '%s\n' "$ROLE_SQL"
            cat "$TRANSFER_SQL"
        } | db_psql "$DB_NAME" -q -At -v app_role="$APP_ROLE" 2>&1
    ) || status=$?
    # Belt and braces: an error message never shows the password
    if [[ -n $password ]]; then
        output=${output//$password/********}
    fi
    if [[ $status -ne 0 ]]; then
        log_error "PostgreSQL refused the change. Nothing was written to .env, the site runs as before:"
        printf '%s\n' "$output" | sed 's/^/      /' >&2
        if [[ $output == *"lock timeout"* || $output == *"deadlock"* ]]; then
            log_error "The database is busy: run this again, or stop the app for the minute it takes:"
            log_error "    ${COMPOSE[*]} stop app tracker"
        fi
        exit 1
    fi
    MOVED=$(sed -n 's/.*trackarr: \([0-9]*\) object(s) given to.*/\1/p' <<< "$output" | tail -n 1)
    LEFTOVER=$(grep -E '^[a-z, ]+\|[0-9]+$' <<< "$output" || true)
}

# The role must not be able to leave its database: every count is zero
check_role() {
    local problems tables
    problems=$(role_fact "SELECT rolsuper::int + rolcreaterole::int + rolcreatedb::int + rolreplication::int + rolbypassrls::int
        + pg_has_role(oid, 'pg_execute_server_program', 'MEMBER')::int
        + pg_has_role(oid, 'pg_read_server_files', 'MEMBER')::int
        + pg_has_role(oid, 'pg_write_server_files', 'MEMBER')::int
        FROM pg_roles WHERE rolname = :'app_role'")
    [[ $problems == 0 ]] || die "Role $APP_ROLE still has a privilege it must not have: check it with \\du in psql"
    log_success "Role ${APP_ROLE}: not a superuser, cannot create roles or databases, no access to server files or programs"

    tables=$(role_fact "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'p') AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
          AND pg_get_userbyid(c.relowner) = :'app_role'")
    log_success "Database ${DB_NAME}: ${tables} tables owned by ${APP_ROLE} (${MOVED:-0} object(s) moved in this run)"
    if [[ -n $LEFTOVER ]]; then
        log_warn "Still owned by a superuser (kind|count), to be moved by hand with ALTER ... OWNER TO ${APP_ROLE}:"
        printf '%s\n' "$LEFTOVER" | sed 's/^/        /' >&2
    fi
}

# The app container's own DB_USER tells whether it runs with what .env says
containers_are_current() {
    local app_container running_as
    if ! app_container=$("${COMPOSE[@]}" ps -q app); then
        die "Could not query Docker Compose for the app container"
    fi
    app_container=${app_container%%$'\n'*}
    [[ -n $app_container ]] || return 0
    [[ $(docker inspect -f '{{.State.Running}}' "$app_container" 2> /dev/null || true) == true ]] || return 0
    # shellcheck disable=SC2016  # expanded by the shell inside the container
    running_as=$("${COMPOSE[@]}" exec -T app sh -c 'printf %s "$DB_USER"' 2> /dev/null || true)
    [[ -z $running_as || $running_as == "$APP_ROLE" ]]
}

restart_containers() {
    local restart_command="${COMPOSE[*]} up -d ${RESTART_SERVICES[*]}"
    if [[ $RESTART == ask ]]; then
        if [[ -t 0 ]]; then
            local answer
            read -rp "  Restart the database, PgBouncer, the app and the tracker now (about a minute offline)? [Y/n] " answer || answer=n
            answer=${answer:-y}
            [[ $answer =~ ^[Yy] ]] && RESTART=yes || RESTART=no
        else
            RESTART=no
        fi
    fi
    if [[ $RESTART != yes ]]; then
        log_warn "${BOLD}Not finished:${NC} the running containers still use the old role. Restart them:"
        echo -e "        ${CYAN}cd ${PROJECT_DIR} && ${restart_command}${NC}" >&2
        return 0
    fi
    log_info "Restarting: ${RESTART_SERVICES[*]}"
    "${COMPOSE[@]}" up -d "${RESTART_SERVICES[@]}" > /dev/null 2>&1 \
        || die "The restart failed. Run it yourself and read what it says: ${restart_command}"
    log_success "Containers restarted with the new settings"

    # Proof that the whole path works (app, PgBouncer, PostgreSQL): a session
    # of the new role shows up. The app first applies its migrations with it.
    local sessions=0
    for _ in $(seq 1 60); do
        sessions=$(role_fact "SELECT count(*) FROM pg_stat_activity WHERE usename = :'app_role'" 2> /dev/null || echo 0)
        [[ $sessions =~ ^[0-9]+$ && $sessions -gt 0 ]] && break
        sleep 2
    done
    if [[ $sessions =~ ^[0-9]+$ && $sessions -gt 0 ]]; then
        log_success "The app is connected to PostgreSQL as ${APP_ROLE}"
    else
        log_warn "No connection as ${APP_ROLE} after two minutes. Look at: ${COMPOSE[*]} logs --tail 50 pgbouncer app"
        log_warn "To go back to the previous settings (the superuser still opens everything):"
        log_warn "    cp -p ${ENV_BACKUP:-.env.before-role-split-...} ${ENV_FILE} && ${restart_command}"
    fi
}

# =============================================================================
# Already split: check, repair ownership, change nothing in .env
# =============================================================================
if [[ $STATE == split ]]; then
    log_info "Already split: the app uses '${APP_ROLE}', the superuser is '${SUPERUSER}'. Checking."
    [[ $(role_fact "SELECT count(*) FROM pg_roles WHERE rolname = :'app_role'") == 1 ]] \
        || die "Role '${APP_ROLE}' (DB_USER in .env) does not exist in PostgreSQL. Restore the .env that matches this database (a copy is next to it: .env.before-role-split-*)"
    apply_role ""
    check_role
    if env_value DB_PASSWORD | can_login "$APP_ROLE" "$DB_NAME"; then
        log_success "${APP_ROLE} logs in with the password of .env"
    else
        log_warn "${APP_ROLE} cannot log in with DB_PASSWORD of .env: the app cannot either."
        log_warn "Set that password again on the role (Troubleshooting guide, \"Changing a database password\")."
    fi
    if containers_are_current; then
        log_success "Nothing to do: the containers already run with this role"
    else
        restart_containers
    fi
    echo ""
    exit 0
fi

# =============================================================================
# First run: create the role, move ownership, then switch .env
# =============================================================================
log_info "Today the app, the tracker and PgBouncer connect as '${SUPERUSER}', the PostgreSQL superuser."
log_info "New application role: '${APP_ROLE}'. '${SUPERUSER}' stays, for backups and administration only."

# The password .env holds for the superuser becomes PG_SUPERUSER_PASSWORD: it
# has to be the right one, or backups would break after the restart
env_value DB_PASSWORD | can_login "$SUPERUSER" postgres \
    || die "DB_PASSWORD of .env does not open the role '$SUPERUSER': fix that first (Troubleshooting guide), nothing was changed"

# Letters and digits only: the password goes into connection URLs
NEW_PASSWORD=$(LC_ALL=C tr -dc 'A-Za-z0-9' < /dev/urandom | head -c 40 || true)
[[ ${#NEW_PASSWORD} -eq 40 ]] || die "Could not generate a password"

# 1. In the database. The app is untouched: it still connects as the
#    superuser, which may use anything whoever owns it. If the script stops
#    after this point, run it again: it sets a new password and goes on.
apply_role "$NEW_PASSWORD"
check_role
printf '%s\n' "$NEW_PASSWORD" | can_login "$APP_ROLE" "$DB_NAME" \
    || die "The new role cannot log in (pg_hba.conf changed by hand?). .env was not touched, the site runs as before"
log_success "${APP_ROLE} logs in with its new password"

# 2. In .env, in one rename: a copy of the old file first, then the new one
#    written next to it and moved over it. Values travel in the environment
#    of awk, never on a command line.
STAMP=$(date -u +%Y%m%d-%H%M%S)
ENV_BACKUP="${ENV_FILE}.before-role-split-${STAMP}"
cp -p "$ENV_FILE" "$ENV_BACKUP"
chmod 600 "$ENV_BACKUP"

OLD_PASSWORD=$(env_value DB_PASSWORD)
NEW_ENV=$(mktemp "${ENV_FILE}.XXXXXX")
if ! SPLIT_APP_ROLE="$APP_ROLE" SPLIT_APP_PASSWORD="$NEW_PASSWORD" \
    SPLIT_SUPERUSER="$SUPERUSER" SPLIT_SUPERUSER_PASSWORD="$OLD_PASSWORD" \
    awk '
        BEGIN {
            role = ENVIRON["SPLIT_APP_ROLE"]; password = ENVIRON["SPLIT_APP_PASSWORD"]
            superuser = ENVIRON["SPLIT_SUPERUSER"]; superuser_password = ENVIRON["SPLIT_SUPERUSER_PASSWORD"]
        }
        function admin_lines() {
            print "# PostgreSQL administration role (backups, maintenance): never given to the"
            print "# app, the tracker or PgBouncer"
            print "PG_SUPERUSER=" superuser
            print "PG_SUPERUSER_PASSWORD=" superuser_password
            admin_done = 1
        }
        /^#? *PG_SUPERUSER(_PASSWORD)?=/ { next }
        # The reminder install.sh leaves in the .env of an install not split yet
        /^# The role above is still the PostgreSQL superuser/ { next }
        /^# own, once: sudo .*db-split-role\.sh/ { next }
        /^DB_USER=/ { print "DB_USER=" role; user_done = 1; next }
        /^DB_PASSWORD=/ { print "DB_PASSWORD=" password; password_done = 1; admin_lines(); next }
        /^DATABASE_URL=[a-z]+:\/\/[^@\/]*@/ {
            # Same host and database, new role: postgres://role:password@host/db
            rest = $0; sub(/^[^@]*@/, "", rest)
            scheme = $0; sub(/^DATABASE_URL=/, "", scheme); sub(/:\/\/.*/, "", scheme)
            print "DATABASE_URL=" scheme "://" role ":" password "@" rest
            next
        }
        { print }
        END {
            if (!user_done) print "DB_USER=" role
            if (!password_done) print "DB_PASSWORD=" password
            if (!admin_done) admin_lines()
        }
    ' "$ENV_FILE" > "$NEW_ENV"; then
    rm -f "$NEW_ENV"
    die "Could not write the new .env (disk full?): it was left unchanged. Run this script again."
fi
unset OLD_PASSWORD NEW_PASSWORD
chmod 600 "$NEW_ENV"
chown "$(stat -c %u:%g "$ENV_FILE" 2> /dev/null || stat -f %u:%g "$ENV_FILE")" "$NEW_ENV" 2> /dev/null || true
mv -f "$NEW_ENV" "$ENV_FILE"
log_success ".env updated: DB_USER=${APP_ROLE}, PG_SUPERUSER=${SUPERUSER} (passwords not shown)"
log_info "Previous file kept: ${ENV_BACKUP} (delete it once everything works: it holds the old settings)"

# 3. The containers still hold the old settings until they are recreated
restart_containers

echo ""
log_info "Check at any time, or repair ownership after a restore by hand: ${CYAN}sudo $0${NC}"
log_info "Your backups keep working: scripts/backup.sh uses the administration role"
echo ""
