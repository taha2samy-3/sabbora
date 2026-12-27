#!/usr/bin/env bash
# Sets which addresses may open the Keycloak admin console and Sabbora's root sign-in.
# Usage: sudo deploy/ec2/admin-ip.sh 203.0.113.7 [198.51.100.0/24 ...]
# It replaces the whole list and restarts the proxy and the web app (a few seconds).
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ $# -gt 0 ]] || { grep '^ADMIN_ALLOWED_IPS=' .env; exit 0; }

list=
for ip in "$@"; do
  [[ $ip == */* ]] || ip=$ip/32 # the web app only accepts CIDR notation
  python3 -c 'import ipaddress,sys
n = ipaddress.IPv4Network(sys.argv[1])
sys.exit("refusing a range wider than /16: " + sys.argv[1] if n.prefixlen < 16 else 0)' "$ip" 2> >(tail -1 >&2)
  list+=${list:+,}$ip
done
sed -i "s|^ADMIN_ALLOWED_IPS=.*|ADMIN_ALLOWED_IPS=$list|" .env
docker compose up -d --no-build --no-deps --wait proxy web
echo "Admin access is now limited to: $list"
