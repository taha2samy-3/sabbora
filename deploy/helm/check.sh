#!/usr/bin/env bash
# Lints the chart and renders it with the bundled data stores and with external ones (ADR 0035).
# Needs only helm; never talks to a cluster.
set -euo pipefail
cd "$(dirname "$0")/sabbora"
base=(
  --set appUrl=https://board.example.com
  --set oidc.issuer=https://idp.example.com/realms/acme
  --set secrets.oidcClientSecret=ci
  --set root.email=admin@example.com
  --set ingress.host=board.example.com
)
external=(
  --set postgresql.enabled=false --set valkey.enabled=false --set seaweedfs.enabled=false
  --set secrets.databaseUrl=postgres://u:p@db.example.com/sabbora
  --set secrets.redisUrl=redis://cache.example.com:6379
  --set s3.endpoint=https://s3.example.com
  --set secrets.s3AccessKey=a --set secrets.s3SecretKey=b
)
helm lint . "${base[@]}"
helm lint . "${base[@]}" "${external[@]}"
out=$(mktemp)
helm template ci . "${base[@]}" >"$out"
for kind in Deployment StatefulSet Ingress Secret NetworkPolicy; do
  grep -q "^kind: $kind" "$out" || { echo "missing $kind"; exit 1; }
done
helm template ci . "${base[@]}" "${external[@]}" | grep -q "^kind: StatefulSet" && { echo "external mode still bundles a data store"; exit 1; }
# required values fail with a message, not a broken install
if helm template ci . >/dev/null 2>&1; then echo "rendered without appUrl"; exit 1; fi
echo "helm chart ok"
