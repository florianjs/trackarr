FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends aria2 transmission-daemon transmission-cli && apt-get clean
USER 65534:65534
ENV HOME=/tmp
WORKDIR /tmp
