#!/bin/bash
# =============================================================================
# Trackarr - Host hardening check
# =============================================================================
# Checks the server around Trackarr (SSH, brute-force protection, security
# updates, firewall), explains each point in one line and offers to fix it.
# Safe to run again at any time, on a fresh or an already installed server.
# Supports: Debian 11+, Ubuntu 20.04+
#
# Usage: sudo ./scripts/harden-host.sh [--check | --yes [--ssh]] [--user NAME]
# =============================================================================

set -u
# Untranslated tool output (ufw, apt), and file names sorted the way sshd
# sorts them
export LC_ALL=C

# =============================================================================
# CONFIGURATION
# =============================================================================
SSHD_CONFIG=/etc/ssh/sshd_config
SSHD_DROPIN_DIR=/etc/ssh/sshd_config.d
# sshd keeps the FIRST value it reads and takes the drop-ins in byte order,
# before the rest of sshd_config: "0-" sorts ahead of "00-", "01-",
# "50-cloud-init.conf" and the like, so these settings win.
SSHD_DROPIN_NAME=0-trackarr-hardening.conf
FAIL2BAN_JAIL=/etc/fail2ban/jail.d/trackarr-sshd.local
AUTO_UPGRADES=/etc/apt/apt.conf.d/20auto-upgrades
LOG_FILE=/var/log/trackarr-harden.log

# Wanted sshd settings, and why (one line each)
SSH_NAMES=(PasswordAuthentication KbdInteractiveAuthentication PermitRootLogin X11Forwarding MaxAuthTries)
SSH_WANT=(no no prohibit-password no 3)
SSH_WHY=(
    "passwords get guessed (bots try thousands a day), keys do not"
    "it is password login under another name"
    "root should only get in with a key"
    "a server has no display to forward, and it widens the attack surface"
    "three tries per connection are enough with a key"
)
# The three that can lock you out: only written when a public key is in place
SSH_LOCKOUT=(PasswordAuthentication KbdInteractiveAuthentication PermitRootLogin)

# Name shown in messages: read from a pipe, $0 is the shell, not the script
SELF=$0
case "$SELF" in bash | -bash | sh | */bash | */sh) SELF=./scripts/harden-host.sh ;; esac

MODE=ask      # ask | check | yes
FIX_SSH=false # --yes leaves sshd alone unless --ssh is given
LOGIN_USER=""

TOTAL_STEPS=5
STEP=0
WEAK_COUNT=0
RESULT_ITEMS=()
RESULT_STATES=()
RESULT_NOTES=()

SSHD_EFFECTIVE=""
SSHD_ERROR=""
SSH_PORTS="22"
SSH_PRESENT=false
KEY_COUNT=0
KEY_PROBLEM=""
APT_UPDATED=false
UFW_STATUS=""

# =============================================================================
# OUTPUT
# =============================================================================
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

step() {
    STEP=$((STEP + 1))
    echo -e "\n${CYAN}${BOLD}[${STEP}/${TOTAL_STEPS}]${NC} ${BOLD}$1${NC}"
}
log_info() { echo -e "  ${DIM}•${NC} $1"; }
log_success() { echo -e "  ${GREEN}✓${NC} $1"; }
log_warn() { echo -e "  ${YELLOW}!${NC} $1"; }
log_error() { echo -e "  ${RED}✗${NC} $1" >&2; }
die() {
    log_error "$1"
    exit 2
}

# One line of the final table: record "Item" OK|FIXED|WEAK|SKIPPED|INFO "detail"
record() {
    RESULT_ITEMS+=("$1")
    RESULT_STATES+=("$2")
    RESULT_NOTES+=("${3:-}")
    if [[ $2 == WEAK ]]; then
        WEAK_COUNT=$((WEAK_COUNT + 1))
    fi
}

# Runs a command with its output in the log file. On failure, shows the end
# of the log and returns 1: the caller records the point as still weak.
run() {
    local desc=$1
    shift
    echo "=== $(date -u +%T) $desc" >> "$LOG_FILE"
    if "$@" >> "$LOG_FILE" 2>&1; then
        log_success "$desc"
        return 0
    fi
    log_error "$desc failed. Last lines of the log:"
    tail -n 15 "$LOG_FILE" | sed 's/^/      /' >&2
    return 1
}

# Yes/no question (interactive mode only)
confirm() {
    local question=$1 default=${2:-n} answer hint="[y/N]"
    [[ $default == y ]] && hint="[Y/n]"
    read -rp "  $question $hint " answer || answer=""
    answer=${answer:-$default}
    [[ $answer =~ ^[Yy] ]]
}

# Yes/no question with no default: Enter alone asks again
confirm_explicit() {
    local question=$1 answer
    while true; do
        read -rp "  $question [y/n] " answer || return 1
        case $answer in
            [Yy]*) return 0 ;;
            [Nn]*) return 1 ;;
        esac
    done
}

# Whether to apply a fix: never with --check, always with --yes, asked otherwise
should_fix() {
    case $MODE in
        check) return 1 ;;
        yes) return 0 ;;
        *) confirm "$1" "${2:-y}" ;;
    esac
}

