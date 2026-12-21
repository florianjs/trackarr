FROM node:24-trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends aria2 transmission-cli qbittorrent-nox && apt-get clean
USER node
WORKDIR /tmp
