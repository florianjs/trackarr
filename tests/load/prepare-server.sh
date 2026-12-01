#!/bin/bash
# prepare-server.sh : make a TEST install ready for a load run. Never on a real tracker.
#
# Every simulated member needs its own IP address: the app blocks an address
# sending 100 requests in 10 seconds, and the generator is one machine. Caddy is
# told to take the client address from the X-Test-Client header the generator
# sends. On a real server this would let anyone choose their address.
set -e
INSTALL_DIR=${INSTALL_DIR:-/opt/trackarr}
[ "$1" = "--yes-this-is-a-test-server" ] || { echo "Usage: $0 --yes-this-is-a-test-server"; exit 2; }
sed -i 's#header_up X-Real-IP {remote_host}#header_up X-Real-IP {http.request.header.X-Test-Client}#; s#header_up X-Forwarded-For {remote_host}#header_up X-Forwarded-For {http.request.header.X-Test-Client}#' "$INSTALL_DIR/docker/caddy/Caddyfile"
# sed replaced the file: the container still sees the old one until it restarts
docker restart trackarr-caddy >/dev/null
docker pull -q grafana/k6:latest >/dev/null
echo "Caddy now trusts X-Test-Client. k6 image ready."