apt_install() {
    if [[ $APT_UPDATED != true ]]; then
        run "Updating package lists" apt-get -o DPkg::Lock::Timeout=120 update -qq || return 1
        APT_UPDATED=true
    fi
    run "Installing $*" env DEBIAN_FRONTEND=noninteractive \
        apt-get -o DPkg::Lock::Timeout=120 install -y -qq "$@"
}

# Octal mode and owner of a path (GNU stat, then BSD stat)
path_mode() { stat -c %a "$1" 2> /dev/null || stat -f %Lp "$1" 2> /dev/null; }
path_owner() { stat -c %U "$1" 2> /dev/null || stat -f %Su "$1" 2> /dev/null; }

# =============================================================================
# SSH DAEMON
# =============================================================================
# The configuration sshd would run with, from the files on disk
load_sshd_config() {
    local out
    SSHD_ERROR=""
    if out=$(sshd -T 2>&1); then
        SSHD_EFFECTIVE=$out
        return 0
    fi
    # Socket-activated sshd that never started: its runtime directory is
    # missing, and sshd -T stops on that before reading anything
    if [[ $out == *"rivilege separation directory"* ]]; then
        mkdir -p /run/sshd && chmod 0755 /run/sshd
        if out=$(sshd -T 2>&1); then
            SSHD_EFFECTIVE=$out
            return 0
        fi
    fi
    SSHD_ERROR=$out
    return 1
}

# Effective value of a keyword, given in lower case. sshd -T printed its
# keywords in lower case for years and newer releases print them capitalised.
effective() {
    awk -v k="$1" 'tolower($1) == k { $1 = ""; sub(/^ /, ""); print; exit }' <<< "$SSHD_EFFECTIVE"
}

ssh_value() {
    local key
    key=$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')
    # Before OpenSSH 8.7 the older name could switch it back on
    if [[ $key == kbdinteractiveauthentication && $(effective challengeresponseauthentication) == yes ]]; then
        echo yes
        return
    fi
    effective "$key"
}

ssh_ok() {
    case $1 in
        PasswordAuthentication | KbdInteractiveAuthentication | X11Forwarding)
            [[ $2 == no ]]
            ;;
        PermitRootLogin)
            [[ $2 == prohibit-password || $2 == without-password || $2 == forced-commands-only || $2 == no ]]
            ;;
        MaxAuthTries)
            [[ $2 =~ ^[0-9]+$ ]] && ((10#$2 <= 3))
            ;;
        *) return 1 ;;
    esac
}

sshd_includes_dropins() {
    awk -v d="$(basename "$SSHD_DROPIN_DIR")/" \
        'tolower($1) == "include" && index($0, d) { found = 1 } END { exit !found }' "$SSHD_CONFIG"
}

