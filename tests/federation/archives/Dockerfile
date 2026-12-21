FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends age openssh-server python3 postgresql-17 && apt-get clean
RUN mkdir -p /run/sshd && useradd --create-home vault && passwd -d vault
WORKDIR /lab
