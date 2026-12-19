#!/bin/bash
# =============================================================================
# Trackarr - Update agent (updates asked from the admin panel)
# =============================================================================
# Runs on the host, as root, started by systemd when the app drops a request
# (trackarr-update.path, set up by install.sh when you answer yes to "Allow
# updates from the admin panel?"). It installs the release that was asked with
# the same install.sh as an update over SSH.
#
# The app container has no access to Docker or to the host. All it can do is
# write one line, "<release> <request id>", in a folder. That line is NOT
# trusted (the app faces the internet): whatever it says, the only thing this
# script ever does is install a release
#   - whose tag exists on the main branch of the repository this copy was
#     cloned from,
#   - that is strictly newer than the version running now,
#   - on a copy nobody edited by hand,
#   - at most once every 10 minutes.
# The answer goes to a status file the app can read and not write.
#
# When the update fails: nothing was replaced yet, the code is put back; the
# containers were replaced, scripts/rollback.sh returns to the version before
# (it refuses when the database changed in between: that one needs you, see
# sudo ./scripts/rollback.sh --list).
#
# Usage (systemd runs these, you should not have to):
#   update-agent.sh            handle the request waiting, if any
#   update-agent.sh --init     create the folders and the first status file
#   update-agent.sh --settle   mark an update that was cut short as failed
#
# What it did: journalctl -u trackarr-update
# =============================================================================

# Versions, images and health checks are those of the rollback script
# shellcheck source=scripts/rollback.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/rollback.sh"

# "0-9" and "a-f" below mean ASCII, whatever the locale of the server
export LC_ALL=C

STATE_DIR="${TRACKARR_UPDATE_DIR:-/var/lib/trackarr-update}"
# Mounted in the app container: it writes the first, it only reads the second
REQUEST_DIR="$STATE_DIR/request"
REQUEST_FILE="$REQUEST_DIR/request"
STATUS_DIR="$STATE_DIR/status"
STATUS_FILE="$STATUS_DIR/status.json"
# A second name for the request, where only root can change it (see claim_request)
CLAIMED="$STATE_DIR/claimed"
# When the last update started (the time of this file)
STAMP_FILE="$STATE_DIR/last-run"
# The user the app runs as in its container (Dockerfile: nuxtjs)
APP_UID=1001
# A request older than this was never picked up: it is not run days later
REQUEST_MAX_AGE=600
# Between two updates, so that requests in a loop cannot rebuild in a loop
COOLDOWN=600

REQUEST_ID="" FROM="" TARGET="" STARTED_AT="" FINISHED_AT=""
# Set once this run ended the way it meant to (see on_exit)
SETTLED=""

# =============================================================================
# REQUEST (written by the app: untrusted)
# =============================================================================

# One line "<release> <request id>" -> the same line; anything else is refused
parse_request() {
    local pattern='^(v[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}) ([a-f0-9]{16})$'
    [[ $1 =~ $pattern ]] || return 1
    echo "${BASH_REMATCH[1]} ${BASH_REMATCH[2]}"
}

# The request in a file. The folder belongs to the app container: the file
# must be a plain file (not a link to something of the host), and no more
# than its first bytes are read, for a few seconds at most.
read_request() {
    local line
    [[ -f $1 && ! -L $1 ]] || return 1
    line=$(timeout 5 head -c 64 -- "$1" 2> /dev/null) || return 1
    parse_request "$line"
}

# The request folder belongs to the app container, which could swap the file
# for a link between a check and a read. The same file under a second name,
# in a folder only root can write to, cannot be swapped. A link is given its
# second name as a link (never followed), a folder gets none.
claim_request() {
    rm -rf -- "$CLAIMED"
    ln -P -- "$REQUEST_FILE" "$CLAIMED" 2> /dev/null
}

# file_age FILE: seconds since it was written
file_age() {
    local written
    written=$(stat -c %Y -- "$1" 2> /dev/null) || return 1
    echo $(($(date +%s) - written))
}

in_cooldown() {
    local age
    age=$(file_age "$STAMP_FILE") || return 1
    ((age >= 0 && age < COOLDOWN))
}

# =============================================================================
# STATUS (read by the app)
# =============================================================================
timestamp() { date -u +%Y-%m-%dT%H:%M:%SZ; }

json_string() {
    if [[ -n $1 ]]; then printf '"%s"' "$1"; else printf 'null'; fi
}

# status_json STATE [STEP] [FAILURE]: every value is one this script chose or
# checked (a release tag, a request id, a date), nothing needs escaping
status_json() {
    printf '{"agent":1,"state":"%s","requestId":%s,"from":%s,"target":%s,"step":%s,"failure":%s,"startedAt":%s,"finishedAt":%s}\n' \
        "$1" "$(json_string "$REQUEST_ID")" "$(json_string "$FROM")" "$(json_string "$TARGET")" \
        "$(json_string "${2:-}")" "$(json_string "${3:-}")" \
        "$(json_string "$STARTED_AT")" "$(json_string "$FINISHED_AT")"
}