# Where a keyword is set before our drop-in gets read. Follows sshd's own
# order: sshd_config from its top, and at the Include, the drop-ins by name.
who_sets() {
    local keyword=$1 ours="$SSHD_DROPIN_DIR/$SSHD_DROPIN_NAME" number=0 line file hit
    while IFS= read -r line || [[ -n $line ]]; do
        number=$((number + 1))
        if grep -Eiq "^[[:space:]]*${keyword}[[:space:]=]" <<< "$line"; then
            echo "${SSHD_CONFIG} line ${number}"
            return
        fi
        if grep -Eiq '^[[:space:]]*Include[[:space:]]' <<< "$line" \
            && [[ $line == *"$(basename "$SSHD_DROPIN_DIR")/"* ]]; then
            for file in "$SSHD_DROPIN_DIR"/*.conf; do
                [[ $file == "$ours" ]] && break
                hit=$(grep -Ein "^[[:space:]]*${keyword}[[:space:]=]" "$file" | head -n 1 | cut -d: -f1)
                if [[ -n $hit ]]; then
                    echo "${file} line ${hit}"
                    return
                fi
            done
            break
        fi
    done < "$SSHD_CONFIG"
    echo "a place this script could not find (a Match block?)"
}

# The account the operator logs in with over SSH
detect_login_user() {
    if [[ -z $LOGIN_USER ]]; then
        if [[ -n ${SUDO_USER:-} && ${SUDO_USER:-} != root ]]; then
            LOGIN_USER=$SUDO_USER
        else
            LOGIN_USER=$(logname 2> /dev/null || true)
            LOGIN_USER=${LOGIN_USER:-root}
        fi
    fi
    getent passwd "$LOGIN_USER" > /dev/null || die "Account '$LOGIN_USER' does not exist (see --user)"
}

# With StrictModes, sshd ignores a key file that someone else could rewrite
path_is_private() {
    local path=$1 user=$2 mode owner
    mode=$(path_mode "$path")
    owner=$(path_owner "$path")
    [[ -n $mode && -n $owner ]] || return 1
    [[ $owner == "$user" || $owner == root ]] || return 1
    ((8#$mode & 8#022)) && return 1
    return 0
}

# Counts the public keys that open a normal session for an account, the way
# sshd would accept them. Sets KEY_COUNT, and KEY_PROBLEM when it is zero.
count_usable_keys() {
    local user=$1 home patterns pattern file line found_file=false
    KEY_COUNT=0
    KEY_PROBLEM=""

    if [[ $(effective pubkeyauthentication) == no ]]; then
        KEY_PROBLEM="public key login is switched off (PubkeyAuthentication no)"
        return
    fi
    home=$(getent passwd "$user" | cut -d: -f6)
    if [[ -z $home ]]; then
        KEY_PROBLEM="account '$user' has no home directory"
        return
    fi
    patterns=$(effective authorizedkeysfile)
    patterns=${patterns:-.ssh/authorized_keys}

    for pattern in $patterns; do
        [[ $pattern == none ]] && continue
        file=${pattern//%h/$home}
        file=${file//%u/$user}
        file=${file//%%/%}
        [[ $file == /* ]] || file="$home/$file"
        [[ -f $file && -r $file ]] || continue
        found_file=true
        if [[ $(effective strictmodes) != no ]]; then
            if ! path_is_private "$file" "$user" || ! path_is_private "$(dirname "$file")" "$user" \
                || ! path_is_private "$home" "$user"; then
                KEY_PROBLEM="sshd ignores $file: it, its directory or $home is writable by other accounts (chmod go-w)"
                continue
            fi
        fi
        while IFS= read -r line || [[ -n $line ]]; do
            [[ $line =~ ^[[:space:]]*(#|$) ]] && continue
            # A key tied to one command (backup, deploy) is not a way in
            [[ $line == *'command="'* ]] && continue
            if printf '%s\n' "$line" | ssh-keygen -l -f - > /dev/null 2>&1; then
                KEY_COUNT=$((KEY_COUNT + 1))
            fi
        done < "$file"
    done

    if [[ $KEY_COUNT -eq 0 && -z $KEY_PROBLEM ]]; then
        if [[ $found_file == true ]]; then
            KEY_PROBLEM="no valid public key in the authorized_keys of '$user'"
        else
            KEY_PROBLEM="'$user' has no authorized_keys file"
        fi
    fi
}

reload_sshd() {
    local unit
    for unit in ssh sshd; do
        if systemctl is-active --quiet "$unit" 2> /dev/null; then
            systemctl reload "$unit"
            return
        fi
    done
    # Socket activated (recent Ubuntu): the next connection starts sshd with
    # the files on disk, there is nothing to reload
    systemctl is-active --quiet ssh.socket 2> /dev/null
}

check_ssh() {
    step "SSH daemon"

    if ! command -v sshd > /dev/null 2>&1; then
        log_info "No OpenSSH server on this machine"
        record "SSH daemon" SKIPPED "no OpenSSH server"
        return
    fi
    SSH_PRESENT=true
    if ! load_sshd_config; then
        log_error "sshd -T could not read the configuration: ${SSHD_ERROR}"
        record "SSH daemon" WEAK "configuration unreadable (sshd -T)"
        return
    fi

    # The real port(s), for the firewall and fail2ban
    local ports port
    ports=$(awk 'tolower($1) == "port" && $2 ~ /^[0-9]+$/ { printf "%s ", $2 }' <<< "$SSHD_EFFECTIVE")
    SSH_PORTS=${ports% }
    SSH_PORTS=${SSH_PORTS:-22}

    local i value weak=""
    for ((i = 0; i < ${#SSH_NAMES[@]}; i++)); do
        value=$(ssh_value "${SSH_NAMES[i]}")
        if ssh_ok "${SSH_NAMES[i]}" "$value"; then
            log_success "${SSH_NAMES[i]} ${value}"
        else
            log_warn "${SSH_NAMES[i]} is '${value}': ${SSH_WHY[i]}"
            weak="${weak:+$weak, }${SSH_NAMES[i]} ${value}"
        fi
    done
    for port in $SSH_PORTS; do
        log_info "Listening on port ${port}"
    done
    if grep -Eiq '^[[:space:]]*Match[[:space:]]' "$SSHD_CONFIG" "$SSHD_DROPIN_DIR"/*.conf 2> /dev/null; then
        log_info "Match blocks exist: what they set for some users or addresses is not checked here"
    fi

    if [[ -z $weak ]]; then
        record "SSH daemon" OK "keys only, root by key, port ${SSH_PORTS// /, }"
        return
    fi
    if [[ $MODE == check ]]; then
        record "SSH daemon" WEAK "$weak"
        return
    fi
    fix_ssh "$weak"
}

fix_ssh() {
    local weak=$1 dropin="$SSHD_DROPIN_DIR/$SSHD_DROPIN_NAME"
    local i name lockout_weak=false keep_lockout=true

    detect_login_user
    count_usable_keys "$LOGIN_USER"

    for name in "${SSH_LOCKOUT[@]}"; do
        ssh_ok "$name" "$(ssh_value "$name")" || lockout_weak=true
    done
    if [[ $lockout_weak == true ]]; then
        if [[ $KEY_COUNT -gt 0 ]]; then
            log_success "${KEY_COUNT} public key(s) let '${LOGIN_USER}' in: password login can go"
        else
            keep_lockout=false
            log_error "Password login is NOT being switched off: ${KEY_PROBLEM}."
            log_info "Without a working key for '${LOGIN_USER}' you would be locked out. From your computer:"
            log_info "    ${CYAN}ssh-copy-id ${LOGIN_USER}@<this server>${NC}   then run this script again"
            log_info "(you log in with another account? say which: --user NAME)"
        fi
    fi

    # Lines to write: the weak settings, plus what an earlier run already
    # wrote (a line is never taken back). A setting that is already fine is
    # left to whoever set it: it may be stricter than ours. Without a key,
    # the three lockout settings are left out.
    local lines="" useful=false already
    for ((i = 0; i < ${#SSH_NAMES[@]}; i++)); do
        name=${SSH_NAMES[i]}
        already=false
        grep -Eiq "^[[:space:]]*${name}[[:space:]]" "$dropin" 2> /dev/null && already=true
        if ssh_ok "$name" "$(ssh_value "$name")"; then
            [[ $already == true ]] && lines+="${name} ${SSH_WANT[i]}"$'\n'
            continue
        fi
        case " ${SSH_LOCKOUT[*]} " in
            *" $name "*) [[ $keep_lockout == true || $already == true ]] || continue ;;
        esac
        lines+="${name} ${SSH_WANT[i]}"$'\n'
        useful=true
    done
    # Older OpenSSH: the previous name of KbdInteractiveAuthentication
    if [[ $lines == *KbdInteractiveAuthentication* && -n $(effective challengeresponseauthentication) ]]; then
        lines+="ChallengeResponseAuthentication no"$'\n'
    fi

    # Nothing would change: only the refused settings are weak
    if [[ $useful != true ]]; then
        record "SSH daemon" WEAK "${weak} (kept: no public key for ${LOGIN_USER})"
        return
    fi

    log_info "Would write ${dropin}:"
    printf '%s' "$lines" | sed 's/^/        /'
    if [[ $lines == *MaxAuthTries* ]]; then
        log_info "With several keys in your SSH agent, connect with ${CYAN}ssh -o IdentitiesOnly=yes${NC}"
    fi

    case $MODE in
        yes)
            if [[ $FIX_SSH != true ]]; then
                log_info "Left as is: --yes does not touch sshd unless --ssh is given too"
                record "SSH daemon" WEAK "${weak} (run with --yes --ssh, or without option)"
                return
            fi
            ;;
        *)
            if ! confirm "Write this file and reload sshd? (this session stays open)" n; then
                record "SSH daemon" WEAK "${weak} (left as is)"
                return
            fi
            ;;
    esac

    apply_ssh_dropin "$lines" "$weak"
}

apply_ssh_dropin() {
    local lines=$1 weak=$2 dropin="$SSHD_DROPIN_DIR/$SSHD_DROPIN_NAME"
    local main_backup="" had_dropin=false tmp error

    mkdir -p "$SSHD_DROPIN_DIR" || {
        record "SSH daemon" WEAK "${weak} (cannot create ${SSHD_DROPIN_DIR})"
        return
    }

    # sshd_config that never reads the directory: add the Include at its
    # very top, so that the drop-ins are still read first
    if ! sshd_includes_dropins; then
        main_backup="${SSHD_CONFIG}.before-trackarr"
        if ! cp -p "$SSHD_CONFIG" "$main_backup" || ! tmp=$(mktemp "${SSHD_CONFIG}.XXXXXX"); then
            rm -f "$main_backup"
            record "SSH daemon" WEAK "${weak} (cannot write next to ${SSHD_CONFIG})"
            return
        fi
        {
            echo "# Added by Trackarr (scripts/harden-host.sh): read the drop-ins first"
            echo "Include ${SSHD_DROPIN_DIR}/*.conf"
            echo ""
            cat "$SSHD_CONFIG"
        } > "$tmp"
        chmod "$(path_mode "$SSHD_CONFIG")" "$tmp"
        mv -f "$tmp" "$SSHD_CONFIG"
        log_info "${SSHD_CONFIG} did not read ${SSHD_DROPIN_DIR}: Include added at its top (copy: ${main_backup})"
    fi

    if [[ -f $dropin ]]; then
        had_dropin=true
        cp -p "$dropin" "${dropin}.previous"
    fi
    # Written under a name sshd does not read, then renamed over the real one
    {
        echo "# Written by Trackarr (scripts/harden-host.sh)."
        echo "# sshd keeps the first value it reads and reads this directory in name"
        echo "# order: this file is named to come first. Delete it and reload sshd to undo."
        printf '%s' "$lines"
    } > "${dropin}.new"
    chmod 644 "${dropin}.new"
    mv -f "${dropin}.new" "$dropin"

    undo_ssh_change() {
        if [[ $had_dropin == true ]]; then
            mv -f "${dropin}.previous" "$dropin"
        else
            rm -f "$dropin"
        fi
        if [[ -n $main_backup ]]; then
            mv -f "$main_backup" "$SSHD_CONFIG"
        fi
    }

    # Never reload a configuration sshd itself refuses
    if ! error=$(sshd -t 2>&1); then
        undo_ssh_change
        log_error "sshd refused the new configuration: nothing was changed"
        printf '%s\n' "$error" | sed 's/^/      /' >&2
        record "SSH daemon" WEAK "${weak} (sshd -t refused the change)"
        return
    fi

    # What sshd now reads from disk: a value set earlier elsewhere still wins
    local i name value still=""
    load_sshd_config
    for ((i = 0; i < ${#SSH_NAMES[@]}; i++)); do
        name=${SSH_NAMES[i]}
        [[ $lines == *"$name "* ]] || continue
        value=$(ssh_value "$name")
        if ! ssh_ok "$name" "$value"; then
            still="${still:+$still, }${name} ${value}"
            log_warn "${name} is still '${value}': set earlier in $(who_sets "$name"). Remove that line, then run this script again."
        fi
    done

    if reload_sshd; then
        log_success "sshd reloaded (open sessions are not cut)"
    else
        log_warn "Could not reload sshd: run ${CYAN}systemctl reload ssh${NC}"
    fi

    echo ""
    log_warn "${BOLD}Keep this session open.${NC} In a NEW terminal, check that you still get in:"
    echo -e "        ${CYAN}ssh ${LOGIN_USER}@<this server>${NC}"
    if [[ $MODE == ask ]]; then
        if ! confirm_explicit "Did the new session open? (n puts the previous configuration back)"; then
            undo_ssh_change
            if sshd -t > /dev/null 2>&1 && reload_sshd; then
                log_success "Previous sshd configuration restored and reloaded"
            else
                log_error "Restored the files but could not reload sshd: run systemctl reload ssh"
            fi
            record "SSH daemon" WEAK "${weak} (restored at your request)"
            return
        fi
    else
        log_info "Undo: ${CYAN}rm ${dropin} && systemctl reload ssh${NC}"
    fi
    rm -f "${dropin}.previous"

    if [[ -n $still ]]; then
        record "SSH daemon" WEAK "${still} (set earlier in another file)"
    else
        load_sshd_config
        local left="" j
        for ((j = 0; j < ${#SSH_NAMES[@]}; j++)); do
            value=$(ssh_value "${SSH_NAMES[j]}")
            ssh_ok "${SSH_NAMES[j]}" "$value" || left="${left:+$left, }${SSH_NAMES[j]} ${value}"
        done
        if [[ -n $left ]]; then
            record "SSH daemon" WEAK "${left} (kept: no public key for ${LOGIN_USER})"
        else
            record "SSH daemon" FIXED "$(basename "$dropin") written, sshd reloaded"
        fi
    fi
}

# =============================================================================
# BRUTE-FORCE PROTECTION
# =============================================================================
fail2ban_jail_active() {
    command -v fail2ban-client > /dev/null 2>&1 && fail2ban-client status sshd > /dev/null 2>&1
}

check_bruteforce() {
    step "Brute-force protection"

    if [[ $SSH_PRESENT != true ]]; then
        log_info "No SSH server to protect"
        record "Brute-force protection" SKIPPED "no OpenSSH server"
        return
    fi

    # CrowdSec does the same job: do not stack fail2ban on top of it
    if command -v cscli > /dev/null 2>&1 && systemctl is-active --quiet crowdsec 2> /dev/null; then
        local bouncers
        if bouncers=$(cscli bouncers list -o raw 2> /dev/null); then
            if [[ $(tail -n +2 <<< "$bouncers" | grep -c .) -gt 0 ]]; then
                log_success "CrowdSec is running with a bouncer: fail2ban is not needed"
                record "Brute-force protection" OK "CrowdSec"
            else
                log_warn "CrowdSec is running without a bouncer: it sees attacks but blocks nothing"
                log_info "Install one: ${CYAN}apt install crowdsec-firewall-bouncer-nftables${NC}"
                record "Brute-force protection" WEAK "CrowdSec without a bouncer"
            fi
        else
            log_success "CrowdSec is running (its bouncers could not be listed: check ${CYAN}cscli bouncers list${NC})"
            record "Brute-force protection" OK "CrowdSec (bouncer not verified)"
        fi
        return
    fi

    if fail2ban_jail_active; then
        log_success "fail2ban bans addresses that keep failing SSH logins (sshd jail)"
        record "Brute-force protection" OK "fail2ban, sshd jail"
        return
    fi

    local state="fail2ban not installed"
    if command -v fail2ban-client > /dev/null 2>&1; then
        state="fail2ban installed, sshd jail not running"
        log_warn "fail2ban is installed but its sshd jail is not running: nothing gets banned"
    else
        log_warn "Nothing bans the addresses that keep guessing SSH logins (no fail2ban, no CrowdSec)"
    fi
    if ! should_fix "Install fail2ban and switch its sshd jail on?" y; then
        record "Brute-force protection" WEAK "$state"
        return
    fi

    # python3-systemd: the jail reads the journal (recent Debian has no auth.log)
    apt_install fail2ban python3-systemd || {
        record "Brute-force protection" WEAK "${state} (install failed, see ${LOG_FILE})"
        return
    }
    mkdir -p "$(dirname "$FAIL2BAN_JAIL")"
    cat > "$FAIL2BAN_JAIL" << EOF
# Written by Trackarr (scripts/harden-host.sh)
[sshd]
enabled = true
port = ${SSH_PORTS// /,}
backend = systemd
maxretry = 5
findtime = 10m
bantime = 1h
EOF
    run "Starting fail2ban" bash -c "systemctl enable fail2ban && systemctl restart fail2ban" || {
        record "Brute-force protection" WEAK "fail2ban does not start (see ${LOG_FILE})"
        return
    }
    for _ in 1 2 3 4 5 6 7 8 9 10; do
        fail2ban_jail_active && break
        sleep 1
    done
    if fail2ban_jail_active; then
        log_success "sshd jail running: 5 failures in 10 minutes ban an address for an hour"
        record "Brute-force protection" FIXED "fail2ban installed, sshd jail on"
    else
        log_error "The sshd jail did not start: ${CYAN}fail2ban-client status sshd${NC}, ${CYAN}journalctl -u fail2ban${NC}"
        record "Brute-force protection" WEAK "sshd jail not running"
    fi
}

# =============================================================================
# AUTOMATIC SECURITY UPDATES
# =============================================================================
auto_updates_on() {
    local value
    dpkg-query -W -f='${Status}' unattended-upgrades 2> /dev/null | grep -q 'ok installed' || return 1
    value=$(apt-config dump APT::Periodic::Unattended-Upgrade 2> /dev/null \
        | sed -n 's/.*"\([^"]*\)";.*/\1/p' | tail -n 1)
    [[ -n $value && $value != 0 ]] || return 1
    systemctl is-enabled --quiet apt-daily-upgrade.timer 2> /dev/null
}

