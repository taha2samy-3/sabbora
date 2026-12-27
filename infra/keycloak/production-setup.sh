#!/bin/bash
# One-time hardening of a new production Keycloak (docker-compose.prod.yml, ADR 0051).
# The realm import cannot do these parts:
#   - two-factor sign-in flows, for the master realm and for Sabbora administrators
#   - a personal administrator in the master realm, instead of the temporary bootstrap account
# The last step deletes the bootstrap account, so after that this script can only report "done".
# If it stops halfway, fix the cause and run it again: every step checks before it creates.
set -euo pipefail
export HOME=/tmp # kcadm keeps its session here; gone with the container
export KC_OPTS="-XX:TieredStopAtLevel=1 -XX:+UseSerialGC -Xshare:auto" # short-lived processes: start fast
kc=/opt/keycloak/bin/kcadm.sh
server=http://keycloak:8080/idp
bootstrap=sabbora-bootstrap

if ! out=$($kc config credentials --server $server --realm master --client $bootstrap 2>&1); then
  if [[ $out == *invalid_client* || $out == *unauthorized_client* ]]; then
    echo "The bootstrap account is gone or its secret changed. If setup finished before, there is nothing to do."
    echo "Otherwise see 'Locked out of the Keycloak console' in the README."
    exit 1
  fi
  echo "$out" >&2
  exit 1
fi

# id of the row whose column 2 is exactly $2, from "id,name" lines
id_of() { grep -m1 -E "^[^,]+,$2\$" <<<"$1" | cut -d, -f1 || true; }
executions() { $kc get "authentication/flows/$2/executions" -r "$1" --fields "id,$3" --format csv --noquotes; }
# require REALM FLOW COLUMN NAME REQUIREMENT: set the requirement of one step of a flow.
# The priority has to be sent back, or Keycloak resets it to 0 and the steps change order.
require() {
  local id priority
  id=$(id_of "$(executions "$1" "$2" "$3")" "$4")
  [[ -n $id ]] || { echo "step '$4' not found in flow $2 of $1" >&2; exit 1; }
  priority=$(executions "$1" "$2" priority | grep "^$id," | cut -d, -f2)
  $kc update "authentication/flows/$2/executions" -r "$1" \
    -b "{\"id\":\"$id\",\"requirement\":\"$5\",\"priority\":$priority}"
}
flow_exists() { [[ -n $(id_of "$($kc get authentication/flows -r "$1" --fields id,alias --format csv --noquotes)" "$2") ]]; }
copy_browser_flow() { $kc create authentication/flows/browser/copy -r "$1" -s "newName=$2" >/dev/null; }

echo "== master realm: every sign-in needs a one-time code"
flow=browser-2fa
if [[ $($kc get realms/master --fields browserFlow --format csv --noquotes) != "$flow" ]]; then
  if flow_exists master $flow; then
    id=$(id_of "$($kc get authentication/flows -r master --fields id,alias --format csv --noquotes)" $flow)
    $kc delete "authentication/flows/$id" -r master
  fi
  copy_browser_flow master $flow
  require master $flow displayName "$flow Browser - Conditional 2FA" REQUIRED
  require master $flow providerId conditional-user-configured DISABLED
  require master $flow providerId conditional-credential DISABLED
  require master $flow providerId auth-otp-form REQUIRED
  $kc update realms/master -s browserFlow=$flow
fi
$kc update realms/master -s registrationAllowed=false -s resetPasswordAllowed=false \
  -s bruteForceProtected=true -s failureFactor=5 -s waitIncrementSeconds=60 -s maxFailureWaitSeconds=900 \
  -s 'passwordPolicy="length(14) and notUsername(undefined)"'

echo "== sabbora realm: administrators need a one-time code, for others it is optional"
if [[ $($kc get realms/sabbora --fields browserFlow --format csv --noquotes) != "$flow" ]]; then
  if flow_exists sabbora $flow; then
    id=$(id_of "$($kc get authentication/flows -r sabbora --fields id,alias --format csv --noquotes)" $flow)
    $kc delete "authentication/flows/$id" -r sabbora
  fi
  copy_browser_flow sabbora $flow
  # the copied step asks anyone who set up a code; leave administrators to the step below,
  # or they would be asked twice
  $kc create "authentication/flows/$flow%20Browser%20-%20Conditional%202FA/executions/execution" -r sabbora \
    -s provider=conditional-user-role >/dev/null
  id=$(id_of "$(executions sabbora $flow providerId)" conditional-user-role)
  $kc create "authentication/executions/$id/config" -r sabbora -s alias=not-an-administrator \
    -s 'config.condUserRole=sabbora-admin' -s 'config.negate=true' >/dev/null
  require sabbora $flow providerId conditional-user-role REQUIRED

  $kc create "authentication/flows/$flow%20forms/executions/flow" -r sabbora -s alias=administrator-2fa \
    -s type=basic-flow -s provider=registration-page-form -s 'description=One-time code for administrators' >/dev/null
  require sabbora $flow displayName administrator-2fa CONDITIONAL
  $kc create authentication/flows/administrator-2fa/executions/execution -r sabbora -s provider=conditional-user-role >/dev/null
  $kc create authentication/flows/administrator-2fa/executions/execution -r sabbora -s provider=auth-otp-form >/dev/null
  id=$(id_of "$(executions sabbora administrator-2fa providerId)" conditional-user-role)
  $kc create "authentication/executions/$id/config" -r sabbora -s alias=is-an-administrator \
    -s 'config.condUserRole=sabbora-admin' -s 'config.negate=false' >/dev/null
  require sabbora administrator-2fa providerId conditional-user-role REQUIRED
  require sabbora administrator-2fa providerId auth-otp-form REQUIRED
  $kc update realms/sabbora -s browserFlow=$flow
fi
# no password sign-in outside the browser flow
id=$($kc get clients -r sabbora -q clientId=admin-cli --fields id --format csv --noquotes)
$kc update "clients/$id" -r sabbora -s directAccessGrantsEnabled=false

echo "== personal administrator: $KEYCLOAK_ADMIN"
user=$($kc get users -r master -q "username=$KEYCLOAK_ADMIN" -q exact=true --fields id --format csv --noquotes)
if [[ -z $user ]]; then
  user=$($kc create users -r master -i -s "username=$KEYCLOAK_ADMIN" -s enabled=true \
    -s 'requiredActions=["UPDATE_PASSWORD","CONFIGURE_TOTP"]')
fi
$kc add-roles -r master --uid "$user" --rolename admin
$kc update "users/$user/reset-password" -r master -n -f - <<JSON
{"type":"password","temporary":true,"value":"$KEYCLOAK_ADMIN_PASSWORD"}
JSON

echo "== deleting the bootstrap account"
id=$($kc get clients -r master -q clientId=$bootstrap --fields id --format csv --noquotes)
$kc delete "clients/$id" -r master
echo "Done. Sign in as $KEYCLOAK_ADMIN at the admin console, then change the password and scan the QR code."