# Replaced in one move: the app never reads half a file
write_status() {
    local tmp
    tmp=$(mktemp "$STATUS_DIR/.status.XXXXXX")
    status_json "$@" > "$tmp"
    chmod 644 "$tmp"
    mv -f "$tmp" "$STATUS_FILE"
}

# status_field NAME PATTERN: a field of the status file, when it has the
# expected shape (the status file on standard input)
status_field() {
    local value
    value=$(sed -n "s/.*\"$1\":\"\([^\"]*\)\".*/\1/p" | head -n 1)
    [[ $value =~ $2 ]] || return 0
    echo "$value"
}

# finish STATE [FAILURE]: the last word on this request
finish() {
    FINISHED_AT=$(timestamp)
    write_status "$1" "" "${2:-}"
    # Asked while this one ran: dropped, not queued
    drop_requests
    SETTLED=1
    if [[ $1 == done ]]; then
        log_success "Trackarr is now $TARGET"
        exit 0
    fi
    log_error "Update not done: $2 (${TARGET:-no release})"
    # A request refused in a blink must not let requests in a loop start this
    # service in a loop (systemd would give up on it). One made during this
    # pause is kept: it starts the next run.
    sleep 5
    case $2 in
        unchanged | rolled-back | broken) exit 1 ;;
        *) exit 0 ;;
    esac
}

# =============================================================================
# UPDATE
# =============================================================================

# The copy of the code: on main or on a release (after a rollback), with no
# file edited by hand
clean_checkout() {
    local branch
    git rev-parse --git-dir > /dev/null 2>&1 || return 1
    [[ -z $(git status --porcelain --untracked-files=no) ]] || return 1
    branch=$(git symbolic-ref -q --short HEAD || true)
    [[ -z $branch || $branch == main ]]
}

# A release published on the main branch of the repository this copy comes
# from: not any tag, not any commit
is_release() {
    git rev-parse -q --verify "refs/tags/$1^{commit}" > /dev/null || return 1
    git rev-parse -q --verify refs/remotes/origin/main > /dev/null || return 1
    git merge-base --is-ancestor "refs/tags/$1" refs/remotes/origin/main
}

# The update did not go through: leave the server on a version that works
recover() {
    local now_running app tracker restored=yes
    now_running=$(running_version) || now_running=""
    if [[ $now_running == "$FROM" ]]; then
        # Nothing was replaced. The build may have renamed its new images
        # "latest": give that name back to the ones running, or the next
        # restart would start the new version with the old settings
        app=$(container_image trackarr-app) && docker tag "$app" trackarr:latest || restored=""
        tracker=$(container_image trackarr-tracker) && docker tag "$tracker" trackarr-tracker:latest || restored=""
        if ! git checkout -q "$ORIGINAL_REF"; then
            log_error "Could not go back to $ORIGINAL_REF: git checkout $ORIGINAL_REF"
            restored=""
        fi
        # "unchanged" is only said when everything was put back
        [[ -n $restored ]] || log_error "The site still runs $FROM, but the server was not put back as it was"
        if [[ -n $restored ]] && wait_until_healthy; then finish failed unchanged; else finish failed broken; fi
    fi

    write_status running rolling-back
    log_warn "Going back to $FROM"
    if NO_COLOR=1 bash "$SCRIPT_DIR/rollback.sh" "$FROM" --yes < /dev/null; then
        finish failed rolled-back
    fi
    finish failed broken
}

# Everything in the request folder goes away, whatever it is (links, pipes,
# folders): systemd starts this service as long as something is in there
drop_requests() {
    local _
    # More than once, and never an error: the app container may still be
    # writing in there while this deletes
    for _ in 1 2 3 4 5; do
        find "$REQUEST_DIR" -mindepth 1 -maxdepth 1 -exec rm -rf -- {} + 2> /dev/null || true
        [[ -n $(ls -A "$REQUEST_DIR" 2> /dev/null) ]] || return 0
        sleep 0.2
    done
    # What is left starts the next run, after the pause
    return 0
}

# This run stopped on an error it did not expect: leave nothing that would
# start it again at once, and again
on_exit() {
    [[ -z $SETTLED ]] || return 0
    drop_requests
    # A request was taken: the admin panel is told it did not go through
    if [[ -n $STARTED_AT ]]; then
        FINISHED_AT=$(timestamp)
        write_status failed "" interrupted || true
    fi
    sleep 5
}

