#!/bin/bash
# =============================================================================
# Trackarr - Complete Server Installation Script
# =============================================================================
# Installs and configures Trackarr on a fresh server, or updates an existing
# install (secrets, data and monitoring pairing are kept).
# Supports: Ubuntu 20.04+, Debian 11+, CentOS 8+, RHEL 8+, Amazon Linux 2
#
# Usage: sudo ./install.sh [--yes] | --uninstall | --intro | --help
# =============================================================================

set -Ee

# =============================================================================
# CONFIGURATION
# =============================================================================
INSTALL_DIR="${INSTALL_DIR:-/opt/trackarr}"
REPO_URL="${REPO_URL:-https://github.com/florianjs/trackarr.git}"
# Empty: the latest release. "main" is the development version.
BRANCH="${BRANCH:-}"
LOG_FILE="${LOG_FILE:-/var/log/trackarr-install.log}"
DOCS_URL="https://florianjs.github.io/trackarr"

# Domain configuration (asked for if not set)
DOMAIN="${DOMAIN:-}"
TRACKER_DOMAIN="${TRACKER_DOMAIN:-}"
MONITORING_DOMAIN="${MONITORING_DOMAIN:-}"
ACME_EMAIL="${ACME_EMAIL:-}"
MONITORING_PASSWORD="${MONITORING_PASSWORD:-}"
# Paid registration (optional, see the Paid Registration guide)
MONERO_ENABLED="${MONERO_ENABLED:-}"
MONERO_DAEMON_ADDRESS="${MONERO_DAEMON_ADDRESS:-}"
MONERO_WALLET_RPC_URL="${MONERO_WALLET_RPC_URL:-}"
PAYMENT_CHECK_INTERVAL="${PAYMENT_CHECK_INTERVAL:-}"
# Bundled view-only wallet service (docker-compose.prod.yml, profile monero)
BUNDLED_MONERO_RPC="http://monero-wallet-rpc:18083"
# Nightly database backup (optional, see the Backup & Restore guide)
BACKUP_ENABLED="${BACKUP_ENABLED:-}"
BACKUP_AGE_RECIPIENT="${BACKUP_AGE_RECIPIENT:-}"
# Torrent posters from TMDB (optional, see the Posters guide)
TMDB_API_KEY="${TMDB_API_KEY:-}"
# Updates from the admin panel (optional, see Updating in the Getting Started guide)
WEB_UPDATE="${WEB_UPDATE:-}"
# Shared with the app container (docker-compose.prod.yml) and the update agent
UPDATE_STATE_DIR="/var/lib/trackarr-update"

# Database defaults
DB_NAME="${DB_NAME:-trackarr}"
DB_USER="${DB_USER:-tracker}"

# --yes, or no terminal to ask on: values come from the environment
ASSUME_YES=false

TOTAL_STEPS=12
STEP=0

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
    exit 1
}

# Runs a command with its output in the log file and a spinner on screen.
# On failure, shows the end of the log and stops the installation.
# The command runs in a subshell: it must not set variables for later steps.
run() {
    local desc=$1
    shift
    echo "=== $(date -u +%T) $desc" >> "$LOG_FILE"
    local status=0
    if [[ -t 1 ]]; then
        "$@" >> "$LOG_FILE" 2>&1 &
        local pid=$! i=0 frames='|/-\'
        while kill -0 "$pid" 2>/dev/null; do
            printf "\r  ${CYAN}%s${NC} %s" "${frames:i++%4:1}" "$desc"
            sleep 0.2
        done
        wait "$pid" || status=$?
        printf "\r\033[K"
    else
        "$@" >> "$LOG_FILE" 2>&1 || status=$?
    fi
    if [[ $status -ne 0 ]]; then
        log_error "$desc failed. Last lines of the log:"
        tail -n 20 "$LOG_FILE" | sed 's/^/      /' >&2
        die "Full log: $LOG_FILE"
    fi
    log_success "$desc"
}

trap 'log_error "Installation stopped (line $LINENO). Log: $LOG_FILE"' ERR

# Yes/no question. In --yes mode the default is the answer.
confirm() {
    local question=$1 default=${2:-n} answer hint="[y/N]"
    [[ $default == y ]] && hint="[Y/n]"
    if [[ $ASSUME_YES == true ]]; then
        [[ $default == y ]]
        return
    fi
    read -rp "  $question $hint " answer
    answer=${answer:-$default}
    [[ $answer =~ ^[Yy] ]]
}

# =============================================================================
# INTRO
# =============================================================================
# The Kraken rises under a full moon, in plain ASCII, computed live with awk:
# nothing is downloaded or installed for it.
# Arguments: columns, rows, first and last frame.
kraken_frames() {
    LC_ALL=C awk -v W="$1" -v H="$2" -v first="$3" -v N="$4" '
function clamp(v) { return v < 0 ? 0 : v > 1 ? 1 : v }
function ease(a, b, v) { v = clamp((v - a) / (b - a)); return v * v * (3 - 2 * v) }
function abs(v) { return v < 0 ? -v : v }
function noise(x, y,   i, j, a, b) {
  i = int(x); if (x < i) i--; j = int(y); if (y < j) j--
  x -= i; y -= j; x = x * x * (3 - 2 * x); y = y * y * (3 - 2 * y)
  i = ((i % 64) + 64) % 64; j = ((j % 64) + 64) % 64
  a = grain[i, j] * (1 - x) + grain[(i + 1) % 64, j] * x
  b = grain[i, (j + 1) % 64] * (1 - x) + grain[(i + 1) % 64, (j + 1) % 64] * x
  return a * (1 - y) + b * y
}
BEGIN {
  srand(7)
  for (i = 0; i < 64; i++) for (j = 0; j < 64; j++) grain[i, j] = rand()
  T = 2 * H; big = W >= 90 && H >= 26
  sea = 2 * int(H * .62); cx = W / 2 - .5
  R = sea * .43; if (R > W * .17) R = W * .17
  for (y = 0; y < sea; y++) for (x = 0; x < W; x++) if (rand() < .012) {
    star[y * W + x] = .15 + .4 * rand(); twinkle[y * W + x] = rand() * 6
  }
  # Clouds and waves are drawn once, then scroll: far cheaper than fresh noise.
  for (y = 0; y < sea; y++) for (x = 0; x < W + 30; x++)
    sky[x, y] = clamp((noise(x * .045, y * .13 + 5) * .6 + noise(x * .12, y * .3) * .4 - .5) * 4)
  for (y = sea; y < T; y++) {
    d = (y - sea + 1) / (T - sea)
    for (x = 0; x < W + 60; x++) { v = noise(x * (.22 - .1 * d), y * .9); wave[x, y] = v * v; spark[x, y] = noise(x * .5, y * 1.7) }
    for (x = 0; x < W; x++) { v = (x - cx) / (R * (.45 + 1.1 * d)); shine[x, y] = exp(-v * v) * (1.05 - .5 * d) }
  }
  # Craters and seas of the moon, once, in moon coordinates.
  for (y = -int(R) - 1; y <= R + 1; y++) for (x = -int(R) - 1; x <= R + 1; x++) {
    d = sqrt(x * x + y * y) / R
    v = noise(x / R * 2.6 + 20, y / R * 2.6 + 9) * .65 + noise(x / R * 6 + 3, y / R * 6 + 30) * .35
    moon[x, y] = d > 1 ? 0 : (v > .5 ? .92 : .5 + (v - .3) * 2) - .18 * d * d
  }
  split("235 236 23 23 29 66 72 79 115 158", deep, " ")
  split("236 238 59 65 108 151 194 230 231 231", pale, " ")
  split("234 235 236 23 24 30 66 109 152 195", flesh, " ")
  sky_ramp = " .:-=+*#%@"; sea_ramp = " .-~~==+*#"
  if (big) {
    n = 5
    L[1] = " _____ ____      _    ____ _  __    _    ____  ____"
    L[2] = "|_   _|  _ \\    / \\  / ___| |/ /   / \\  |  _ \\|  _ \\"
    L[3] = "  | | | |_) |  / _ \\| |   | \047 /   / _ \\ | |_) | |_) |"
    L[4] = "  | | |  _ <  / ___ \\ |___| . \\  / ___ \\|  _ <|  _ <"
    L[5] = "  |_| |_| \\_\\/_/   \\_\\____|_|\\_\\/_/   \\_\\_| \\_\\_| \\_\\"
    size = 53; mint = 33
  } else { n = 1; L[1] = "T R A C K A R R"; size = 15; mint = 11 }
  L[n + 1] = ""; tag = "Run a private tracker on your server."; L[n + 2] = tag; n += 2
  row = int(sea / 2 + (H - sea / 2 - n) / 2 + .5)
  for (f = first; f <= N; f++) draw(f / N, f)
}
# Follow the spine of a tentacle and stamp it, thick at the base, thin at the tip.
# side: 1 curls to the right, -1 to the left.
function tentacle(f, p, base, side, len, thick, rise, phase,   i, m, x, y, h, r, u, v, a, b, k, dx, dy, s, d, q, out) {
  if (rise <= 0) return
  m = 64; x = base; y = sea + 3 + (1 - rise) * len * .75; h = -1.75; gap = 0
  for (i = 0; i <= m; i++) {
    s = i / m; r = thick * (1 - s) ^ .75 + .55
    h += (.004 + .05 * s + .3 * s ^ 4) * (.55 + .45 * rise) + .006 * sin(p * 13 + phase - s * 5)
    dx = cos(h) * len / m; dy = sin(h) * len / m; x += side * dx; y += dy
    d = sqrt(dx * dx + dy * dy)
    for (b = -int(r + 1); b <= r + 1; b++) for (a = -int(r + 1); a <= r + 1; a++) {
      u = int(x + 200) - 200 + a; v = int(y + 200) - 200 + b
      if (u < 0 || u >= W || v < 0 || v >= sea) continue
      out = ((u - x) * (u - x) + (v - y) * (v - y)) / (r * r)
      if (out > 1) continue
      k = v * W + u
      if (stamp[k] == f && near[k] <= out) continue
      stamp[k] = f; near[k] = out
      # q: position across the arm, 1 on the inner side of the curl.
      q = ((u - x) * -dy * side + (v - y) * dx) / d / r
      skin[k] = q < -.3 ? .1 + (-q - .3) * .8 : r < 1.5 ? .3 : .045
      if (flash > 0) skin[k] += flash * .3 * abs(q)
    }
    # Suckers line the inner side, one every other row or so.
    if (r > 1.2 && (gap += d) > 2.6) {
      gap = 0; u = int(x + dy * -side * r * .62 + 200.5) - 200; v = int((y + dx * r * .62) / 2 + 200) - 200
      if (u >= 0 && u < W && v >= 0 && v < sea / 2) { k = v * W + u; cup[k] = f; cup_size[k] = r }
    }
  }
}
function head(x, y,   a, b, w) {  # The logo: a tall dome that widens into arms at the waterline.
  a = abs(x - cx) / R; b = (y - top) / R
  if (b < 0) return 0
  if (b < .62) { w = .56 * sqrt(1 - (1 - b / .62) ^ 2) }
  else if (b < 1) w = .56 - .1 * (b - .62) / .38
  else w = .46 + (b - 1) * 1.1
  if (a > w) return 0
  # Eyes slant down towards the middle.
  if (eyes > 0 && a > .1 && a < .4) {
    w = .86 - (a - .1) * .55
    if (b < w + .1 * eyes && b > w - .1 * eyes) return 2
  }
  return a > w - 1.3 / R ? 3 : 1
}
function light(k, x, y, p,   v, d, a, b, q, g) {
  kind = 0
  if (y >= sea) {
    kind = 1
    a = spark[x + s2, y]
    v = .24 * wave[x + s1, y] + up * shine[x, y] * (a > .5 ? .95 : .3) + .1 * flash
    # Foam where the arms and the head break the surface.
    if (y < sea + 2) for (b = 1; b <= foams; b++) {
      q = abs(x - foam[b]) / wide[b]; if (q < 1.4) v += (1.4 - q) * .6 * a * strength[b]
    }
    return v
  }
  if (stamp[k] == now) { kind = 2; return skin[k] }
  if (rising > 0) {
    q = head(x, y)
    if (q == 2) { kind = 4; return 1 }
    if (q == 3) { kind = 2; return .3 + .3 * flash }
    if (q) { kind = 2; return .05 * noise(x * .6, y * .6) + .12 * flash }
  }
  a = x - cx; b = y - my; d = sqrt(a * a + b * b) - R
  cloud = sky[x + s3, y]
  if (d <= 0) { kind = 3; return moon[int(a + 200.5) - 200, int(b + 200.5) - 200] * (1 - .55 * cloud) }
  v = (d < R ? .34 * exp(-d / (R * .2)) * up : 0) + cloud * (.1 * up + .42 * flash)
  if (k in star) v += star[k] * (1 - cloud) * (.6 + .4 * sin(p * 40 + twinkle[k])) * ease(0, .1, p)
  return v
}
function draw(p, f0, f,   x, y, u, l, v, c, s, o, last, line, blank, i, t, q, e, left, ku) {
  f = f0 + 1; now = f; s1 = int(p * 40); s2 = 50 - int(p * 45); s3 = int(p * 25); up = ease(.02, .3, p); my = sea * .5 + (1 - up) * (R + sea * .52)
  flash = p > .62 ? exp(-(p - .62) * 26) * (sin(p * 330) > -.4) : 0
  rising = ease(.4, .6, p); top = my - R * .52 + (1 - rising) * (sea - my + R)
  eyes = ease(.61, .65, p) * (abs(p - .93) < .012 ? .2 : 1)
  e = ease(.16, .5, p); q = ease(.26, .58, p)
  foams = 3
  reach = sea * 1.5; foam[1] = W * .15; wide[1] = R * .45; strength[1] = e; foam[2] = W * .85; wide[2] = R * .45; strength[2] = q
  foam[3] = cx; wide[3] = R * .8; strength[3] = rising
  tentacle(f, p, W * .15, 1, reach, R * .3, e, 0)
  tentacle(f, p, W * .85, -1, reach, R * .3, q, 1.2)
  o = "\033[?2026h" (f0 ? "\033[" H "A" : "")
  for (y = 0; y < H; y++) {
    line = ""; blank = ""; last = -1; i = y - row + 1
    t = i in L ? L[i] : ""; left = int((W - (i == n ? length(tag) : size)) / 2)
    for (x = 0; x < W; x++) {
      c = t != "" && x >= left ? substr(t, x - left + 1, 1) : ""
      if (c != "" && c != " ") {
        q = (p - .66 - .14 * (x - left) / length(t) - (i == n ? .08 : 0)) / .09
        if (q <= 0) c = ""
        else {
          if (q < .7) c = substr("#%*+=/\\<>|01", int(rand() * 12) + 1, 1)
          s = i == n ? (q < 1 ? 66 : 152) : x - left >= mint - 1 ? (q < 1 ? 72 : 122) : (q < 1 ? 245 : 231)
        }
      } else c = ""
      if (c == "") {
        u = light(y * 2 * W + x, x, y * 2, p); ku = kind
        l = light((y * 2 + 1) * W + x, x, y * 2 + 1, p)
        if (ku == 4) kind = 4
        v = (u + l) / 2
        if (y >= row - 1 && y < row + n) {  # Calm water behind the title.
          q = abs(x - cx) - size / 2; q = 1 - ease(.62, .72, p) * (1 - clamp(q / 10)); v *= q
        }
        # No water between the words
        if (t != "" && x >= left - 1 && x <= left + length(t) && p > .74 + .14 * (x - left) / length(t)) v = 0
        if (v < .05 && cup[y * W + x] != f) { blank = blank " "; continue }
        if (v > 1) v = 1
        i2 = 1 + int(sqrt(v) * 9.99)
        if (cup[y * W + x] == f) { c = cup_size[y * W + x] > 3 ? "O" : "o"; s = flash > .2 ? 231 : 152 }
        else if (kind == 4) { c = u > .9 && l > .9 ? "@" : u > .9 ? "\"" : "="; s = 214 }
        else {
          if (kind == 1) { c = substr(sea_ramp, 2 + int(v * 8.99), 1); s = deep[i2] }
          else {
            if (u > l * 2.5 && v < .55) c = substr("`\047\"^", 1 + int(v * 5.5), 1)
            else if (l > u * 2.5 && v < .55) c = substr(".,_", 1 + int(v * 4), 1)
            else c = substr(sky_ramp, 2 + int(v * 8.99), 1)
            s = kind == 3 || (kind == 0 && v > .2) ? pale[i2] : kind == 2 ? flesh[i2] : deep[i2]
          }
        }
      }
      if (s != last) { blank = blank "\033[38;5;" s "m"; last = s }
      line = line blank c; blank = ""
    }
    o = o line "\033[0m\033[K\n"
  }
  printf "%s\033[?2026l\036", o; fflush()
}
' < /dev/null 2> /dev/null || true
}

