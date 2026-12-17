#!/usr/bin/env bash
# Creates .env from .env.example and replaces every CHANGE_ME with a random secret.
# Safe to re-run: never touches an existing .env.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ -f .env ]]; then
  echo ".env already exists — leaving it unchanged."
  exit 0
fi

gen() { openssl rand -base64 "$1" | tr -d '\n/+=' | cut -c1-"$2"; }

cp .env.example .env
while grep -q 'CHANGE_ME' .env; do
  line=$(grep -n -m1 'CHANGE_ME' .env | cut -d: -f1)
  key=$(sed -n "${line}p" .env | cut -d= -f1)
  case "$key" in
    APP_ENCRYPTION_KEY) val=$(openssl rand -base64 32 | tr -d '\n') ;;  # 32 raw bytes, base64
    APP_SECRET)         val=$(gen 64 64) ;;
    *)                  val=$(gen 32 32) ;;
  esac
  # use | as sed delimiter; base64 may contain / and + so escape them
  esc=$(printf '%s' "$val" | sed -e 's/[\/&|]/\\&/g')
  sed -i "${line}s|CHANGE_ME|${esc}|" .env
done
chmod 600 .env
echo "Created .env with generated secrets."
