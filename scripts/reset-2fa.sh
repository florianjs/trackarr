#!/bin/bash
# =============================================================================
# Trackarr - Reset the two-factor authentication of one account
# =============================================================================
# For the admin who lost both their authenticator and their recovery codes
# and has no other admin to ask (an admin resets anyone else from the member's
# profile). There is no e-mail in Trackarr: having a shell on the server is
# the proof of identity.
#
# Turns two-factor off for the account, erases its secret and its recovery
# codes, and signs it out everywhere. Its password then signs in alone, until
# two-factor is set up again (user menu → Account security). When the site
# requires two-factor for staff, the admin panel stays closed until then.
#
# Runs in the production database (docker-compose.prod.yml, service
# "postgres"). Nothing else is changed.
#
# Usage: sudo ./scripts/reset-2fa.sh USERNAME
# =============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
COMPOSE_FILE="docker-compose.prod.yml"

if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
    RED='\033[0;31m'
    GREEN='\033[0;32m'
    YELLOW='\033[1;33m'
    DIM='\033[2m'
    BOLD='\033[1m'
    NC='\033[0m'
else
    RED='' GREEN='' YELLOW='' DIM='' BOLD='' NC=''
fi

log_info() { echo -e "  ${DIM}•${NC} $1"; }
log_success() { echo -e "  ${GREEN}✓${NC} $1"; }
log_warn() { echo -e "  ${YELLOW}!${NC} $1" >&2; }
log_error() { echo -e "  ${RED}✗${NC} $1" >&2; }
die() {
    log_error "$1"
    exit 1
}

case "${1:-}" in
    -h | --help)
        sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//'
        exit 0
        ;;
    "") die "Usage: $0 USERNAME (see --help)" ;;
esac
[[ $# -eq 1 ]] || die "Usage: $0 USERNAME (see --help)"

USERNAME=$1
# The sign-up rule: no account can be named otherwise
[[ $USERNAME =~ ^[A-Za-z0-9_-]{1,100}$ ]] \
    || die "Not a username (letters, digits, underscores and hyphens): $USERNAME"

[[ -f "$PROJECT_DIR/$COMPOSE_FILE" ]] || die "$COMPOSE_FILE not found in $PROJECT_DIR"
command -v docker > /dev/null || die "Docker is not installed"

cd "$PROJECT_DIR"
COMPOSE=(docker compose -f "$COMPOSE_FILE")
if ! POSTGRES_CONTAINER=$("${COMPOSE[@]}" ps -q postgres); then
    die "Could not query Docker Compose for the database container"
fi
POSTGRES_CONTAINER=${POSTGRES_CONTAINER%%$'\n'*}
[[ -n $POSTGRES_CONTAINER ]] \
    && [[ $(docker inspect -f '{{.State.Running}}' "$POSTGRES_CONTAINER" 2> /dev/null || true) == true ]] \
    || die "The database container is not running (${COMPOSE[*]} up -d postgres)"

echo ""
echo -e "  ${BOLD}Trackarr · two-factor reset${NC}"
echo ""

# psql inside the database container, SQL on standard input. The password
# never appears on a command line: it comes from that container's own
# environment. The username is not pasted into the SQL either: psql receives
# it as a variable and quotes it itself (:'username').
# One statement: the reset and the sign-out happen together or not at all.
# shellcheck disable=SC2016  # expanded by the shell inside the container
OUTCOME=$(
    "${COMPOSE[@]}" exec -T -e TARGET_USER="$USERNAME" postgres sh -c \
        'PGPASSWORD="$POSTGRES_PASSWORD" exec psql -v ON_ERROR_STOP=1 -v username="$TARGET_USER" -U "$POSTGRES_USER" -d "$POSTGRES_DB" -qAt' \
        << 'SQL'
WITH account AS (
    SELECT id, totp_enabled FROM users WHERE username = :'username'
), reset AS (
    UPDATE users
    SET totp_secret = NULL,
        totp_enabled = false,
        totp_last_step = 0,
        totp_recovery_codes = '{}',
        session_version = users.session_version + 1
    FROM account
    WHERE users.id = account.id AND account.totp_enabled
    RETURNING users.id
)
SELECT CASE WHEN EXISTS (SELECT 1 FROM reset) THEN 'reset' ELSE 'off' END FROM account;
SQL
) || die "The database refused the change: nothing was reset"

case "$OUTCOME" in
    reset)
        log_success "Two-factor authentication is off for $USERNAME"
        log_info "The account was signed out everywhere: its password signs in alone"
        log_info "Set two-factor up again after signing in (user menu → Account security)"
        ;;
    off)
        log_warn "$USERNAME does not use two-factor authentication: nothing was changed"
        ;;
    "")
        die "No account named $USERNAME (usernames are case sensitive)"
        ;;
    *)
        die "Unexpected answer from the database: $OUTCOME"
        ;;
esac
echo ""
