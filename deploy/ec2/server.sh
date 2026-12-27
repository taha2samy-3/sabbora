#!/usr/bin/env bash
# Starts and stops the shared test server from your own computer. Needs only the AWS CLI and curl.
# Usage: deploy/ec2/server.sh start|stop|status
#   start   starts the server and waits until Sabbora answers on its public address
#   stop    stops it now, without waiting for the automatic stop
#   status  shows the state and the address
# Settings, from the environment: SABBORA_DOMAIN (sabbora.duckdns.org), SABBORA_STACK (sabbora),
# AWS_REGION (us-east-1). It only touches the instance that belongs to that CloudFormation stack.
set -euo pipefail
domain=${SABBORA_DOMAIN:-sabbora.duckdns.org}
stack=${SABBORA_STACK:-sabbora}
export AWS_REGION=${AWS_REGION:-us-east-1} AWS_PAGER=""
timeout=${START_TIMEOUT:-900} # seconds until Sabbora has to answer
pause=${POLL_SECONDS:-10}

die() { echo "$*" >&2; exit 1; }
describe() { # describe FIELD
  aws ec2 describe-instances --instance-ids "$instance" --query "Reservations[0].Instances[0].$1" --output text
}
settle() { # AWS refuses to start or stop an instance that is between two states
  case $(describe State.Name) in
    pending) echo "The server is still starting, waiting..."; aws ec2 wait instance-running --instance-ids "$instance" ;;
    stopping) echo "The server is still stopping, waiting..."; aws ec2 wait instance-stopped --instance-ids "$instance" ;;
  esac
}
healthy() { # healthy IP: asks that address directly, so an old DNS answer on this computer does not matter
  curl -fsS --max-time 10 --resolve "$domain:443:$1" -o /dev/null "https://$domain/api/health" 2>/dev/null
}

[[ $# -eq 1 && $1 =~ ^(start|stop|status)$ ]] || die "Usage: $0 start|stop|status"
instance=$(aws cloudformation describe-stacks --stack-name "$stack" \
  --query "Stacks[0].Outputs[?OutputKey=='InstanceId'].OutputValue" --output text) ||
  die "Cannot read the CloudFormation stack '$stack' in $AWS_REGION. See the README to create it."
[[ $instance == i-* ]] || die "The stack '$stack' has no server yet."

case $1 in
  start)
    settle
    if [[ $(describe State.Name) == running ]]; then
      echo "The server is already running. This does not extend its 5 hours."
    else
      echo "Starting $instance..."
      aws ec2 start-instances --instance-ids "$instance" >/dev/null
      aws ec2 wait instance-running --instance-ids "$instance"
    fi
    ip=$(describe PublicIpAddress)
    echo "Address: $ip. Waiting for Sabbora, usually a few minutes..."
    deadline=$((SECONDS + timeout))
    until healthy "$ip"; do
      ((SECONDS < deadline)) ||
        die "The server runs, but Sabbora does not answer. It is still billed: check it (README) or run '$0 stop'."
      sleep "$pause"
    done
    until getent ahostsv4 "$domain" | grep -q "^$ip "; do
      ((SECONDS < deadline)) || die "Sabbora runs, but $domain does not point to $ip. Check sabbora-duckdns (README)."
      sleep "$pause"
    done
    echo "Ready: https://$domain (stops by itself 5 hours after it started)"
    ;;
  stop)
    settle
    if [[ $(describe State.Name) == stopped ]]; then
      echo "The server is already stopped."
    else
      echo "Stopping $instance..."
      aws ec2 stop-instances --instance-ids "$instance" >/dev/null
      aws ec2 wait instance-stopped --instance-ids "$instance"
      echo "Stopped. Only the disk is billed now."
    fi
    ;;
  status)
    state=$(describe State.Name)
    echo "Server:  $instance, $state"
    if [[ $state == running ]]; then
      ip=$(describe PublicIpAddress)
      echo "Address: $ip"
      echo "Started: $(describe LaunchTime)"
      if healthy "$ip"; then echo "Sabbora: ready at https://$domain"; else echo "Sabbora: not answering"; fi
    fi
    ;;
esac