show_cursor() { printf '\033[?2026l\033[0m\033[?25h'; }

# About six seconds. Any key, or a slow machine or link, jumps to the last frame.
# Returns 1 when the terminal cannot show it.
intro() {
    [[ -t 1 && -z "${NO_COLOR:-}" && -z "${CI:-}" && "${TERM:-dumb}" != dumb ]] || return 1
    command -v awk > /dev/null || return 1
    local size rows columns last=120 frame key tty='' skip='' limit=$((SECONDS + 10))
    size=$(stty size < /dev/tty 2> /dev/null || true)
    [[ $size =~ ^([0-9]{1,4})\ ([0-9]{1,4})$ ]] || return 1
    rows=$((10#${BASH_REMATCH[1]} - 3)) columns=$((10#${BASH_REMATCH[2]} - 2))
    [[ $rows -ge 19 && $columns -ge 70 ]] || return 1
    if [[ $columns -gt 120 ]]; then columns=120; fi
    if [[ $rows -gt $((columns * 3 / 10)) ]]; then rows=$((columns * 3 / 10)); fi
    # Bash 4 or later is required for fractional read timeouts
    if [[ ${BASH_VERSINFO[0]} -ge 4 ]]; then tty=1; fi

    trap 'show_cursor; exit 130' INT
    trap 'show_cursor; exit 143' TERM
    printf '\n\033[?25l'
    while IFS= read -r -d $'\036' frame; do
        printf '%s' "$frame"
        if [[ -z $tty ]]; then
            sleep 0.04
        elif IFS= read -rsn1 -t 0.04 key < /dev/tty; then
            skip=1
        fi
        if [[ -n $skip || $SECONDS -ge $limit ]]; then
            # Drop the rest of an escape sequence: it must not answer a question
            while [[ -n $tty ]] && IFS= read -rsn1 -t 0.01 key < /dev/tty; do :; done
            kraken_frames "$columns" "$rows" "$last" "$last" | tr -d '\036'
            break
        fi
    done < <(kraken_frames "$columns" "$rows" 0 "$last")
    show_cursor
    trap - INT TERM
}

# =============================================================================
# INPUT
# =============================================================================
is_domain() {
    [[ $1 =~ ^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,}$ ]]
}

is_host_port() {
    [[ $1 =~ ^[A-Za-z0-9.-]+:[0-9]{1,5}$ ]]
}

is_email() {
    [[ $1 =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]]
}

# An age public key (the private one starts with AGE-SECRET-KEY-)
is_age_recipient() {
    [[ $1 =~ ^age1[a-z0-9]{50,}$ ]]
}

# A TMDB v3 API key (32 hex) or v4 read access token (JWT)
is_tmdb_key() {
    [[ $1 =~ ^[0-9a-fA-F]{32}$ || $1 =~ ^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$ ]]
}

# ask VAR "Label" default validator "error message"
ask() {
    local var=$1 label=$2 default=$3 validator=$4 message=$5 value
    while true; do
        if [[ -n $default ]]; then
            read -rp "  $label [$default]: " value
            value=${value:-$default}
        else
            read -rp "  $label: " value
        fi
        value=${value// /}
        if [[ -z $value ]]; then
            log_error "Required"
        elif ! $validator "$value"; then
            log_error "$message"
        else
            printf -v "$var" '%s' "$value"
            return
        fi
    done
}

# Value from an existing .env (always succeeds: a missing .env must not
# abort under set -e)
existing_value() {
    if [[ -f "$INSTALL_DIR/.env" ]]; then
        grep -m1 "^$1=" "$INSTALL_DIR/.env" | cut -d= -f2- || true
    fi
}

# Same, for a quoted value that may span several lines (JSON). As in Compose,
# an escaped quote does not end the value, and the last assignment wins: an
# earlier one can hold a client that was removed since.
existing_quoted_value() {
    if [[ -f "$INSTALL_DIR/.env" ]]; then
        awk -v name="$1=" -v single="'" '
            function closes(text) { gsub(/\\./, "", text); return index(text, quote) > 0 }
            !open && index($0, name) == 1 {
                $0 = substr($0, length(name) + 1)
                sub(/^[ \t]+/, "")
                value = $0 "\n"
                quote = substr($0, 1, 1)
                open = (quote == single || quote == "\"") && !closes(substr($0, 2))
                next
            }
            open { value = value $0 "\n"; if (closes($0)) open = 0 }
            END { printf "%s", value }
        ' "$INSTALL_DIR/.env"
    fi
}

# check_env_file PREVIOUS: stops, with the previous .env back in place, when
# Compose cannot read the one just written
check_env_file() {
    local error
    error=$(cd "$INSTALL_DIR" && docker compose -f docker-compose.prod.yml config --quiet 2>&1) && return 0
    log_error "Docker Compose cannot read the new $INSTALL_DIR/.env"
    # The message can quote the file, secrets included: log only, readable by root
    (umask 077 && printf '%s\n' "$error" > "$INSTALL_DIR/secrets/env-error.log") || true
    if [[ -n $1 ]]; then
        printf '%s' "${1%x}" > "$INSTALL_DIR/.env"
        log_error "The previous .env was put back and nothing was restarted. Check the values it holds"
    fi
    log_error "Details: $INSTALL_DIR/secrets/env-error.log"
    exit 1
}

random_string() {
    tr -dc 'A-Za-z0-9' < /dev/urandom | head -c "$1" || true
}

# =============================================================================
# PREFLIGHT CHECKS
# =============================================================================
preflight_checks() {
    step "Checking the server"

    [[ $EUID -eq 0 ]] || die "Run this script as root: sudo $0"
    { : > "$LOG_FILE"; } 2>/dev/null || LOG_FILE=/tmp/trackarr-install.log
    chmod 600 "$LOG_FILE" 2>/dev/null || true

    detect_os

    local ram disk
    ram=$(awk '/^MemTotal:/ {print int($2 / 1024)}' /proc/meminfo)
    disk=$(df -BG / | awk 'NR==2 {print $4}' | tr -d 'G')
    if [[ $ram -lt 1500 ]]; then
        log_warn "${ram} MB of RAM: 2 GB recommended, Trackarr may run slowly"
        confirm "Continue anyway?" n || exit 1
    else
        log_success "RAM: ${ram} MB"
    fi
    if [[ $disk -lt 10 ]]; then
        log_warn "${disk} GB of free disk: 10 GB recommended"
        confirm "Continue anyway?" n || exit 1
    else
        log_success "Free disk: ${disk} GB"
    fi

    # Caddy needs 80 and 443 for the certificates (Docker's own proxy is
    # fine: that is an earlier Trackarr install being updated)
    if command -v ss &> /dev/null; then
        local busy
        busy=$(ss -Hltnp 2>/dev/null | awk '$4 ~ /:(80|443)$/' | grep -v docker-proxy || true)
        if [[ -n $busy ]]; then
            log_warn "Ports 80/443 are already used by another program:"
            echo "$busy" | sed 's/^/      /'
            confirm "Continue anyway? (Caddy will fail to start)" n || exit 1
        else
            log_success "Ports 80 and 443 free"
        fi
    fi
}

detect_os() {
    if [[ -f /etc/os-release ]]; then
        . /etc/os-release
        OS=$ID
        VERSION=$VERSION_ID
    elif [[ -f /etc/redhat-release ]]; then
        OS="centos"
        VERSION=$(grep -oE '[0-9]+' /etc/redhat-release | head -1)
    else
        die "Unable to detect the operating system"
    fi

    case $OS in
        ubuntu|debian)
            PKG_UPDATE="apt-get update -qq"
            PKG_INSTALL="apt-get install -y -qq"
            ;;
        centos|rhel|fedora|rocky|almalinux)
            PKG_UPDATE="dnf check-update || true"
            PKG_INSTALL="dnf install -y -q"
            ;;
        amzn)
            PKG_UPDATE="yum check-update || true"
            PKG_INSTALL="yum install -y -q"
            ;;
        *)
            die "Unsupported operating system: $OS (Ubuntu, Debian, CentOS, RHEL, Rocky, Alma, Fedora, Amazon Linux)"
            ;;
    esac
    log_success "System: ${PRETTY_NAME:-$OS $VERSION}"
}