check_auto_updates() {
    step "Automatic security updates"

    if auto_updates_on; then
        log_success "unattended-upgrades installs security updates every day"
        record "Security updates" OK "unattended-upgrades"
        return
    fi
    log_warn "Security updates wait for someone to run apt by hand (unattended-upgrades is off)"
    if ! should_fix "Install unattended-upgrades and switch daily security updates on?" y; then
        record "Security updates" WEAK "not automatic"
        return
    fi

    apt_install unattended-upgrades || {
        record "Security updates" WEAK "install failed (see ${LOG_FILE})"
        return
    }
    cat > "$AUTO_UPGRADES" << 'EOF'
// Written by Trackarr (scripts/harden-host.sh)
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
    run "Enabling the daily update timers" systemctl enable --now apt-daily.timer apt-daily-upgrade.timer || true
    if auto_updates_on; then
        log_info "It never reboots by itself: a new kernel still needs a reboot you choose (see below)"
        record "Security updates" FIXED "unattended-upgrades on"
    else
        record "Security updates" WEAK "still off (see ${LOG_FILE})"
    fi
}

# =============================================================================
# FIREWALL
# =============================================================================
# Whether an ALLOW or LIMIT rule already covers a port, whatever its source:
# "22/tcp", "22", "80,443/tcp", the OpenSSH profile for port 22, and
# "Anywhere" (everything from one address or interface, a VPN for instance).
# A port reachable from some places only counts as covered: opening it to
# everyone on top would undo that choice.
ufw_covers() {
    awk -v port="$1" -v proto="$2" '
        {
            line = $0
            gsub(/\(v6\)/, "", line)
            sub(/ on [^ ]+/, "", line)
            n = split(line, f, " ")
            if (n < 2 || f[2] !~ /^(ALLOW|LIMIT)/) next
            to = f[1]
            if (to == "Anywhere") found = 1
            if (to == "OpenSSH" && port == 22 && proto == "tcp") found = 1
            p = to; pr = ""
            if (index(to, "/")) { p = substr(to, 1, index(to, "/") - 1); pr = substr(to, index(to, "/") + 1) }
            if (pr != "" && pr != proto) next
            m = split(p, list, ",")
            for (i = 1; i <= m; i++) if (list[i] == port) found = 1
        }
        END { exit !found }
    ' <<< "$UFW_STATUS"
}

