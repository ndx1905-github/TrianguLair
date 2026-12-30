#!/usr/bin/env bash
# The web app on ANOTHER origin than the Nextcloud (apps/mobile/e2e-nc/hosted-cross-origin.spec.ts):
# a hosted guest's new device pairs by pasting the codes and another restores with the 12 words,
# every request crossing origins; and one-step hosted invitations (e2e-nc/one-step-invite.spec.ts:
# a throwaway account, TL_HOST_USER, logged in, invites a friend who joins in one screen; deleted
# at the end). Both servers get https names (host.example, app.example) through
# small TLS proxies (tls-proxy.mjs, a throwaway certificate), mapped to 127.0.0.1 in the browser only.
# Called by smoke.sh when TL_E2E_WEB names a web export (TL_HOSTED_INVITE: an invitation token of
# the host, made with the browser session; made by the test itself when absent); by hand:
#   bash nextcloud/tests/cross-origin.sh <Nextcloud port> <web export dir> <app password> '<occ command>'
set -uo pipefail
NCPORT="$1"; WEB="$2"; APPPW="$3"; OCC="$4"
HERE="$(cd "$(dirname "$0")" && pwd)"; MOBILE="$HERE/../../apps/mobile"
T="$(mktemp -d)"; pids=()
HUSER=tlhost; HPASS="Tl-$(openssl rand -hex 12)-Aa1"
# `occ` with the new account's password in its environment (the usual `docker exec … php occ`).
OCC_ENV="${OCC/docker exec/docker exec -e OC_PASS=$HPASS}"
cleanup() {
  $OCC user:delete "$HUSER" >/dev/null 2>&1
  for p in "${pids[@]}"; do kill "$p" 2>/dev/null; done
  for k in overwritehost overwriteprotocol overwrite.cli.url; do $OCC config:system:delete "$k" >/dev/null 2>&1; done
  $OCC config:system:delete trusted_domains 9 >/dev/null 2>&1
  rm -rf "$T"
}
trap cleanup EXIT
$OCC config:system:set trusted_domains 9 --value=host.example >/dev/null
$OCC config:system:set overwritehost --value=host.example >/dev/null
$OCC config:system:set overwriteprotocol --value=https >/dev/null
$OCC config:system:set overwrite.cli.url --value=https://host.example >/dev/null
# The host of the one-step invitation: an account of its own, no first-run wizard over the app.
OC_PASS="$HPASS" $OCC_ENV user:add --password-from-env --display-name=Dominique "$HUSER" >/dev/null || echo "cross-origin: could not create $HUSER"
$OCC app:disable firstrunwizard >/dev/null 2>&1 || true
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$T/key.pem" -out "$T/cert.pem" -days 1 -subj "/CN=host.example" -addext "subjectAltName=DNS:host.example,DNS:app.example" >/dev/null 2>&1
python3 "$MOBILE/scripts/serve.py" "$WEB" 8091 >/dev/null 2>&1 & pids+=($!)
node "$HERE/tls-proxy.mjs" "$T/key.pem" "$T/cert.pem" "8443=$NCPORT=host.example" 8444=8091=app.example & pids+=($!)
sleep 2
cd "$MOBILE" && env -u NODE_PATH TL_HOSTED_INVITE="${TL_HOSTED_INVITE:-}" TL_HOST_USER="$HUSER" TL_HOST_PASS="$HPASS" TL_NC_PUBLIC=https://host.example TL_NC_INTERNAL="http://127.0.0.1:$NCPORT" TL_APP_ORIGIN=https://app.example TL_NC_APPPW="$APPPW" \
  TL_HOST_RULES="MAP host.example 127.0.0.1:8443, MAP app.example 127.0.0.1:8444" \
  node node_modules/@playwright/test/cli.js test -c e2e-nc/playwright.config.ts