# The SSH port in use, so the firewall never locks the admin out
detect_ssh_port() {
    SSH_PORT=$(sshd -T 2>/dev/null | awk '/^port / {print $2; exit}' || true)
    SSH_PORT=${SSH_PORT:-22}
}

# =============================================================================
# CONFIGURATION QUESTIONS
# =============================================================================
prompt_configuration() {
    step "Configuration"

    # Re-run: the previous answers are the defaults
    KEEP_MONITORING_PASSWORD=""
    LEGACY_MONITORING=false
    BESZEL_ADMIN_EMAIL=""
    if [[ -f "$INSTALL_DIR/.env" ]]; then
        log_info "Existing install in $INSTALL_DIR: its settings are the defaults"
        DOMAIN=${DOMAIN:-$(existing_value DOMAIN)}
        TRACKER_DOMAIN=${TRACKER_DOMAIN:-$(existing_value TRACKER_DOMAIN)}
        MONITORING_DOMAIN=${MONITORING_DOMAIN:-$(existing_value MONITORING_DOMAIN)}
        ACME_EMAIL=${ACME_EMAIL:-$(existing_value ACME_EMAIL)}
        # Paid registration (optional): survives a re-run
        MONERO_WALLET_RPC_URL=${MONERO_WALLET_RPC_URL:-$(existing_value MONERO_WALLET_RPC_URL)}
        MONERO_DAEMON_ADDRESS=${MONERO_DAEMON_ADDRESS:-$(existing_value MONERO_DAEMON_ADDRESS)}
        PAYMENT_CHECK_INTERVAL=${PAYMENT_CHECK_INTERVAL:-$(existing_value PAYMENT_CHECK_INTERVAL)}
        if [[ -z $MONERO_ENABLED && ,$(existing_value COMPOSE_PROFILES), == *,monero,* ]]; then
            MONERO_ENABLED=true
        fi
        # The database name and the role the app connects with are those of
        # the existing install: scripts/db-split-role.sh may have changed
        # DB_USER, and a default here would lock the app out
        DB_USER=$(existing_value DB_USER)
        DB_USER=${DB_USER:-tracker}
        DB_NAME=$(existing_value DB_NAME)
        DB_NAME=${DB_NAME:-trackarr}
        # Backups (optional): the key and the nightly timer survive a re-run
        BACKUP_AGE_RECIPIENT=${BACKUP_AGE_RECIPIENT:-$(existing_value BACKUP_AGE_RECIPIENT)}
        # Posters (optional): the TMDB key survives a re-run
        TMDB_API_KEY=${TMDB_API_KEY:-$(existing_value TMDB_API_KEY)}
        if [[ -z $BACKUP_ENABLED ]] && systemctl is-enabled --quiet trackarr-backup.timer 2> /dev/null; then
            BACKUP_ENABLED=true
        fi
        # Updates from the admin panel (optional): the agent survives a re-run
        if [[ -z $WEB_UPDATE ]] && systemctl is-enabled --quiet trackarr-update.path 2> /dev/null; then
            WEB_UPDATE=true
        fi
        # Beszel only reads its login on the first start: keep it as is
        KEEP_MONITORING_PASSWORD=$(existing_value BESZEL_ADMIN_PASSWORD)
        BESZEL_ADMIN_EMAIL=$(existing_value BESZEL_ADMIN_EMAIL)
        # Installed before the Beszel login moved to .env: its account was
        # created in the Beszel UI, behind the old basic auth
        if [[ -z $KEEP_MONITORING_PASSWORD && -n $(existing_value MONITORING_PASSWORD_HASH) ]]; then
            LEGACY_MONITORING=true
        fi
    fi
    # Written by hand as TMDB_API_KEY="..." or followed by "# a comment": keep
    # the key only (its first word), as Compose reads it
    TMDB_API_KEY=${TMDB_API_KEY//[\"\']/}
    TMDB_API_KEY=${TMDB_API_KEY#"${TMDB_API_KEY%%[![:space:]]*}"}
    TMDB_API_KEY=${TMDB_API_KEY%%[[:space:]]*}

    if [[ $ASSUME_YES == true ]]; then
        [[ -n $DOMAIN ]] || die "DOMAIN is required with --yes (e.g. DOMAIN=example.com)"
        [[ -n $ACME_EMAIL ]] || die "ACME_EMAIL is required with --yes"
        TRACKER_DOMAIN=${TRACKER_DOMAIN:-announce.$DOMAIN}
        MONITORING_DOMAIN=${MONITORING_DOMAIN:-monitoring.$DOMAIN}
        local name
        for name in "$DOMAIN" "$TRACKER_DOMAIN" "$MONITORING_DOMAIN"; do
            is_domain "$name" || die "Not a valid domain: $name"
        done
        is_email "$ACME_EMAIL" || die "Not a valid email: $ACME_EMAIL"
        if [[ $MONERO_ENABLED == true ]]; then
            is_host_port "$MONERO_DAEMON_ADDRESS" \
                || die "MONERO_DAEMON_ADDRESS (host:port of a Monero node) is required with MONERO_ENABLED=true"
        fi
        if [[ -n $BACKUP_AGE_RECIPIENT ]]; then
            is_age_recipient "$BACKUP_AGE_RECIPIENT" \
                || die "BACKUP_AGE_RECIPIENT must be an age public key (age1...)"
        fi
        if [[ -n $TMDB_API_KEY ]]; then
            is_tmdb_key "$TMDB_API_KEY" \
                || die "TMDB_API_KEY must be a TMDB API key (32 hex characters) or read access token"
        fi
    else
        echo ""
        echo -e "  ${DIM}These names must point to this server (DNS A/AAAA records): Caddy${NC}"
        echo -e "  ${DIM}needs them for the HTTPS certificates. Press Enter to keep a default.${NC}"
        echo ""
        ask DOMAIN "Website domain (e.g. example.com)" "$DOMAIN" is_domain "Not a valid domain name"
        ask TRACKER_DOMAIN "Tracker (announce) domain" "${TRACKER_DOMAIN:-announce.$DOMAIN}" is_domain "Not a valid domain name"
        ask MONITORING_DOMAIN "Monitoring domain" "${MONITORING_DOMAIN:-monitoring.$DOMAIN}" is_domain "Not a valid domain name"
        ask ACME_EMAIL "Email for Let's Encrypt (expiry notices)" "$ACME_EMAIL" is_email "Not a valid email address"
        echo ""
        echo -e "  ${DIM}Paid registration: Bitcoin and Solana need nothing here (set them in Admin >${NC}"
        echo -e "  ${DIM}Payments). Monero runs a view-only wallet that needs a Monero node.${NC}"
        local monero_default=n
        [[ $MONERO_ENABLED == true ]] && monero_default=y
        if confirm "Accept Monero for paid registration?" "$monero_default"; then
            MONERO_ENABLED=true
            ask MONERO_DAEMON_ADDRESS "Monero node (host:port, e.g. node.example.com:18089)" "$MONERO_DAEMON_ADDRESS" is_host_port "Expected host:port"
        else
            MONERO_ENABLED=false
        fi
        echo ""
        echo -e "  ${DIM}Backups: a dump of the database every night in /var/backups/trackarr, kept${NC}"
        echo -e "  ${DIM}14 days. Without one, a dead disk or a bad update loses every account.${NC}"
        local backup_default=n key
        [[ $BACKUP_ENABLED == true ]] && backup_default=y
        if confirm "Back up the database every night?" "$backup_default"; then
            BACKUP_ENABLED=true
            echo -e "  ${DIM}Encrypt them with age (recommended): paste a public key (age1...) made with${NC}"
            echo -e "  ${DIM}age-keygen on your own computer. Enter alone: dumps are NOT encrypted.${NC}"
            while true; do
                read -rp "  age public key [${BACKUP_AGE_RECIPIENT:-none}]: " key
                key=${key// /}
                key=${key:-$BACKUP_AGE_RECIPIENT}
                if [[ -z $key ]] || is_age_recipient "$key"; then
                    BACKUP_AGE_RECIPIENT=$key
                    break
                fi
                log_error "Not an age public key (it starts with age1; never paste the AGE-SECRET-KEY)"
            done
        else
            BACKUP_ENABLED=false
        fi
        echo ""
        echo -e "  ${DIM}Updates: an admin can install a new release from the admin panel (password${NC}"
        echo -e "  ${DIM}and two-factor code asked again). A small root service on this server then${NC}"
        echo -e "  ${DIM}runs this installer for the newest release. Without it: updates over SSH.${NC}"
        local web_update_default=n
        [[ $WEB_UPDATE == true ]] && web_update_default=y
        if confirm "Allow updates from the admin panel?" "$web_update_default"; then
            WEB_UPDATE=true
        else
            WEB_UPDATE=false
        fi
        echo ""
        echo -e "  ${DIM}Posters: the server can fetch torrent posters from TMDB (free API key at${NC}"
        echo -e "  ${DIM}https://www.themoviedb.org/settings/api). Without one, posters are upload only.${NC}"
        local tmdb_key tmdb_hint="Enter to skip"
        [[ -n $TMDB_API_KEY ]] && tmdb_hint="Enter to keep the current one"
        while true; do
            read -rp "  TMDB API key for posters (${tmdb_hint}): " tmdb_key
            tmdb_key=${tmdb_key// /}
            if [[ -z $tmdb_key ]] || is_tmdb_key "$tmdb_key"; then
                TMDB_API_KEY=${tmdb_key:-$TMDB_API_KEY}
                break
            fi
            log_error "Not a TMDB API key (32 hex characters) or read access token"
        done
        if [[ -z $MONITORING_PASSWORD && -z $KEEP_MONITORING_PASSWORD && $LEGACY_MONITORING != true ]]; then
            while true; do
                read -rsp "  Monitoring login password, 8+ characters (Enter to generate one): " MONITORING_PASSWORD
                echo ""
                [[ -z $MONITORING_PASSWORD || ${#MONITORING_PASSWORD} -ge 8 ]] && break
                log_error "At least 8 characters"
            done
        fi
    fi

    BESZEL_ADMIN_EMAIL=${BESZEL_ADMIN_EMAIL:-$ACME_EMAIL}
    GENERATED_MONITORING_PASSWORD=false
    if [[ -n $KEEP_MONITORING_PASSWORD ]]; then
        MONITORING_PASSWORD=$KEEP_MONITORING_PASSWORD
    elif [[ $LEGACY_MONITORING == true ]]; then
        MONITORING_PASSWORD=""
    elif [[ -z $MONITORING_PASSWORD ]]; then
        MONITORING_PASSWORD=$(random_string 16)
        GENERATED_MONITORING_PASSWORD=true
    elif [[ ${#MONITORING_PASSWORD} -lt 8 ]]; then
        die "MONITORING_PASSWORD needs at least 8 characters"
    fi

    # Bundled wallet service: the app talks to it; switched off, forget it
    if [[ $MONERO_ENABLED == true ]]; then
        MONERO_WALLET_RPC_URL=${MONERO_WALLET_RPC_URL:-$BUNDLED_MONERO_RPC}
    elif [[ $MONERO_WALLET_RPC_URL == "$BUNDLED_MONERO_RPC" ]]; then
        MONERO_WALLET_RPC_URL=""
    fi
    if [[ -n $MONERO_WALLET_RPC_URL && ! $MONERO_WALLET_RPC_URL =~ ^https?://[^[:space:]]+$ ]]; then
        die "MONERO_WALLET_RPC_URL must be an http(s) URL: $MONERO_WALLET_RPC_URL"
    fi
    # 5 s to the Node.js timer limit (larger delays become 1 ms); at most 10
    # digits, so the arithmetic below cannot overflow
    if [[ -n $PAYMENT_CHECK_INTERVAL ]] && { [[ ! $PAYMENT_CHECK_INTERVAL =~ ^[0-9]{1,10}$ ]] \
        || (( 10#$PAYMENT_CHECK_INTERVAL < 5000 || 10#$PAYMENT_CHECK_INTERVAL > 2147483647 )); }; then
        die "PAYMENT_CHECK_INTERVAL must be milliseconds between 5000 and 2147483647"
    fi

    check_dns
}

# Let's Encrypt fails when a name does not point here: say so now, not
# after a ten-minute build
check_dns() {
    command -v getent &> /dev/null || return 0
    local public_ip name resolved problems=0
    public_ip=$(curl -fsS4 --max-time 5 https://api.ipify.org 2>/dev/null || true)
    echo ""
    for name in "$DOMAIN" "$TRACKER_DOMAIN" "$MONITORING_DOMAIN"; do
        resolved=$(getent ahostsv4 "$name" 2>/dev/null | awk 'NR==1 {print $1}' || true)
        if [[ -z $resolved ]]; then
            log_warn "$name does not resolve yet"
            problems=$((problems + 1))
        elif [[ -n $public_ip && $resolved != "$public_ip" ]]; then
            log_warn "$name points to $resolved, but this server is $public_ip"
            problems=$((problems + 1))
        else
            log_success "$name → $resolved"
        fi
    done
    if [[ $problems -gt 0 ]]; then
        log_info "HTTPS works once these records point here (Caddy keeps retrying)"
        confirm "Continue anyway?" y || exit 1
    fi
}

# What is about to happen, before anything is changed
confirm_plan() {
    local secrets="generated" password="generated (shown at the end)"
    [[ -f "$INSTALL_DIR/.env" ]] && secrets="kept from the existing .env"
    if [[ -n $KEEP_MONITORING_PASSWORD ]]; then
        password="unchanged"
    elif [[ $LEGACY_MONITORING == true ]]; then
        password="your existing Beszel account"
    elif [[ $GENERATED_MONITORING_PASSWORD != true ]]; then
        password="the one you entered"
    fi
    echo ""
    echo -e "  ${BOLD}Summary${NC}"
    echo -e "    Website              ${CYAN}https://${DOMAIN}${NC}"
    echo -e "    Announce URL         ${CYAN}https://${TRACKER_DOMAIN}/announce${NC}"
    echo -e "    Monitoring           ${CYAN}https://${MONITORING_DOMAIN}${NC}"
    echo -e "    Monitoring login     ${BESZEL_ADMIN_EMAIL} (password: ${password})"
    echo -e "    Let's Encrypt email  ${ACME_EMAIL}"
    echo -e "    Directory            ${INSTALL_DIR}"
    echo -e "    Secrets              ${secrets}"
    echo -e "    Firewall             allow SSH (port ${SSH_PORT}), HTTP and HTTPS only"
    if [[ $MONERO_ENABLED == true ]]; then
        echo -e "    Monero payments      view-only wallet, node ${MONERO_DAEMON_ADDRESS}"
    fi
    if [[ -n $TMDB_API_KEY ]]; then
        echo -e "    Posters              upload or TMDB"
    else
        echo -e "    Posters              upload only (no TMDB key)"
    fi
    if [[ $BACKUP_ENABLED != true ]]; then
        echo -e "    Backups              ${YELLOW}none${NC} (by hand: scripts/backup.sh)"
    elif [[ -n $BACKUP_AGE_RECIPIENT ]]; then
        echo -e "    Backups              every night, encrypted with age"
    else
        echo -e "    Backups              every night, ${YELLOW}not encrypted${NC}"
    fi
    if [[ $WEB_UPDATE == true ]]; then
        echo -e "    Updates              from the admin panel, or over SSH"
    else
        echo -e "    Updates              over SSH only"
    fi
    echo ""
    log_info "Next: install Docker if needed, build Trackarr (5-10 minutes) and start it."
    confirm "Proceed?" y || { log_info "Nothing was changed"; exit 0; }
}

# =============================================================================
# INSTALL SYSTEM DEPENDENCIES AND DOCKER
# =============================================================================
install_dependencies() {
    step "Installing Docker and system packages"

    run "Updating package lists" bash -c "$PKG_UPDATE"
    case $OS in
        ubuntu|debian)
            run "Installing curl, git and openssl" $PKG_INSTALL curl wget git openssl ca-certificates gnupg lsb-release
            ;;
        centos|rhel|fedora|rocky|almalinux)
            run "Installing curl, git and openssl" $PKG_INSTALL curl wget git openssl ca-certificates
            ;;
        amzn)
            run "Installing curl, git and openssl" $PKG_INSTALL curl wget git openssl
            ;;
    esac

    if command -v docker &> /dev/null && docker compose version &> /dev/null; then
        log_success "Docker $(docker --version | awk '{print $3}' | tr -d ',') already installed"
        return 0
    fi
    run "Installing Docker" install_docker
    run "Starting Docker" systemctl enable --now docker
}

install_docker() {
    case $OS in
        ubuntu|debian)
            # Remove old versions
            apt-get remove -y docker docker-engine docker.io containerd runc 2>/dev/null || true

            # Add Docker's official GPG key
            install -m 0755 -d /etc/apt/keyrings
            curl -fsSL "https://download.docker.com/linux/$OS/gpg" | gpg --dearmor --yes -o /etc/apt/keyrings/docker.gpg
            chmod a+r /etc/apt/keyrings/docker.gpg

            # Add the repository
            echo \
              "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/$OS \
              $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
              tee /etc/apt/sources.list.d/docker.list > /dev/null

            apt-get update -qq
            apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
            ;;

        centos|rhel|rocky|almalinux)
            dnf remove -y docker docker-client docker-client-latest docker-common docker-latest \
                docker-latest-logrotate docker-logrotate docker-engine 2>/dev/null || true

            dnf install -y dnf-plugins-core
            dnf config-manager --add-repo https://download.docker.com/linux/centos/docker-ce.repo
            dnf install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
            ;;

        fedora)
            dnf remove -y docker docker-client docker-client-latest docker-common docker-latest \
                docker-latest-logrotate docker-logrotate docker-selinux docker-engine-selinux docker-engine 2>/dev/null || true

            dnf install -y dnf-plugins-core
            dnf config-manager --add-repo https://download.docker.com/linux/fedora/docker-ce.repo
            dnf install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
            ;;

        amzn)
            yum remove -y docker docker-client docker-client-latest docker-common docker-latest \
                docker-latest-logrotate docker-logrotate docker-engine 2>/dev/null || true

            amazon-linux-extras install docker -y || yum install -y docker
            ;;
    esac
}

# =============================================================================
# CONFIGURE FIREWALL
# =============================================================================
configure_firewall() {
    step "Configuring the firewall"

    # No rule for UDP 443: HTTP/3 is off by default, and when it is on Docker
    # publishes the port past the firewall anyway (like 80 and 443)
    if command -v ufw &> /dev/null; then
        # Rules first, then enable: SSH stays reachable throughout
        run "Allowing SSH (port $SSH_PORT), HTTP and HTTPS" bash -c \
            "ufw allow $SSH_PORT/tcp && ufw allow 80/tcp && ufw allow 443/tcp"
        run "Enabling ufw" ufw --force enable
        return 0
    fi

    if command -v firewall-cmd &> /dev/null && systemctl is-active firewalld &> /dev/null; then
        run "Allowing SSH (port $SSH_PORT), HTTP and HTTPS" bash -c \
            "firewall-cmd --permanent --add-port=$SSH_PORT/tcp && firewall-cmd --permanent --add-service=http && firewall-cmd --permanent --add-service=https && firewall-cmd --reload"
        return 0
    fi

    log_warn "No firewall found (ufw or firewalld): allow only SSH, 80 and 443 yourself"
}

# =============================================================================
# CLONE OR UPDATE REPOSITORY
# =============================================================================

# The latest release published on the main branch, empty when there is none
# (a fork without tags). Pre-releases (v2.0.0-rc.1) do not count.
latest_release() {
    git describe --tags --abbrev=0 --match 'v[0-9]*' --exclude '*-*' origin/main 2> /dev/null || true
}

# Puts the local main branch on the latest release. Only forward: a copy that
# is already past it stays there, its database may have changed since.
use_latest_release() {
    local release
    release=$(latest_release)
    if [[ -z $release ]]; then
        log_warn "No release found in $REPO_URL: using the main branch"
        release=origin/main
    fi
    if git merge-base --is-ancestor HEAD "$release"; then
        run "Using $release" git merge --ff-only "$release"
    elif git merge-base --is-ancestor "$release" HEAD; then
        log_warn "This copy is already ahead of $release: not going back"
    else
        log_warn "This copy has commits that are not in $release: code NOT updated"
    fi
}

# Without a local main branch, "git checkout main" makes one at the tip of
# origin/main, past the latest release: start it from the code here instead
create_main_here() {
    ! git rev-parse -q --verify refs/heads/main > /dev/null || return 0
    # Another branch keeps its own commits: only leave a detached copy's here
    if git symbolic-ref -q HEAD > /dev/null; then
        git merge-base --is-ancestor HEAD origin/main || return 0
    fi
    run "Creating the main branch" git checkout -b main
    git branch -q --set-upstream-to=origin/main main
}

download_repository() {
    if [[ -n $BRANCH ]]; then
        run "Downloading Trackarr ($BRANCH)" git clone --branch "$BRANCH" "$REPO_URL" "$INSTALL_DIR"
        cd "$INSTALL_DIR"
        # A release, not a branch: the main branch starts there
        git symbolic-ref -q HEAD > /dev/null || create_main_here
        return
    fi
    run "Downloading Trackarr" git clone --branch main "$REPO_URL" "$INSTALL_DIR"
    cd "$INSTALL_DIR"
    local release
    release=$(latest_release)
    if [[ -z $release ]]; then
        log_warn "No release found in $REPO_URL: using the main branch"
        return
    fi
    # Still on the main branch, so that the documented update works
    run "Using $release" git reset --hard "$release"
}

setup_repository() {
    step "Getting Trackarr"

    if [[ -n $RUNNING_FROM_REPO ]]; then
        log_success "Using this copy: $INSTALL_DIR"
    elif [[ -d "$INSTALL_DIR/.git" ]]; then
        cd "$INSTALL_DIR"
        if [[ -n $BRANCH ]]; then
            run "Updating $INSTALL_DIR ($BRANCH)" bash -c "git fetch origin && git checkout '$BRANCH' && git pull origin '$BRANCH'"
        else
            run "Updating $INSTALL_DIR" git fetch --tags origin
            create_main_here
            run "Switching to the main branch" git checkout main
            use_latest_release
        fi
    elif [[ -d "$INSTALL_DIR" ]] && [[ "$(ls -A "$INSTALL_DIR")" ]]; then
        # Check if Dockerfile exists (valid installation)
        if [[ -f "$INSTALL_DIR/Dockerfile" ]]; then
            log_success "Using the copy in $INSTALL_DIR"
        else
            log_warn "$INSTALL_DIR exists, is not empty and holds no Trackarr install."
            [[ $ASSUME_YES != true ]] || die "Choose another INSTALL_DIR or empty this one"
            local reclone
            read -rp "  Delete everything in $INSTALL_DIR and download Trackarr there? (type 'yes'): " reclone
            [[ $reclone == "yes" ]] || die "Aborted: choose another INSTALL_DIR or empty this one"
            rm -rf "$INSTALL_DIR"
            download_repository
        fi
    else
        download_repository
    fi

    cd "$INSTALL_DIR"
}

# =============================================================================
# SECRETS AND ENVIRONMENT FILE
# =============================================================================
generate_secrets() {
    step "Preparing secrets and configuration"

    SECRETS_DIR="$INSTALL_DIR/secrets"
    mkdir -p "$SECRETS_DIR"
    chmod 700 "$SECRETS_DIR"

    # Re-running on an existing install keeps its secrets: new ones would no
    # longer open the database, and would void every session and IP hash
    REUSED_SECRETS=false
    if [[ -f "$INSTALL_DIR/.env" ]]; then
        REUSED_SECRETS=true
    fi

    # Database password (32 chars, alphanumeric)
    DB_PASSWORD=$(existing_value DB_PASSWORD)
    [[ -z "$DB_PASSWORD" ]] && DB_PASSWORD=$(openssl rand -base64 32 | tr -d '/+=' | head -c 32)
    echo -n "$DB_PASSWORD" > "$SECRETS_DIR/db_password.txt"

    # PostgreSQL administration role (superuser), separate from the role the
    # app connects with (DB_USER, which owns the database and nothing more).
    # New install: created from the start. Install from before that split:
    # no PG_SUPERUSER in its .env, DB_USER is still the superuser and stays so
    # here; scripts/db-split-role.sh moves it over.
    PG_SUPERUSER=$(existing_value PG_SUPERUSER)
    PG_SUPERUSER_PASSWORD=$(existing_value PG_SUPERUSER_PASSWORD)
    LEGACY_DB_ROLE=false
    if [[ $REUSED_SECRETS != true ]]; then
        PG_SUPERUSER=postgres
        PG_SUPERUSER_PASSWORD=$(openssl rand -base64 32 | tr -d '/+=' | head -c 32)
        [[ $DB_USER != "$PG_SUPERUSER" ]] || die "DB_USER cannot be '$PG_SUPERUSER': that is the administration role"
    elif [[ -z $PG_SUPERUSER || -z $PG_SUPERUSER_PASSWORD || $PG_SUPERUSER == "$DB_USER" ]]; then
        LEGACY_DB_ROLE=true
    fi

    # Redis password (32 chars)
    REDIS_PASSWORD=$(existing_value REDIS_PASSWORD)
    [[ -z "$REDIS_PASSWORD" ]] && REDIS_PASSWORD=$(openssl rand -base64 32 | tr -d '/+=' | head -c 32)
    echo -n "$REDIS_PASSWORD" > "$SECRETS_DIR/redis_password.txt"

    # IP hash secret (64 chars)
    IP_HASH_SECRET=$(existing_value IP_HASH_SECRET)
    [[ -z "$IP_HASH_SECRET" ]] && IP_HASH_SECRET=$(openssl rand -base64 64 | tr -d '/+=\n' | head -c 64)
    echo -n "$IP_HASH_SECRET" > "$SECRETS_DIR/ip_hash_secret.txt"

    # Token between the app and the tracker service's private API (64 chars)
    TRACKER_INTERNAL_TOKEN=$(existing_value TRACKER_INTERNAL_TOKEN)
    [[ -z "$TRACKER_INTERNAL_TOKEN" ]] && TRACKER_INTERNAL_TOKEN=$(openssl rand -hex 32)
    echo -n "$TRACKER_INTERNAL_TOKEN" > "$SECRETS_DIR/tracker_internal_token.txt"

    # Nuxt session secret (64 chars)
    NUXT_SESSION_SECRET=$(existing_value NUXT_SESSION_SECRET)
    [[ -z "$NUXT_SESSION_SECRET" ]] && NUXT_SESSION_SECRET=$(openssl rand -base64 64 | tr -d '/+=\n' | head -c 64)
    echo -n "$NUXT_SESSION_SECRET" > "$SECRETS_DIR/nuxt_session_secret.txt"

    # Monero view-only wallet password: kept once generated, or the wallet
    # file created with it could not be opened again
    MONERO_WALLET_PASSWORD=$(existing_value MONERO_WALLET_PASSWORD)
    [[ -z "$MONERO_WALLET_PASSWORD" ]] && MONERO_WALLET_PASSWORD=$(openssl rand -hex 32)

    chmod 600 "$SECRETS_DIR"/*
    if [[ $REUSED_SECRETS == true ]]; then
        log_success "Secrets kept from the existing .env"
    else
        log_success "Secrets generated in $SECRETS_DIR"
    fi

    create_env_file
}

create_env_file() {
    ENV_FILE="$INSTALL_DIR/.env"

    # Beszel agent pairing survives a re-run
    local key token
    key=$(existing_value BESZEL_AGENT_KEY)
    token=$(existing_value BESZEL_AGENT_TOKEN)
    MONITORING_PAIRED=false
    if [[ -n "$key" ]]; then
        MONITORING_PAIRED=true
        BESZEL_ENV=$(printf 'BESZEL_AGENT_KEY=%s\nBESZEL_AGENT_TOKEN=%s' "$key" "$token")
    else
        BESZEL_ENV=$(printf '# BESZEL_AGENT_KEY=\n# BESZEL_AGENT_TOKEN=')
    fi

    # Optional services: monitoring once paired, Monero wallet if accepted
    local profiles=""
    [[ $MONITORING_PAIRED == true ]] && profiles="monitoring"
    [[ $MONERO_ENABLED == true ]] && profiles="${profiles:+$profiles,}monero"
    if [[ -n $profiles ]]; then
        PROFILES_ENV="COMPOSE_PROFILES=$profiles"
    else
        PROFILES_ENV="# COMPOSE_PROFILES=monitoring"
    fi

    # Paid registration: Monero needs a view-only monero-wallet-rpc (see the
    # Paid Registration guide); unset, Monero is not offered
    if [[ -n $MONERO_WALLET_RPC_URL ]]; then
        PAYMENT_ENV="MONERO_WALLET_RPC_URL=$MONERO_WALLET_RPC_URL"
    else
        PAYMENT_ENV="# MONERO_WALLET_RPC_URL=$BUNDLED_MONERO_RPC"
    fi
    PAYMENT_ENV+=$'\n'"MONERO_WALLET_PASSWORD=$MONERO_WALLET_PASSWORD"
    if [[ -n $MONERO_DAEMON_ADDRESS ]]; then
        PAYMENT_ENV+=$'\n'"MONERO_DAEMON_ADDRESS=$MONERO_DAEMON_ADDRESS"
    fi
    if [[ -n $PAYMENT_CHECK_INTERVAL ]]; then
        PAYMENT_ENV+=$'\n'"PAYMENT_CHECK_INTERVAL=$PAYMENT_CHECK_INTERVAL"
    fi

    # Settings the installer does not ask about (or only once): what the
    # existing .env says is kept, read before the file is rewritten below
    local name value
    OPTIONAL_ENV=""
    for name in MONITORING_ALLOWED_IPS TMDB_API_KEY TELEGRAM_BOT_TOKEN BACKUP_DIR BACKUP_AGE_RECIPIENT BACKUP_RETENTION_DAYS BACKUP_UPLOADS \
        DISCORD_WEBHOOK_URL SLACK_WEBHOOK_URL SECURITY_WEBHOOK_URL HONEYPOT_BAN STORE_LAST_LOGIN_IP BROWSER_CACHE_SECONDS \
        PANIC_WATCHDOG_PROBES PANIC_WATCHDOG_IP_URLS PANIC_WATCHDOG_INTERVAL_SECONDS \
        TRACKER_INTERVAL TRACKER_SEED_INTERVAL TRACKER_MEMORY_LIMIT CADDY_MEMORY_LIMIT \
        TRACKER_ALLOWED_CLIENTS TRACKER_ALLOWED_USER_AGENTS CADDY_PROTOCOLS TRACKARR_DEMO FEDERATION_PEERS FEDERATION_DISABLED \
        TRACKARR_PRESERVATION_REPORT MCP_ORIGIN MCP_OAUTH_COOKIE_KEY MCP_OAUTH_CLIENTS STAFF_VPN_EXITS TRUSTED_PROXIES \
        POW_DIFFICULTY REDIS_COMMAND_TIMEOUT_MS TRACKER_DEBUG; do
        value=$(existing_quoted_value "$name")
        if [[ $name == BACKUP_AGE_RECIPIENT ]]; then
            value=$BACKUP_AGE_RECIPIENT
        elif [[ $name == TMDB_API_KEY ]]; then
            value=$TMDB_API_KEY
        fi
        if [[ -n $value ]]; then
            OPTIONAL_ENV+="${name}=${value}"$'\n'
        else
            OPTIONAL_ENV+="# ${name}="$'\n'
        fi
    done
    OPTIONAL_ENV=${OPTIONAL_ENV%$'\n'}

    # PostgreSQL administration role, when this install has one of its own
    if [[ $LEGACY_DB_ROLE == true ]]; then
        PG_SUPERUSER_ENV=$(printf '%s\n%s' \
            "# The role above is still the PostgreSQL superuser. Give the app a role of its" \
            "# own, once: sudo ./scripts/db-split-role.sh")
    else
        PG_SUPERUSER_ENV=$(printf '%s\n%s\nPG_SUPERUSER=%s\nPG_SUPERUSER_PASSWORD=%s' \
            "# PostgreSQL administration role (backups, maintenance): never given to the" \
            "# app, the tracker or PgBouncer" "$PG_SUPERUSER" "$PG_SUPERUSER_PASSWORD")
    fi

    # Beszel login, created on its first start only
    if [[ $LEGACY_MONITORING == true ]]; then
        BESZEL_LOGIN=$(printf '# Account created in the Beszel UI: these only apply to a new Beszel\n# BESZEL_ADMIN_EMAIL=\n# BESZEL_ADMIN_PASSWORD=')
    else
        BESZEL_LOGIN=$(printf 'BESZEL_ADMIN_EMAIL=%s\nBESZEL_ADMIN_PASSWORD=%s' "$BESZEL_ADMIN_EMAIL" "$MONITORING_PASSWORD")
    fi

    # Kept to put it back if Compose cannot read the new one ("x" protects the
    # last newline)
    local previous=""
    [[ ! -f "$ENV_FILE" ]] || previous=$(cat "$ENV_FILE" && echo x)

    cat > "$ENV_FILE" << EOF
# =============================================================================
# Trackarr Production Environment Configuration
# Generated: $(date -u +"%Y-%m-%d %H:%M:%S UTC")
# =============================================================================

# Application
NODE_ENV=production
NUXT_SESSION_SECRET=${NUXT_SESSION_SECRET}

# Database (PostgreSQL): the role the app, the tracker and PgBouncer use
DB_USER=${DB_USER}
DB_PASSWORD=${DB_PASSWORD}
${PG_SUPERUSER_ENV}
DB_NAME=${DB_NAME}
DB_HOST=postgres
DB_PORT=5432
DATABASE_URL=postgres://${DB_USER}:${DB_PASSWORD}@pgbouncer:6432/${DB_NAME}

# Cache (Redis)
REDIS_PASSWORD=${REDIS_PASSWORD}
REDIS_HOST=redis
REDIS_PORT=6379
REDIS_URL=redis://:${REDIS_PASSWORD}@redis:6379
REDIS_KEY_PREFIX=tr:

# Security
IP_HASH_SECRET=${IP_HASH_SECRET}
TRACKER_INTERNAL_TOKEN=${TRACKER_INTERNAL_TOKEN}

# Domains
DOMAIN=${DOMAIN}
TRACKER_DOMAIN=${TRACKER_DOMAIN}
MONITORING_DOMAIN=${MONITORING_DOMAIN}
ACME_EMAIL=${ACME_EMAIL}

# Tracker Announce URLs (displayed in admin dashboard)
TRACKER_HTTP_URL=https://${TRACKER_DOMAIN}/announce

# Paid registration (Admin > Payments): prices and BTC/SOL keys are set in
# the admin panel; Monero also needs the view-only wallet service (profile
# monero), its wallet is created from the admin panel
${PAYMENT_ENV}

# Optional services (docker compose profiles)
${PROFILES_ENV}

# Monitoring (Beszel): login read on its first start only, change the
# password in Beszel afterwards
${BESZEL_LOGIN}
# Beszel agent, once paired in the monitoring UI (see the Monitoring guide)
${BESZEL_ENV}

# Optional. MONITORING_ALLOWED_IPS: addresses or CIDR ranges allowed on the
# monitoring site, space separated (unset: everyone). TMDB_API_KEY: TMDB API
# key or read access token, to fetch torrent posters (unset: upload only).
# TELEGRAM_BOT_TOKEN: bot that posts new torrents in a Telegram channel.
# BACKUP_*: settings of
# scripts/backup.sh (see the Backup & Restore guide).
# DISCORD_WEBHOOK_URL, SLACK_WEBHOOK_URL, SECURITY_WEBHOOK_URL: where security
# alerts are also sent (unset: admin panel only). HONEYPOT_BAN=false: trap
# paths only alert, without blocking the address. STORE_LAST_LOGIN_IP=false:
# stop storing users.last_ip on login and registration (disables the
# multi-account guard and "ban user and last IP"). PANIC_WATCHDOG_*: what the
# panic watchdog probes (unset: built-in defaults, see the Remote Panic guide).
# TRACKER_ALLOWED_CLIENTS, TRACKER_ALLOWED_USER_AGENTS: tracker client
# allowlist, comma-separated peer_id / User-Agent prefixes (unset: allow all).
# TRACKER_INTERVAL and TRACKER_SEED_INTERVAL are in seconds (default 600 for both).
# TRACKER_MEMORY_LIMIT and CADDY_MEMORY_LIMIT are container limits (default 1G each).
# CADDY_PROTOCOLS=h1 h2 h3: turns HTTP/3 on (UDP 443; unset: HTTP/1.1 and 2)
# TRACKARR_DEMO=true disables torrent downloads and the shoutbox on demo sites.
# MCP_*: public origin, cookie key and OAuth clients of the REST API, the upload
# CLI and MCP (unset: unavailable, see the API authentication guide).
# STAFF_VPN_EXITS: exit addresses staff must use (unset: no check).
# TRUSTED_PROXIES: proxies whose client address is believed (unset: default).
# POW_DIFFICULTY, REDIS_COMMAND_TIMEOUT_MS, TRACKER_DEBUG: see the environment
# variables reference.
${OPTIONAL_ENV}
EOF

    chmod 600 "$ENV_FILE"
    check_env_file "$previous"
    log_success "Configuration written to $ENV_FILE"
}

# =============================================================================
# BUILD AND START
# =============================================================================
build_application() {
    step "Building Trackarr"

    cd "$INSTALL_DIR"
    # An update: keep the version running now, the build replaces its images
    if docker inspect trackarr-app > /dev/null 2>&1; then
        bash scripts/rollback.sh --save || log_warn "The current version could not be kept for a rollback"
    fi
    # Build through compose so the tracker URLs from .env are passed as build
    # args (a plain docker build baked localhost into the image, issue #49)
    run "Building the app and tracker images (5-10 minutes)" docker compose -f docker-compose.prod.yml build app tracker
}

start_services() {
    step "Starting Trackarr"

    cd "$INSTALL_DIR"

    # Existing database volume: with reused secrets it is simply this install
    # being updated. Without them its credentials may not match; deleting it
    # destroys every user and torrent, so it is never the default.
    if [[ "$REUSED_SECRETS" != "true" ]] && docker volume ls -q | grep -q "trackarr_postgres_data"; then
        log_warn "A database from an earlier install exists, but not the .env with its password"
        echo "      1) Keep it (default; restore the matching .env to use it)"
        echo "      2) DELETE all existing data and start fresh"
        local choice=1 confirm_delete
        if [[ $ASSUME_YES != true ]]; then
            read -rp "  Choose 1 or 2 [1]: " choice
            if [[ "$choice" == "2" ]]; then
                read -rp "  Type 'delete' to confirm that ALL data will be lost: " confirm_delete
                [[ "$confirm_delete" == "delete" ]] || choice=1
            fi
        fi

        if [[ "$choice" == "2" ]]; then
            run "Removing the old data" bash -c "docker compose -f docker-compose.prod.yml down -v || true"
        else
            log_warn "Keeping the old database: its password must match .env"
        fi
    fi

    run "Starting the containers" docker compose -f docker-compose.prod.yml up -d
    prepare_database
    run "Waiting for Trackarr to answer" wait_for_app
}

# The app container turns healthy once migrations ran and it serves requests,
# the tracker once it answers: a site without its tracker is not installed
wait_for_app() {
    local app tracker
    for _ in $(seq 1 90); do
        app=$(docker inspect --format '{{.State.Health.Status}}' trackarr-app 2>/dev/null || true)
        tracker=$(docker inspect --format '{{.State.Health.Status}}' trackarr-tracker 2>/dev/null || true)
        [[ $app == healthy && $tracker == healthy ]] && return 0
        sleep 2
    done
    docker compose -f docker-compose.prod.yml ps
    docker compose -f docker-compose.prod.yml logs --tail 50 app tracker
    echo "After 3 minutes, trackarr-app is '$app' and trackarr-tracker is '$tracker'"
    echo "If this was an update, go back to the version before it: sudo ./scripts/rollback.sh --list"
    return 1
}

# Installs from before the rename used a database called "opentracker"
prepare_database() {
    local compose="docker compose -f docker-compose.prod.yml"
    local ready=false
    for _ in $(seq 1 30); do
        if $compose exec -T postgres pg_isready -U "$DB_USER" -d postgres &> /dev/null; then
            ready=true
            break
        fi
        sleep 2
    done
    [[ $ready == true ]] || die "PostgreSQL did not start ($compose logs postgres)"

    if db_admin -lqt | cut -d \| -f 1 | grep -qw "$DB_NAME"; then
        log_success "Database '$DB_NAME' ready"
    elif db_admin -lqt | cut -d \| -f 1 | grep -qw "opentracker"; then
        db_admin -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'opentracker';" > /dev/null 2>&1 || true
        run "Renaming the legacy 'opentracker' database to '$DB_NAME'" db_admin -c "ALTER DATABASE opentracker RENAME TO \"$DB_NAME\";"
    else
        run "Creating the '$DB_NAME' database" db_admin -c "CREATE DATABASE \"$DB_NAME\" OWNER \"$DB_USER\";"
    fi
}

# psql as the administration role, inside the database container. Its password
# is read there, from the container's own environment: it is on no command
# line of this server.
db_admin() {
    # shellcheck disable=SC2016  # expanded by the shell inside the container
    docker compose -f docker-compose.prod.yml exec -T postgres sh -c \
        'PGPASSWORD="$POSTGRES_PASSWORD" exec psql -U "$POSTGRES_USER" -d postgres "$@"' sh "$@"
}

# =============================================================================
# CREATE SYSTEMD SERVICE
# =============================================================================
create_systemd_service() {
    step "Starting Trackarr with the server"

    cat > /etc/systemd/system/trackarr.service << EOF
[Unit]
Description=Trackarr P2P Tracker
Requires=docker.service
After=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
WorkingDirectory=$INSTALL_DIR
ExecStart=/usr/bin/docker compose -f docker-compose.prod.yml up -d
ExecStop=/usr/bin/docker compose -f docker-compose.prod.yml down
ExecReload=/usr/bin/docker compose -f docker-compose.prod.yml restart
TimeoutStartSec=0

[Install]
WantedBy=multi-user.target
EOF

    run "Enabling the trackarr service" bash -c "systemctl daemon-reload && systemctl enable trackarr.service"
}

# =============================================================================
# NIGHTLY BACKUP (opt-in)
# =============================================================================
setup_backups() {
    step "Backups"

    if [[ $BACKUP_ENABLED != true ]]; then
        # Answered no on a re-run: the timer of an earlier run goes away
        if systemctl is-enabled --quiet trackarr-backup.timer 2> /dev/null; then
            systemctl disable --now trackarr-backup.timer >> "$LOG_FILE" 2>&1 || true
            log_info "Nightly backup switched off"
        fi
        log_warn "No automatic backup. By hand: ${CYAN}sudo ${INSTALL_DIR}/scripts/backup.sh${NC}"
        return 0
    fi

    # backup.sh refuses to write an unencrypted dump when a key is set: make
    # sure it can encrypt
    if [[ -n $BACKUP_AGE_RECIPIENT ]] && ! command -v age &> /dev/null; then
        # shellcheck disable=SC2086  # the package manager command and its options
        if $PKG_INSTALL age >> "$LOG_FILE" 2>&1; then
            log_success "age installed (backup encryption)"
        else
            log_warn "Could not install age: install it yourself, the backups fail until then"
        fi
    fi

    cat > /etc/systemd/system/trackarr-backup.service << EOF
[Unit]
Description=Trackarr database backup
Requires=docker.service
After=docker.service

[Service]
Type=oneshot
WorkingDirectory=$INSTALL_DIR
ExecStart=/bin/bash $INSTALL_DIR/scripts/backup.sh
Nice=10
IOSchedulingClass=idle
EOF
    cat > /etc/systemd/system/trackarr-backup.timer << EOF
[Unit]
Description=Nightly Trackarr database backup

[Timer]
OnCalendar=*-*-* 03:30:00
RandomizedDelaySec=30min
Persistent=true

[Install]
WantedBy=timers.target
EOF
    # Not through run(): a failure here must not stop the installer before
    # its summary, which shows the monitoring password once
    if { systemctl daemon-reload && systemctl enable --now trackarr-backup.timer; } >> "$LOG_FILE" 2>&1; then
        log_success "Nightly backup scheduled (around 03:30, in /var/backups/trackarr)"
    else
        log_warn "Could not schedule the nightly backup: see $LOG_FILE"
    fi
    if [[ -z $BACKUP_AGE_RECIPIENT ]]; then
        log_warn "The dumps are NOT encrypted: set BACKUP_AGE_RECIPIENT in .env before copying them anywhere"
    fi
    log_info "They stay on this server: copy /var/backups/trackarr elsewhere too (see the Backup & Restore guide)"
}

# =============================================================================
# UPDATES FROM THE ADMIN PANEL (opt-in)
# =============================================================================
# The app cannot update itself (no access to Docker or to the host). It drops
# a request in a folder; systemd then starts scripts/update-agent.sh as root,
# which checks the request and runs this installer for that release.
setup_web_update() {
    step "Updates from the admin panel"

    if [[ $WEB_UPDATE != true ]]; then
        if systemctl is-enabled --quiet trackarr-update.path 2> /dev/null; then
            systemctl disable --now trackarr-update.path >> "$LOG_FILE" 2>&1 || true
            log_info "Updates from the admin panel switched off"
        fi
        rm -f /etc/systemd/system/trackarr-update.path /etc/systemd/system/trackarr-update.service
        systemctl daemon-reload >> "$LOG_FILE" 2>&1 || true
        # Without a status file, the admin panel shows the SSH commands only
        rm -f "$UPDATE_STATE_DIR/status/status.json"
        log_info "Updates are done over SSH: ${CYAN}cd ${INSTALL_DIR} && git checkout main && git fetch --tags origin && git merge --ff-only \"\$(git describe --tags --abbrev=0 --match 'v[0-9]*' --exclude '*-*' origin/main 2> /dev/null || echo origin/main)\" && sudo ./scripts/install.sh${NC}"
        return 0
    fi

    cat > /etc/systemd/system/trackarr-update.service << EOF
[Unit]
Description=Trackarr update asked from the admin panel
Requires=docker.service
After=docker.service
# Never given up on: the agent paces itself (a pause after every refusal), and
# a service systemd stopped starting would leave the admin panel without answer
StartLimitIntervalSec=0

[Service]
Type=oneshot
WorkingDirectory=$INSTALL_DIR
Environment=HOME=/root
ExecStart=/bin/bash $INSTALL_DIR/scripts/update-agent.sh
# Cut short (restart, timeout): the admin panel is told so
ExecStopPost=/bin/bash $INSTALL_DIR/scripts/update-agent.sh --settle
TimeoutStartSec=3600
EOF
    cat > /etc/systemd/system/trackarr-update.path << EOF
[Unit]
Description=Watch for a Trackarr update asked from the admin panel

[Path]
# The folder, not the request file in it: the app container owns what is in
# there, and a link in a loop at a watched path stops systemd from watching
DirectoryNotEmpty=$UPDATE_STATE_DIR/request
Unit=trackarr-update.service

[Install]
WantedBy=multi-user.target
EOF
    # Restarted, not only started: an update may have changed what it watches
    if { bash "$INSTALL_DIR/scripts/update-agent.sh" --init && systemctl daemon-reload \
        && systemctl enable trackarr-update.path && systemctl restart trackarr-update.path; } >> "$LOG_FILE" 2>&1; then
        log_success "Admins can install a new release from the admin panel (Security, Version & Updates)"
        log_info "What an update did: ${CYAN}journalctl -u trackarr-update${NC}"
    else
        log_warn "Could not set up updates from the admin panel: see $LOG_FILE"
    fi
}

# =============================================================================
# SERVER HARDENING (optional, never changes sshd without asking)
# =============================================================================
harden_host() {
    step "Server security"

    local script="$INSTALL_DIR/scripts/harden-host.sh"
    HARDEN_COMMAND="sudo ${script}"
    case $OS in
        ubuntu | debian) ;;
        *)
            log_info "The hardening check (SSH, fail2ban, updates) supports Debian and Ubuntu only"
            HARDEN_COMMAND=""
            return 0
            ;;
    esac
    if [[ ! -f $script ]]; then
        log_warn "scripts/harden-host.sh is missing from this copy"
        HARDEN_COMMAND=""
        return 0
    fi

    # Unattended: report only. Nothing on the server is changed from here,
    # sshd least of all.
    if [[ $ASSUME_YES == true ]]; then
        bash "$script" --check || true
        log_info "To fix what it lists: ${CYAN}${HARDEN_COMMAND}${NC}"
        return 0
    fi

    log_info "Trackarr is only as safe as the server under it: SSH logins, brute-force"
    log_info "bans, automatic security updates. Each change is asked first."
    if confirm "Check this server now?" y; then
        bash "$script" || true
    else
        log_info "Later: ${CYAN}${HARDEN_COMMAND}${NC}"
    fi
}

# =============================================================================
# PRINT SUMMARY
# =============================================================================
# One entry of the "keep this safe" list: number, title, when it is shown
keep_item() {
    echo -e "  ${YELLOW}${BOLD}[$1]${NC} ${BOLD}$2${NC}  ${DIM}$3${NC}"
}

# Everything the operator must keep, last on screen and framed so that it is
# not lost in the scroll. Plain ASCII: it must survive any terminal and a copy
# into a text file. Secrets the installer does not hold (panic password,
# emergency link) are listed with where they come from: both are created in
# the browser, after the first account exists.
print_keep_safe() {
    local rule="  ########################################################################"
    local n=0

    echo -e "${YELLOW}${BOLD}${rule}${NC}"
    echo -e "${YELLOW}${BOLD}  ##${NC}"
    echo -e "${YELLOW}${BOLD}  ##   KEEP THIS SAFE${NC}"
    echo -e "${YELLOW}${BOLD}  ##${NC}"
    echo -e "${YELLOW}${BOLD}  ##${NC}   Copy it to a password manager now, away from this server."
    echo -e "${YELLOW}${BOLD}  ##${NC}   Lose it and you can lose the site. Leak it and someone else runs it."
    echo -e "${YELLOW}${BOLD}  ##${NC}"
    echo -e "${YELLOW}${BOLD}${rule}${NC}"
    echo ""

    n=$((n + 1))
    if [[ $LEGACY_MONITORING == true ]]; then
        keep_item "$n" "MONITORING LOGIN (Beszel)" "unchanged"
        echo -e "      Address    ${CYAN}https://${MONITORING_DOMAIN}${NC}"
        echo -e "      Your existing Beszel account (the browser login prompt is gone)"
    else
        if [[ -n $KEEP_MONITORING_PASSWORD ]]; then
            keep_item "$n" "MONITORING LOGIN (Beszel)" "unchanged"
        else
            keep_item "$n" "MONITORING LOGIN (Beszel)" "password shown only now"
        fi
        echo -e "      Address    ${CYAN}https://${MONITORING_DOMAIN}${NC}"
        echo -e "      Email      ${CYAN}${BESZEL_ADMIN_EMAIL}${NC}"
        if [[ -n $KEEP_MONITORING_PASSWORD ]]; then
            echo -e "      Password   unchanged (BESZEL_ADMIN_PASSWORD in .env)"
        else
            echo -e "      Password   ${CYAN}${MONITORING_PASSWORD}${NC}"
        fi
    fi
    echo ""

    n=$((n + 1))
    keep_item "$n" "SERVER SECRETS" "two paths to copy off this server"
    echo -e "      ${CYAN}${INSTALL_DIR}/.env${NC}"
    echo -e "      ${CYAN}${INSTALL_DIR}/secrets/${NC} (the same secrets, one per file)"
    echo -e "      A backup restores on a new server without them, but two of these values"
    echo -e "      cannot be made again: lose IP_HASH_SECRET and IP bans and abuse history"
    echo -e "      are void, lose NUXT_SESSION_SECRET and every member is logged out."
    echo -e "      Guide: ${CYAN}${DOCS_URL}/guide/backup-restore${NC}"
    echo ""

    if [[ -n ${BACKUP_AGE_RECIPIENT:-} ]]; then
        n=$((n + 1))
        keep_item "$n" "BACKUP KEY (age)" "on your computer, not here"
        echo -e "      Backups are encrypted for your public key. The private key"
        echo -e "      (AGE-SECRET-KEY-...) never came to this server: lose it and every"
        echo -e "      backup is unreadable."
        echo ""
    fi

    n=$((n + 1))
    if [[ $REUSED_SECRETS == true ]]; then
        keep_item "$n" "PANIC PASSWORD" "chosen when the first account was registered"
    else
        keep_item "$n" "PANIC PASSWORD" "you choose it in the next step"
        echo -e "      Asked when you register the first account (the admin)."
    fi
    echo -e "      Never stored, never reset: without it, data encrypted by panic mode"
    echo -e "      is lost for good. Keep it apart from the emergency link below."
    echo ""

    n=$((n + 1))
    keep_item "$n" "EMERGENCY LINK (remote panic trigger)" "created in the admin panel"
    echo -e "      It needs the panic password, so the installer cannot create it."
    echo -e "      Signed in as admin: ${CYAN}Admin > Security > Remote panic trigger${NC},"
    echo -e "      then ${CYAN}Arm the trigger${NC}. The link, and the command with its token"
    echo -e "      (for a webhook or a script), are shown once. Whoever holds them can"
    echo -e "      encrypt the whole site: keep a copy away from this server and from"
    echo -e "      the computer you administer it with."
    echo -e "      Guide: ${CYAN}${DOCS_URL}/guide/remote-panic${NC}"
    echo ""

    echo -e "${YELLOW}${BOLD}${rule}${NC}"
    echo ""
}

print_summary() {
    echo ""
    echo -e "${GREEN}${BOLD}  ✓ Trackarr is running${NC}"
    echo ""
    echo -e "  ${BOLD}Addresses${NC}"
    echo -e "    Website       ${CYAN}https://${DOMAIN}${NC}"
    echo -e "    Announce URL  ${CYAN}https://${TRACKER_DOMAIN}/announce${NC}"
    echo -e "    Monitoring    ${CYAN}https://${MONITORING_DOMAIN}${NC}"
    echo ""
    echo -e "  ${BOLD}Next steps${NC}"
    if [[ $REUSED_SECRETS == true ]]; then
        echo -e "    1. Open ${CYAN}https://${DOMAIN}${NC}: accounts and data are unchanged."
    else
        echo -e "    1. Open ${CYAN}https://${DOMAIN}${NC} and register: the first account becomes the admin."
    fi
    if [[ $MONITORING_PAIRED == true ]]; then
        echo -e "    2. Monitoring is paired and running."
    else
        echo -e "    2. Open ${CYAN}https://${MONITORING_DOMAIN}${NC} and log in with the monitoring login."
        echo -e "       Click Add system, host ${CYAN}/beszel_socket/beszel.sock${NC}, then run"
        echo -e "       ${CYAN}sudo ${INSTALL_DIR}/scripts/pair-monitoring.sh${NC} and paste the key and token."
        echo -e "       Step by step: ${CYAN}${DOCS_URL}/guide/monitoring#pairing-the-agent${NC}"
    fi
    if [[ $MONERO_ENABLED == true ]]; then
        echo -e "    3. Monero: in ${CYAN}Admin > Payments${NC}, create the view-only wallet (primary"
        echo -e "       address, private view key, restore height), then switch Monero on."
    fi
    echo ""
    echo -e "  ${BOLD}Useful commands${NC} (in ${INSTALL_DIR})"
    echo -e "    Logs          ${CYAN}docker compose -f docker-compose.prod.yml logs -f${NC}"
    echo -e "    Status        ${CYAN}docker compose -f docker-compose.prod.yml ps${NC}"
    echo -e "    Restart       ${CYAN}systemctl restart trackarr${NC}"
    echo -e "    Update        ${CYAN}sudo ./scripts/install.sh${NC} (keeps secrets, data and pairing)"
    echo -e "    Backup now    ${CYAN}sudo ./scripts/backup.sh${NC} (restore: ./scripts/restore.sh --help)"
    echo -e "    Roll back     ${CYAN}sudo ./scripts/rollback.sh --list${NC} (an update went wrong)"
    if [[ -n ${HARDEN_COMMAND:-} ]]; then
        echo -e "    Server check  ${CYAN}sudo ./scripts/harden-host.sh${NC} (SSH, fail2ban, firewall, updates)"
    fi
    echo ""
    if [[ ${LEGACY_DB_ROLE:-false} == true ]]; then
        echo -e "  ${YELLOW}!${NC} The app still connects to PostgreSQL as its superuser. Give it a role of its"
        echo -e "    own, once (about a minute offline): ${CYAN}sudo ${INSTALL_DIR}/scripts/db-split-role.sh${NC}"
        echo ""
    fi
    print_keep_safe
    echo -e "  ${DIM}Docs: ${DOCS_URL} · Install log: ${LOG_FILE}${NC}"
    echo ""

    # A generated password is shown once, nowhere else
    if [[ $GENERATED_MONITORING_PASSWORD == true && $ASSUME_YES != true ]]; then
        read -rp "  Press Enter once everything above is saved... " _
    fi
}

# =============================================================================
# MAIN INSTALLATION FLOW
# =============================================================================
main() {
    # Only for someone watching, and never before a sure refusal
    if [[ $ASSUME_YES != true && $EUID -eq 0 ]]; then intro || true; fi
    echo ""
    echo -e "  ${GREEN}${BOLD}Trackarr${NC} ${DIM}· server installation${NC}"

    # Run from a checkout: install in place
    local script_dir parent_dir
    script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
    parent_dir="$(dirname "$script_dir")"
    RUNNING_FROM_REPO=""
    if [[ -f "$parent_dir/docker-compose.prod.yml" ]]; then
        INSTALL_DIR="$parent_dir"
        RUNNING_FROM_REPO=1
    fi

    # Every question first, then it runs unattended
    preflight_checks
    detect_ssh_port
    prompt_configuration
    confirm_plan

    install_dependencies
    configure_firewall
    setup_repository
    generate_secrets
    build_application
    start_services
    create_systemd_service
    setup_backups
    setup_web_update
    harden_host
    print_summary
}

# =============================================================================
# UNINSTALL FUNCTION
# =============================================================================
uninstall() {
    [[ $EUID -eq 0 ]] || die "Run this script as root: sudo $0 --uninstall"
    echo ""
    log_warn "This deletes Trackarr's containers and ALL its data (users, torrents, database)."
    local confirm_uninstall remove_dir
    read -rp "  Type 'yes' to uninstall: " confirm_uninstall
    if [[ "$confirm_uninstall" != "yes" ]]; then
        log_info "Uninstall cancelled"
        exit 0
    fi

    cd "$INSTALL_DIR" 2>/dev/null || true

    # Stop and remove containers
    docker compose -f docker-compose.prod.yml down -v 2>/dev/null || true
    log_success "Containers and volumes removed"

    # Remove Docker images
    docker rmi trackarr:latest trackarr-tracker:latest 2>/dev/null || true
    # Versions kept for a rollback
    docker image ls --format '{{.Repository}}:{{.Tag}}' | grep -E '^trackarr(-tracker)?:v[0-9.]+$' \
        | xargs -r docker rmi > /dev/null 2>&1 || true

    # Remove systemd service
    systemctl stop trackarr 2>/dev/null || true
    systemctl disable trackarr 2>/dev/null || true
    rm -f /etc/systemd/system/trackarr.service
    # Nightly backup timer; the backups themselves are never deleted here
    systemctl disable --now trackarr-backup.timer 2>/dev/null || true
    rm -f /etc/systemd/system/trackarr-backup.service /etc/systemd/system/trackarr-backup.timer
    # Update agent and the folders it shares with the app
    systemctl disable --now trackarr-update.path 2>/dev/null || true
    rm -f /etc/systemd/system/trackarr-update.path /etc/systemd/system/trackarr-update.service
    rm -rf "$UPDATE_STATE_DIR"
    systemctl daemon-reload
    log_success "Service removed"
    if [[ -d /var/backups/trackarr ]]; then
        log_info "Backups in /var/backups/trackarr were kept: delete them yourself if you no longer want them"
    fi

    # Ask about removing installation directory
    read -rp "  Also delete $INSTALL_DIR (configuration and secrets)? [y/N] " remove_dir
    if [[ $remove_dir =~ ^[Yy]$ ]]; then
        rm -rf "$INSTALL_DIR"
        log_success "$INSTALL_DIR deleted"
    fi

    log_success "Trackarr uninstalled"
}

usage() {
    cat << EOF
Trackarr installation script

Usage: sudo $0 [options]

Options:
  -y, --yes         No questions: values come from the environment
                    (DOMAIN and ACME_EMAIL are required)
  -u, --uninstall   Remove Trackarr and its data
      --intro       Play the opening animation only, install nothing
  -h, --help        Show this help

Environment variables:
  DOMAIN              Website domain
  TRACKER_DOMAIN      Tracker announce domain (default: announce.DOMAIN)
  MONITORING_DOMAIN   Monitoring domain (default: monitoring.DOMAIN)
  ACME_EMAIL          Email for Let's Encrypt
  MONITORING_PASSWORD Monitoring (Beszel) password for a new install,
                      8+ characters (default: generated)
  MONERO_ENABLED      true: run the view-only Monero wallet for paid
                      registration (kept on re-runs)
  MONERO_DAEMON_ADDRESS  Monero node for that wallet (host:port)
  MONERO_WALLET_RPC_URL  External monero-wallet-rpc instead of the bundled
                      one (optional, kept on re-runs)
  PAYMENT_CHECK_INTERVAL Paid registration check interval in ms
                      (default: 60000)
  BACKUP_ENABLED      true: dump the database every night to
                      /var/backups/trackarr (kept on re-runs)
  BACKUP_AGE_RECIPIENT   age public key (age1...) the dumps are encrypted
                      for; unset, they are not encrypted
  WEB_UPDATE          true: admins can install a new release from the admin
                      panel (kept on re-runs); otherwise updates over SSH
  INSTALL_DIR         Installation directory (default: /opt/trackarr)
  REPO_URL            Git repository URL
  BRANCH              Git branch or tag to install (default: the latest
                      release; main is the development version)
  LOG_FILE            Detailed log (default: /var/log/trackarr-install.log)
  NO_COLOR            Disable colors and the opening animation

Running it again updates the install and keeps its secrets, data,
monitoring pairing and paid registration settings. Docs: ${DOCS_URL}
EOF
}

# =============================================================================
# SCRIPT ENTRY POINT
# =============================================================================
# Sourced (tests): define the functions only
[[ "${BASH_SOURCE[0]}" != "$0" ]] && return 0

case "${1:-}" in
    --uninstall|-u)
        uninstall
        ;;
    --intro)
        intro || log_info "The animation needs a color terminal of at least 72 columns by 22 rows"
        ;;
    --help|-h)
        usage
        ;;
    --yes|-y)
        ASSUME_YES=true
        main
        ;;
    "")
        # No terminal to ask on (e.g. piped into bash): behave as --yes
        [[ -t 0 ]] || ASSUME_YES=true
        main
        ;;
    *)
        usage
        exit 1
        ;;
esac