# Ports listening on a public address besides SSH and the web: ufw would
# close them. Docker-published ports are left out (they go around ufw).
other_listeners() {
    command -v ss > /dev/null 2>&1 || return 0
    ss -H -ltnup 2> /dev/null | awk -v ssh=" $SSH_PORTS " '
        /docker-proxy/ { next }
        {
            proto = $1; addr = $5
            port = addr; sub(/.*:/, "", port)
            host = addr; sub(/:[^:]*$/, "", host)
            if (host ~ /^127\./ || host == "[::1]" || host ~ /%lo/) next
            if (proto == "tcp" && (index(ssh, " " port " ") || port == 80 || port == 443)) next
            if (proto == "udp" && (port == 443 || port == 68 || port == 546 || port == 5353)) next
            name = ""
            if (match($0, /\(\("[^"]*"/)) name = " (" substr($0, RSTART + 3, RLENGTH - 4) ")"
            print proto "/" port name
        }
    ' | sort -u
}

check_firewall() {
    step "Firewall"
    local docker_note="Ports published by Docker (80 and 443 for Caddy) go around ufw: it guards everything else"

    if ! command -v ufw > /dev/null 2>&1; then
        if systemctl is-active --quiet firewalld 2> /dev/null; then
            log_success "firewalld is active (not managed by this script)"
            record "Firewall" OK "firewalld"
            return
        fi
        log_warn "No firewall: every port a program opens is reachable from the internet"
        if ! should_fix "Install ufw?" y; then
            record "Firewall" WEAK "no firewall"
            return
        fi
        apt_install ufw || {
            record "Firewall" WEAK "ufw install failed (see ${LOG_FILE})"
            return
        }
    fi

    UFW_STATUS=$(ufw status 2> /dev/null)
    local active=false port rule needed="" missing=""
    grep -q '^Status: active' <<< "$UFW_STATUS" && active=true
    for port in $SSH_PORTS; do
        needed+="${port}/tcp "
    done
    # No rule for UDP 443 (HTTP/3, off by default): Docker publishes it past ufw
    needed+="80/tcp 443/tcp"
    for rule in $needed; do
        ufw_covers "${rule%/*}" "${rule#*/}" || missing+="${rule} "
    done
    missing=${missing% }

    if [[ $active == true && -z $missing ]]; then
        log_success "ufw is active: SSH (port ${SSH_PORTS// /, }), 80 and 443 allowed"
        log_info "$docker_note"
        record "Firewall" OK "ufw active"
        return
    fi

    if [[ $active == true ]]; then
        # On a firewall that is already on, only the web rules get added. No
        # SSH rule there is a choice (console, VPN): say it, never open it.
        local web_missing="" ssh_missing=""
        for rule in $missing; do
            case $rule in
                80/tcp | 443/tcp) web_missing+="${rule} " ;;
                *) ssh_missing+="${rule} " ;;
            esac
        done
        web_missing=${web_missing% }
        ssh_missing=${ssh_missing% }
        if [[ -n $ssh_missing ]]; then
            log_info "ufw is active and no rule allows SSH (${ssh_missing}): new SSH connections are refused"
            log_info "If that is not what you want: ${CYAN}ufw allow ${ssh_missing%% *}${NC}"
        fi
        if [[ -z $web_missing ]]; then
            record "Firewall" OK "ufw active (no SSH rule: ${ssh_missing})"
        elif should_fix "ufw is active without a rule for ${web_missing}. Add it?" y; then
            for rule in $web_missing; do
                run "Allowing ${rule}" ufw allow "$rule" || true
            done
            record "Firewall" FIXED "rules added: ${web_missing}"
        else
            log_info "ufw is active, without a rule for: ${web_missing}"
            record "Firewall" OK "ufw active (no rule for ${web_missing})"
        fi
        log_info "$docker_note"
        return
    fi

    log_warn "ufw is installed but switched off: nothing is filtered"
    if [[ $MODE == check ]]; then
        record "Firewall" WEAK "ufw inactive"
        return
    fi

    # Switching it on closes whatever else listens: say what, never guess
    local others
    others=$(other_listeners)
    if [[ -n $others ]]; then
        log_warn "Also listening now, and closed once ufw is on (allow what you need first, e.g. ufw allow 51820/udp):"
        printf '%s\n' "$others" | sed 's/^/        /'
        if [[ $MODE == yes ]]; then
            log_info "Left off: other services listen on this machine. Enable it yourself once they are allowed."
            record "Firewall" WEAK "ufw inactive (other services listen, see above)"
            return
        fi
        if ! confirm "Switch ufw on anyway, with only SSH, 80 and 443 allowed?" n; then
            record "Firewall" WEAK "ufw inactive (left as is)"
            return
        fi
    elif ! should_fix "Switch ufw on, allowing SSH (port ${SSH_PORTS// /, }), 80 and 443 only?" y; then
        record "Firewall" WEAK "ufw inactive (left as is)"
        return
    fi

    # Rules first, then enable: SSH stays reachable throughout
    local failed=false
    for rule in $missing; do
        run "Allowing ${rule}" ufw allow "$rule" || failed=true
    done
    if [[ $failed == true ]]; then
        record "Firewall" WEAK "a rule could not be added: ufw left off (see ${LOG_FILE})"
        return
    fi
    if run "Enabling ufw" ufw --force enable; then
        log_info "$docker_note"
        record "Firewall" FIXED "ufw on: SSH, 80, 443"
    else
        record "Firewall" WEAK "ufw could not be enabled (see ${LOG_FILE})"
    fi
}

# =============================================================================
# PENDING UPDATES AND REBOOT (information only)
# =============================================================================
check_pending() {
    step "Updates and reboot"

    local simulation total security stamp age=""
    simulation=$(apt-get -s -o Debug::NoLocking=true upgrade 2> /dev/null)
    total=$(grep -c '^Inst ' <<< "$simulation")
    security=$(grep -ci '^Inst .*security' <<< "$simulation")
    stamp=$(stat -c %Y /var/lib/apt/periodic/update-success-stamp 2> /dev/null \
        || stat -c %Y /var/lib/apt/lists 2> /dev/null || true)
    if [[ $stamp =~ ^[0-9]+$ ]]; then
        age=", package lists refreshed $((($(date +%s) - stamp) / 86400)) day(s) ago"
    fi
    if [[ $total -eq 0 ]]; then
        log_success "No update waiting${age}"
        record "Pending updates" INFO "none${age}"
    else
        log_info "${total} update(s) waiting, ${security} of them security${age}: ${CYAN}apt update && apt upgrade${NC}"
        record "Pending updates" INFO "${total} waiting (${security} security)"
    fi

    local running newest="" kernel
    running=$(uname -r)
    for kernel in /boot/vmlinuz-*; do
        [[ -e $kernel ]] || continue
        newest=$(printf '%s\n%s\n' "$newest" "${kernel#/boot/vmlinuz-}" | sort -V | tail -n 1)
    done
    if [[ -f /var/run/reboot-required ]]; then
        log_info "A reboot is required to finish earlier updates (Trackarr starts again by itself)"
        record "Reboot" INFO "required"
    elif [[ -n $newest && $newest != "$running" ]]; then
        log_info "Kernel ${newest} is installed, ${running} is running: reboot to use it"
        record "Reboot" INFO "needed for kernel ${newest}"
    else
        log_success "No reboot needed"
        record "Reboot" INFO "not needed"
    fi
}

# =============================================================================
# SUMMARY
# =============================================================================
print_summary() {
    local i colour
    echo ""
    echo -e "  ${BOLD}Summary${NC}"
    for ((i = 0; i < ${#RESULT_ITEMS[@]}; i++)); do
        case ${RESULT_STATES[i]} in
            OK | FIXED) colour=$GREEN ;;
            WEAK) colour=$RED ;;
            *) colour=$DIM ;;
        esac
        printf '    %-24s ' "${RESULT_ITEMS[i]}"
        echo -e "${colour}$(printf '%-8s' "${RESULT_STATES[i]}")${NC}${RESULT_NOTES[i]}"
    done
    echo ""
    if [[ $WEAK_COUNT -eq 0 ]]; then
        echo -e "  ${GREEN}${BOLD}✓ Nothing weak found${NC}"
    elif [[ $MODE == check ]]; then
        echo -e "  ${YELLOW}!${NC} ${WEAK_COUNT} weak point(s). Fix them one by one: ${CYAN}sudo $SELF${NC}"
    else
        echo -e "  ${YELLOW}!${NC} ${WEAK_COUNT} weak point(s) left. Run this script again at any time."
    fi
    echo ""
}

usage() {
    cat << EOF
Trackarr host hardening check

Usage: sudo $SELF [options]

Options:
  (none)        Check, then ask before each change. Changes to sshd are
                never the default answer.
  -c, --check   Report only. Exit status 1 when something is weak.
  -y, --yes     Apply every fix that cannot lock you out: fail2ban,
                automatic security updates, firewall. sshd is left alone.
      --ssh     With --yes: harden sshd too, and only if a public key is
                in place for the account you log in with.
  -u, --user N  The account you log in with over SSH (default: detected
                from sudo, else root).
  -h, --help    Show this help

What it checks:
  SSH daemon    PasswordAuthentication no, KbdInteractiveAuthentication no,
                PermitRootLogin prohibit-password, X11Forwarding no,
                MaxAuthTries 3, written to ${SSHD_DROPIN_DIR}/${SSHD_DROPIN_NAME}
  Brute force   fail2ban with its sshd jail (or CrowdSec)
  Updates       unattended-upgrades (security updates, no automatic reboot)
  Firewall      ufw: SSH on its real port, 80/tcp, 443/tcp
  Information   updates waiting, reboot needed
EOF
}

# =============================================================================
# MAIN
# =============================================================================
main() {
    while [[ $# -gt 0 ]]; do
        case $1 in
            -c | --check) MODE=check ;;
            -y | --yes) MODE=yes ;;
            --ssh) FIX_SSH=true ;;
            -u | --user)
                [[ $# -ge 2 ]] || die "--user needs an account name"
                LOGIN_USER=$2
                shift
                ;;
            -h | --help)
                usage
                exit 0
                ;;
            *)
                usage
                exit 2
                ;;
        esac
        shift
    done
    if [[ $FIX_SSH == true && $MODE != yes ]]; then
        die "--ssh only makes sense with --yes (without option, the script asks)"
    fi

    [[ $EUID -eq 0 ]] || die "Run this script as root: sudo $SELF"
    local os_id="" os_like=""
    if [[ -f /etc/os-release ]]; then
        os_id=$(. /etc/os-release && echo "${ID:-}")
        os_like=$(. /etc/os-release && echo "${ID_LIKE:-}")
    fi
    case " $os_id $os_like " in
        *" debian "* | *" ubuntu "*) ;;
        *) die "This script supports Debian and Ubuntu only (found: ${os_id:-unknown})" ;;
    esac

    echo ""
    echo -e "  ${GREEN}${BOLD}Trackarr${NC} ${DIM}· host hardening check${NC}"
    # No terminal to ask on: report, change nothing
    if [[ $MODE == ask && ! -t 0 ]]; then
        MODE=check
        log_info "No terminal to ask on: reporting only (use --yes to apply the safe fixes)"
    fi
    # Never chmod the fallback: /dev/null must stay writable by everyone
    if [[ $MODE == check ]]; then
        LOG_FILE=/dev/null
    elif { : >> "$LOG_FILE"; } 2> /dev/null; then
        chmod 600 "$LOG_FILE"
    else
        LOG_FILE=/dev/null
    fi

    check_ssh
    check_bruteforce
    check_auto_updates
    check_firewall
    check_pending
    print_summary

    if [[ $MODE == check && $WEAK_COUNT -gt 0 ]]; then
        exit 1
    fi
    exit 0
}

# Sourced (tests): define the functions only. Read from a pipe
# (ssh host 'bash -s' < harden-host.sh), BASH_SOURCE is empty: run.
[[ "${BASH_SOURCE[0]:-$0}" != "$0" ]] && return 0

main "$@"
