#!/usr/bin/env bash
# Prepares an Ubuntu 24.04 server: Docker, swap, log limits and the systemd units.
# The CloudFormation template runs it at first boot. Safe to run again, for example after an upgrade.
set -euo pipefail
cd "$(dirname "$0")"
[[ $EUID -eq 0 ]] || { echo "Run as root." >&2; exit 1; }

export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -qy docker.io docker-compose-v2 git curl openssl python3

if [[ ! -f /swapfile ]]; then
  fallocate -l 3G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  echo '/swapfile none swap sw 0 0' >>/etc/fstab
fi
swapon -a
echo 'vm.swappiness=20' >/etc/sysctl.d/90-sabbora.conf
sysctl -q --system

# container logs would otherwise grow until the disk is full
if [[ ! -f /etc/docker/daemon.json ]]; then
  echo '{"log-driver":"json-file","log-opts":{"max-size":"10m","max-file":"3"}}' >/etc/docker/daemon.json
  systemctl restart docker
fi

install -m 644 systemd/* /etc/systemd/system/
systemctl daemon-reload
systemctl enable docker sabbora-duckdns.service sabbora.service
systemctl enable --now sabbora-autostop.timer
