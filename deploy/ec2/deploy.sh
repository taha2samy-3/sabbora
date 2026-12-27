#!/usr/bin/env bash
# Installs a published release on this server. Usage: sudo deploy/ec2/deploy.sh 0.6.0
# The deploy workflow (.github/workflows/deploy.yml) runs it through Systems Manager; it also
# works by hand. Images are pulled before anything changes, so a missing release changes nothing.
# Database migrations only go forward: going back to an older version may need a restored backup.
set -euo pipefail

main() {
  local version=${1#v} tag before
  [[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || { echo "Usage: $0 X.Y.Z" >&2; exit 1; }
  tag=v$version
  cd "$(dirname "$0")/../.."
  before=$(sed -n 's/^APP_VERSION=//p' .env)

  # right after boot the normal start may still be running: wait for it
  systemctl start sabbora.service || true

  git fetch --quiet --force --tags origin
  git cat-file -e "$tag:docker-compose.prod.yml" 2>/dev/null ||
    { echo "$tag does not exist or has no docker-compose.prod.yml, so it cannot run here." >&2; exit 1; }
  # pull with the new release's own compose files, before switching to them
  local next
  next=$(mktemp -d)
  # shellcheck disable=SC2064  # expand now: next is local
  trap "rm -rf '$next'" EXIT
  git archive "$tag" | tar -x -C "$next"
  cp .env "$next/.env"
  (cd "$next" && APP_VERSION=$version docker compose pull --quiet)

  # -f also replaces files that were copied here before they were part of a release; .env is ignored
  git checkout --quiet --force --detach "$tag"
  sed -i "s|^APP_VERSION=.*|APP_VERSION=$version|" .env
  bash deploy/ec2/install.sh >/dev/null
  docker compose up -d --no-build --wait --wait-timeout 900
  docker image prune --all --force >/dev/null # the disk is small; only unused images go
  echo "Deployed $version (was $before)."
}
main "${1:-}"
