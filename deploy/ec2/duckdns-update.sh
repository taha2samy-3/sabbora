#!/usr/bin/env bash
# Points the DuckDNS name at this instance's current public IPv4 address. Runs at every boot
# (sabbora-duckdns.service), because AWS assigns a new address each time the instance starts.
# Reads DUCKDNS_DOMAIN and DUCKDNS_TOKEN from the environment. Never prints the token, and
# hands the URL to curl on stdin so the token does not show in the process list.
set -euo pipefail
: "${DUCKDNS_DOMAIN:?}" "${DUCKDNS_TOKEN:?}"
imds=${IMDS_URL:-http://169.254.169.254}
api=${DUCKDNS_URL:-https://www.duckdns.org/update}
fetch=(curl -fsS --max-time 10 --retry 3 --retry-connrefused)

session=$("${fetch[@]}" -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' "$imds/latest/api/token")
ip=$("${fetch[@]}" -H "X-aws-ec2-metadata-token: $session" "$imds/latest/meta-data/public-ipv4")
[[ $ip =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || { echo "No public IPv4 address on this instance." >&2; exit 1; }

answer=$("${fetch[@]}" --config - <<<"url = \"$api?domains=$DUCKDNS_DOMAIN&token=$DUCKDNS_TOKEN&ip=$ip\"")
if [[ $answer != OK* ]]; then
  echo "DuckDNS refused the update for $DUCKDNS_DOMAIN. Check the name and the token." >&2
  exit 1
fi
echo "$DUCKDNS_DOMAIN.duckdns.org now points to $ip"