handle_request() {
    local request="" age
    # Nothing there: started by hand, or something was put in the folder and
    # taken away at once. Paused like a refusal: doing that in a loop must not
    # start this service in a loop either.
    if [[ -z $(ls -A "$REQUEST_DIR") ]]; then
        SETTLED=1
        sleep 5
        return 0
    fi
    # The app writes the request next to its place, then moves it there: this
    # may have started in between
    for _ in 1 2 3 4 5 6 7 8 9 10; do
        [[ -e $REQUEST_FILE || -L $REQUEST_FILE ]] && break
        sleep 0.2
    done

    if claim_request && request=$(read_request "$CLAIMED"); then
        age=$(file_age "$CLAIMED") && ((age <= REQUEST_MAX_AGE)) || request=""
    fi
    rm -rf -- "$CLAIMED"
    STARTED_AT=$(timestamp)
    if [[ -z $request ]]; then
        drop_requests
        finish failed invalid
    fi
    TARGET=${request% *}
    REQUEST_ID=${request#* }
    # Answered before the request is removed: the admin panel sees the
    # request or this answer at every moment, never the result of an older run
    write_status running checking
    # Taken: it is never run twice. Whatever else was put there goes with it.
    drop_requests
    log_info "Update to $TARGET asked from the admin panel"

    ! in_cooldown || finish failed cooldown

    cd "$PROJECT_DIR"
    [[ -f .env ]] || finish failed local-state
    clean_checkout || finish failed local-state
    git fetch -q --tags origin || finish failed fetch
    is_release "$TARGET" || finish failed unknown-release

    FROM=$(running_version) || FROM=""
    [[ -n $FROM ]] || FROM=$(package_version < package.json)
    FROM=$(normalize_version "$FROM") || {
        FROM=""
        finish failed local-state
    }
    version_lt "$FROM" "$TARGET" || finish failed not-newer
    # Only forward: the release contains everything this copy has
    git merge-base --is-ancestor HEAD "refs/tags/$TARGET" || finish failed local-state

    touch "$STAMP_FILE"
    ORIGINAL_REF=$(git symbolic-ref -q --short HEAD || git rev-parse HEAD)
    write_status running installing
    git checkout -q --detach "refs/tags/$TARGET" || finish failed local-state

    # The installer of the new release, as after "git pull" over SSH: it keeps
    # the settings, saves the version running now, builds and restarts
    if NO_COLOR=1 bash "$SCRIPT_DIR/install.sh" --yes < /dev/null \
        && [[ $(running_version) == "$TARGET" ]] && wait_until_healthy; then
        # Back on main at that release, so that "git pull origin main" still
        # works for an update over SSH
        if git merge-base --is-ancestor refs/heads/main "refs/tags/$TARGET" 2> /dev/null; then
            { git checkout -q main && git merge -q --ff-only "refs/tags/$TARGET"; } \
                || log_warn "The code stays on $TARGET, not on main: git checkout main && git pull origin main"
        fi
        finish done
    fi
    recover
}

# =============================================================================
# SETUP
# =============================================================================

# Folders shared with the app container, and a first status: the admin panel
# offers the button once it can read one
init() {
    mkdir -p "$STATE_DIR" "$STATE_DIR/request" "$STATUS_DIR"
    # Only root gets in from the host; the container reaches its two folders
    # through their mounts
    chown root:root "$STATE_DIR" "$STATUS_DIR"
    chmod 700 "$STATE_DIR"
    chmod 755 "$STATUS_DIR"
    chown "$APP_UID:$APP_UID" "$STATE_DIR/request"
    chmod 700 "$STATE_DIR/request"
    [[ -s $STATUS_FILE ]] || write_status idle
}

# An update that did not reach its end (server restarted, agent killed, an
# hour passed): the panel must not show it as running for ever
settle() {
    local text
    [[ -f $STATUS_FILE ]] || return 0
    text=$(head -c 4096 -- "$STATUS_FILE")
    [[ $text == *'"state":"running"'* ]] || return 0
    REQUEST_ID=$(status_field requestId '^[a-f0-9]{16}$' <<< "$text")
    FROM=$(status_field from '^v[0-9.]+$' <<< "$text")
    TARGET=$(status_field target '^v[0-9.]+$' <<< "$text")
    STARTED_AT=$(status_field startedAt '^[0-9TZ:-]+$' <<< "$text")
    FINISHED_AT=$(timestamp)
    write_status failed "" interrupted
    log_error "The update to ${TARGET:-?} was cut short: check the site, then sudo $SCRIPT_DIR/rollback.sh --list"
}

agent_main() {
    [[ $EUID -eq 0 ]] || die "Run this script as root: sudo $0"
    case ${1:-} in
        --init) init ;;
        --settle) settle ;;
        "")
            [[ -d $STATUS_DIR ]] || die "Not set up: run sudo $SCRIPT_DIR/install.sh and allow updates from the admin panel"
            trap on_exit EXIT
            command -v docker > /dev/null || die "Docker is not installed"
            # One at a time, whoever started it
            exec 9> "$STATE_DIR/lock"
            flock -n 9 || die "Another update is running"
            handle_request
            ;;
        *) die "Unknown option: $1 (see the top of this file)" ;;
    esac
}

# Sourced (tests): define the functions only
[[ "${BASH_SOURCE[0]}" != "$0" ]] && return 0

# On one line: the update replaces this file while it runs, and bash reads a
# script as it goes
agent_main "$@"; exit
