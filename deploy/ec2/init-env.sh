#!/usr/bin/env bash
# Creates the server's .env with new random secrets, and the DuckDNS token file.
# Asks for what it needs, or takes DOMAIN, VERSION, ADMIN_IP, ROOT_MAIL, KC_ADMIN and TOKEN
# from the environment. Never changes an existing .env or token file.
set -euo pipefail
cd "$(dirname "$0")/../.."
umask 077
token_file=${DUCKDNS_FILE:-/etc/sabbora/duckdns.env}

ask() { # ask VARIABLE "question" REGEX
  local value=${!1:-}
  [[ -n $value ]] || read -rp "$2: " value
  [[ $value =~ ^($3)$ ]] || { echo "Invalid value for $1: $value" >&2; exit 1; }
  printf -v "$1" '%s' "$value"
}

if [[ -f .env ]]; then
  echo ".env already exists, leaving it unchanged."
else
  ask DOMAIN "Full domain, for example myboard.duckdns.org" '[a-z0-9-]+(\.[a-z0-9-]+)+'
  ask VERSION "Sabbora version, for example 0.5.0-rc.1" '[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?'
  ask ADMIN_IP "Your own public IPv4 address (https://checkip.amazonaws.com)" '([0-9]{1,3}\.){3}[0-9]{1,3}'
  ask ROOT_MAIL "Email for Sabbora's root account" '[^@ ]+@[^@ ]+\.[^@ ]+'
  ask KC_ADMIN "User name for the Keycloak administrator (not 'admin')" '[a-z][a-z0-9._-]{2,}'

  tmp=$(mktemp .env.XXXXXX)
  trap 'rm -f "$tmp"' EXIT
  while IFS= read -r line; do
    # shellcheck disable=SC2153  # DOMAIN is set by ask()
    case $line in
      APP_DOMAIN=ASK) line=APP_DOMAIN=$DOMAIN ;;
      APP_VERSION=ASK) line=APP_VERSION=$VERSION ;;
      ADMIN_ALLOWED_IPS=ASK) line=ADMIN_ALLOWED_IPS=$ADMIN_IP/32 ;;
      ROOT_EMAIL=ASK) line=ROOT_EMAIL=$ROOT_MAIL ;;
      KEYCLOAK_ADMIN=ASK) line=KEYCLOAK_ADMIN=$KC_ADMIN ;;
      APP_ENCRYPTION_KEY=GENERATE) line="APP_ENCRYPTION_KEY=$(openssl rand -base64 32)" ;;
      *=GENERATE) line="${line%%=*}=$(openssl rand -hex 32)" ;;
    esac
    printf '%s\n' "$line"
  done <deploy/ec2/env.example >"$tmp"
  mv "$tmp" .env
  echo "Created .env (readable by its owner only)."
fi

if [[ -f $token_file ]]; then
  echo "$token_file already exists, leaving it unchanged."
else
  domain=$(sed -n 's/^APP_DOMAIN=//p' .env)
  [[ -n ${TOKEN:-} ]] || { read -rsp "DuckDNS token (hidden): " TOKEN; echo; }
  [[ $TOKEN =~ ^[0-9a-fA-F-]{36}$ ]] || { echo "That is not a DuckDNS token." >&2; exit 1; }
  mkdir -p "$(dirname "$token_file")"
  printf 'DUCKDNS_DOMAIN=%s\nDUCKDNS_TOKEN=%s\n' "${domain%.duckdns.org}" "$TOKEN" >"$token_file"
  echo "Created $token_file (readable by its owner only)."
fi
