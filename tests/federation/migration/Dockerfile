FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends qbittorrent-nox && apt-get clean
COPY --from=node:24-trixie-slim /usr/local/bin/node /usr/local/bin/node
