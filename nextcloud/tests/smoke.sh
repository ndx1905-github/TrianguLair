#!/usr/bin/env bash
# Installs the built app (build/nextcloud/triangulair) in a real Nextcloud (official Docker image)
# and checks its routes with curl: the web app's Content Security Policy, the base path replaced,
# the service worker's narrow scope, caching, the SPA fallback, the iPhone pairing manifest, the
# config with and without an account, the folder's public link read anonymously over public
# WebDAV and its CORS for friends (reads of that link only), the personal setting and its French
# translation, the installable app's manifest, hosted guests (invitation, the guest's storage with
# its token, quota, media refused, public read with CORS, revocation), hosted friend invitations
# (the owner's app, a guest's credits consumed on redemption, 0 refuses, tree, suspension), account requests of visitors
# (closed without a key, sealed request, polling secret hashed, answer, refusal, forget), the translation proxy for
# friends (token, CORS, limits, rotation, a stub Ollama, nothing stored) and for the user's own app
# ("my server": app password or session, own limit, Tailscale addresses accepted, link-local refused), WebDAV with an app password
# on the Nextcloud origin (with and without the browser's session cookie), the users' key copies
# ("Keys kept in Nextcloud": owner only, administrator default, opt-in, off deletes), drops with
# a password and with outgoing federation off, the end-to-end flow of a suggestion without an
# account (TL_E2E_APP), the « New content to moderate » notifications (drop, account request: coalesced, cleared; friends' pings « Something new from a friend », coalesced per drop; Web Push
# subscriptions), and a clean removal. Not a required check (CI job "nextcloud app
# (docker)"); run it by hand with Docker:
#
#   (cd apps/mobile && npm run build:nextcloud) && bash nextcloud/tests/smoke.sh nextcloud:30-apache
set -uo pipefail

IMAGE="${1:-nextcloud:30-apache}"
PORT="${PORT:-8080}"
NAME="tl-nc-smoke-$$"
APP="$(cd "$(dirname "$0")/../.." && pwd)/build/nextcloud/triangulair"
BASE="http://localhost:$PORT"
ADMIN=admin
PASS='Smoke-Test-Pass-2026'
TMP="$(mktemp -d)"
failures=0

[ -f "$APP/appinfo/info.xml" ] && [ -f "$APP/web/index.html" ] || { echo "Build the app first: cd apps/mobile && npm run build:nextcloud"; exit 1; }

cleanup() {
  if [ "$failures" -gt 0 ]; then docker logs "$NAME" 2>&1 | tail -n 40 || true; fi
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT

ok() { echo "  ok   $1"; }
ko() { echo "  FAIL $1"; failures=$((failures + 1)); }
check() { # <description> <command...>
  local what="$1"; shift
  if "$@" >/dev/null 2>&1; then ok "$what"; else ko "$what"; fi
}
occ() { docker exec -u www-data "$NAME" php occ "$@"; }
header() { # <file> <name>: a response header's value
  grep -i "^$2:" "$1" | head -n1 | cut -d: -f2- | tr -d '\r' | sed 's/^ *//'
}
FRIEND='https://friend.example.org'
cors() { # <method> <url> [curl args...]: the response headers of a request from a friend's origin, in $TMP/c
  local m="$1" u="$2"; shift 2
  curl -sS -o /dev/null -D "$TMP/c" -X "$m" -H "Origin: $FRIEND" "$@" "$u" || true
}
acao_is_star() { [ "$(header "$TMP/c" access-control-allow-origin)" = '*' ] && [ "$(grep -ci '^access-control-allow-origin:' "$TMP/c")" = 1 ] && ! grep -qi '^access-control-allow-credentials:' "$TMP/c"; }
no_cors() { ! grep -qi '^access-control-' "$TMP/c"; }
notes() { # <kind>: the admin's live TrianguLair notifications of that kind (lib/Service/ModerationNotifier.php), as JSON
  curl -fsS -u "$ADMIN:$PASS" -H 'OCS-APIRequest: true' -H 'Accept: application/json' "$BASE/ocs/v2.php/apps/notifications/api/v2/notifications" \
    | jq --arg k "$1" '[.ocs.data[] | select(.app == "triangulair" and .object_id == $k)]'
}

echo "== $IMAGE"
docker run -d --name "$NAME" -p "$PORT:80" \
  -e SQLITE_DATABASE=nextcloud -e NEXTCLOUD_ADMIN_USER="$ADMIN" -e NEXTCLOUD_ADMIN_PASSWORD="$PASS" \
  -e NEXTCLOUD_TRUSTED_DOMAINS=localhost "$IMAGE" >/dev/null

for _ in $(seq 1 120); do
  if curl -fsS "$BASE/status.php" 2>/dev/null | grep -q '"installed":true'; then break; fi
  sleep 3
done
curl -fsS "$BASE/status.php" | grep -q '"installed":true' || { ko "Nextcloud did not install"; exit 1; }
version=$(curl -fsS "$BASE/status.php" | sed -n 's/.*"version":"\([0-9]*\)\..*/\1/p')
echo "   Nextcloud $version"

# Copied in once Nextcloud is installed (a volume there would leave custom_apps to root), owned by
# the web server, as an administrator extracting the archive would (occ app:remove deletes it).
docker cp "$APP" "$NAME:/var/www/html/custom_apps/triangulair"
docker exec "$NAME" chown -R www-data:www-data /var/www/html/custom_apps/triangulair
occ app:enable triangulair
occ app:enable notifications >/dev/null 2>&1 || true
# The web server's own memory cache (APCu) may still hold the route list from before the app was
# enabled (seen on Nextcloud 35, where `occ router:list` lists the routes but the web answers 404):
# restart it, as after an upgrade.
docker restart "$NAME" >/dev/null
for _ in $(seq 1 60); do curl -fsS "$BASE/status.php" >/dev/null 2>&1 && break; sleep 2; done
check "app enabled" sh -c "docker exec -u www-data $NAME php occ app:list --output=json | grep -q '\"triangulair\"'"

W="$BASE/index.php/apps/triangulair/web"

# The web app's page.
curl -sS -D "$TMP/h" -o "$TMP/index.html" "$W/"
if ! grep -q "^HTTP/1.1 200" "$TMP/h"; then
  echo "   diagnostics: $(head -n1 "$TMP/h")"
  sed -e 's/<[^>]*>/ /g' "$TMP/index.html" | tr -s ' \n' ' ' | cut -c1-600; echo
  for u in "$BASE/index.php/apps/triangulair/api/v1/config" "$W/sw.js"; do echo "   $u: $(curl -sS -o /dev/null -w '%{http_code}' "$u")"; done
  occ app:list | grep -A1 -i triangulair || true
  occ router:list triangulair 2>&1 | head -n 20 || true
  docker exec "$NAME" sh -c 'tail -n 20 /var/www/html/data/nextcloud.log 2>/dev/null; ls -la /var/www/html/custom_apps' || true
fi
csp=$(header "$TMP/h" content-security-policy)
check "page: HTTP 200" grep -q "^HTTP/1.1 200" "$TMP/h"
check "CSP: script-src 'self' 'wasm-unsafe-eval'" sh -c "echo \"$csp\" | grep -q \"script-src 'self' 'wasm-unsafe-eval'\""
check "CSP: no 'unsafe-eval'" sh -c "! echo \"$csp\" | grep -q \"'unsafe-eval'\""
check "CSP: no nonce, no strict-dynamic" sh -c "! echo \"$csp\" | grep -Eq \"nonce-|strict-dynamic\""
check "CSP: worker-src 'self' blob:" sh -c "echo \"$csp\" | grep -q \"worker-src 'self' blob:\""
check "CSP: frame-ancestors 'self'" sh -c "echo \"$csp\" | grep -q \"frame-ancestors 'self'\""
check "CSP: connect-src has OpenFreeMap" sh -c "echo \"$csp\" | grep -q 'connect-src .*https://tiles.openfreemap.org'"
check "page: base path replaced" grep -q 'src="/index.php/apps/triangulair/web/_expo/static/js/web/entry-' "$TMP/index.html"
check "page: no placeholder left" sh -c "! grep -q triangulair-nextcloud-base $TMP/index.html"
check "page: no inline script" sh -c "! grep -Eq '<script>' $TMP/index.html"
grep -i '^cache-control:' "$TMP/h" | grep -q no-cache && ok "page: Cache-Control no-cache" || ko "page: Cache-Control no-cache"

# The service worker: narrow scope.
curl -sS -D "$TMP/h" -o "$TMP/sw.js" "$W/sw.js"
swa=$(header "$TMP/h" service-worker-allowed)
[ "$swa" = "/index.php/apps/triangulair/web/" ] && ok "sw.js: Service-Worker-Allowed $swa" || ko "sw.js: Service-Worker-Allowed is \"$swa\""
check "sw.js: JavaScript" sh -c "grep -i '^content-type:' $TMP/h | grep -q javascript"
check "sw.js: has the CSP too (workers run under their own)" sh -c "grep -qi '^content-security-policy:.*wasm-unsafe-eval' $TMP/h"
check "sw.js: base path replaced" grep -q '"base":"/index.php/apps/triangulair/web"' "$TMP/sw.js"

# A content-hashed bundle: cached for good, no placeholder.
entry=$(grep -o '/index.php/apps/triangulair/web/_expo/static/js/web/entry-[0-9a-f]*\.js' "$TMP/index.html" | head -n1 || true)
curl -sS -D "$TMP/h" -o "$TMP/entry.js" "$BASE$entry"
check "bundle: HTTP 200" grep -q "^HTTP/1.1 200" "$TMP/h"
check "bundle: immutable" sh -c "grep -i '^cache-control:' $TMP/h | grep -q immutable"
check "bundle: no placeholder left" sh -c "! grep -q triangulair-nextcloud-base $TMP/entry.js"
etag=$(header "$TMP/h" etag)
code=$(curl -sS -o /dev/null -w '%{http_code}' -H "If-None-Match: $etag" "$BASE$entry")
[ "$code" = 304 ] && ok "bundle: 304 with its ETag" || echo "  note bundle: If-None-Match answered $code"

# Routes of the web app, missing files, the pretty-URL form.
check "route /settings: the app" sh -c "curl -fsS '$W/settings' | grep -q 'entry-'"
check "route /place/x: the app" sh -c "curl -fsS '$W/place/abc' | grep -q 'entry-'"
code=$(curl -sS -o /dev/null -w '%{http_code}' "$W/missing-file.js")
[ "$code" = 404 ] && ok "missing file: 404" || ko "missing file: $code"
check "no path traversal" sh -c "! curl -sS --path-as-is '$W/icons/%2e%2e/%2e%2e/appinfo/info.xml' | grep -q '<id>triangulair</id>'"
loc=$(curl -sS -o /dev/null -w '%{redirect_url}' "$BASE/apps/triangulair/web/settings")
case "$loc" in
  *"/index.php/apps/triangulair/web/settings") ok "pretty URL redirected to the index.php form" ;;
  "") echo "  note pretty URLs not enabled on this server" ;;
  *) ko "pretty URL redirected to $loc" ;;
esac

# The iPhone pairing manifest.
curl -fsS "$W/pair.webmanifest?ref=AQID.abandon-ability-able-about-above-absent" -o "$TMP/m.json"
check "pair manifest: start on the transfer" grep -q '"start_url": "/index.php/apps/triangulair/web/pair?ref=AQID.abandon-ability-able-about-above-absent"' "$TMP/m.json"
check "pair manifest: same app id" grep -q '"id": "/index.php/apps/triangulair/web/"' "$TMP/m.json"

# An invitation carried into an iPhone's Home Screen app (lib/Service/HandoffService.php): sealed
# bytes kept one hour under a hashed id, given once; the manifest starts the app on it.
HAPI="$BASE/index.php/apps/triangulair/api/v1"
hblob="$(head -c 120 /dev/urandom | base64 -w0 | tr '+/' '-_' | tr -d '=')"
curl -sS -H 'Content-Type: application/json' -X POST -d "{\"blob\":\"$hblob\"}" "$HAPI/handoff" -o "$TMP/ho.json"
hid=$(jq -r '.id // empty' "$TMP/ho.json")
[ ${#hid} = 40 ] && ok "handoff: kept, an opaque id" || ko "handoff: create said $(cat "$TMP/ho.json")"
code=$(curl -sS -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -X POST -d '{"blob":"not base64!"}' "$HAPI/handoff")
[ "$code" = 400 ] && ok "handoff: junk refused (400)" || ko "handoff: junk answered $code"
hk="$(printf 'k%.0s' $(seq 43))"
curl -fsS "$W/invite.webmanifest?h=$hid&k=$hk" -o "$TMP/im.json"
check "invite manifest: the Home Screen app starts on the invitation" grep -q "\"start_url\": \"/index.php/apps/triangulair/web/i?h=$hid&k=$hk\"" "$TMP/im.json"
check "invite manifest: same app id" grep -q '"id": "/index.php/apps/triangulair/web/"' "$TMP/im.json"
curl -fsS "$W/invite.webmanifest?h=bad&k=bad" -o "$TMP/im.json"
check "invite manifest: a bad handoff gives the usual start" sh -c "! grep -q 'i?h=' '$TMP/im.json'"
sql() { docker exec -u www-data "$NAME" php -r '$d = new PDO("sqlite:/var/www/html/data/nextcloud.db"); foreach ($d->query($argv[1])->fetchAll(PDO::FETCH_COLUMN) as $v) echo $v, "\n";' "$1"; }
hstored=$(sql "select id_hash from oc_triangulair_handoff" 2>/dev/null)
[ "$hstored" = "$(printf %s "$hid" | sha256sum | cut -d' ' -f1)" ] && ok "handoff: only the id's SHA-256 is stored" || ko "handoff: stored $hstored"
curl -sS -D "$TMP/c" -H "Origin: $FRIEND" -H 'Content-Type: application/json' -X POST -d "{\"id\":\"$hid\"}" "$HAPI/handoff/take" -o "$TMP/ht.json"
check "handoff: taken once, the same bytes, CORS *" sh -c "jq -e --arg b '$hblob' '.blob == \$b' '$TMP/ht.json' >/dev/null && grep -qi '^access-control-allow-origin: \*' '$TMP/c'"
code=$(curl -sS -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -X POST -d "{\"id\":\"$hid\"}" "$HAPI/handoff/take")
[ "$code" = 404 ] && ok "handoff: single use (second take 404)" || ko "handoff: second take answered $code"
[ "$(sql "select count(*) from oc_triangulair_handoff" 2>/dev/null)" = 0 ] && ok "handoff: nothing left once taken" || ko "handoff: a row is left"

# The page inside Nextcloud.
curl -sS -c "$TMP/jar" -b "$TMP/jar" -o /dev/null "$BASE/login"
code=$(curl -sS -o "$TMP/page.html" -w '%{http_code}' -u "$ADMIN:$PASS" "$BASE/index.php/apps/triangulair/")
[ "$code" = 200 ] && ok "Nextcloud page: 200" || ko "Nextcloud page: $code"
check "Nextcloud page: the frame" grep -q 'id="triangulair-frame" src="/index.php/apps/triangulair/web/"' "$TMP/page.html"

# Config: anonymous, then with the account (Basic auth, as a phone's app password). The cookie jar
# follows the session Nextcloud renews at each Basic-auth login (its CSRF token lives in it).
check "config anonymous: no user" sh -c "curl -fsS '$BASE/index.php/apps/triangulair/api/v1/config' | jq -e '.app == \"triangulair\" and .user == null'"
curl -fsS -u "$ADMIN:$PASS" -H 'X-Requested-With: XMLHttpRequest' -c "$TMP/jar2" "$BASE/index.php/apps/triangulair/api/v1/config" -o "$TMP/config.json"
check "config with an account: uid" jq -e --arg u "$ADMIN" '.user.uid == $u' "$TMP/config.json"
check "config with an account: WebDAV folder (the folder layout: TrianguLair › My places)" jq -e --arg u "$ADMIN" '.user.davUrl | endswith("/remote.php/dav/files/" + $u + "/TrianguLair/My%20places/")' "$TMP/config.json"
# The owner's data folder in URLs, and as a path for the OCS Share API (lib/Service/LayoutService.php).
TLF='TrianguLair/My%20places'
TLP='/TrianguLair/My places'

# WebDAV with an app password on the Nextcloud origin itself (the web app served by this app: a
# paired device, or "Use my Nextcloud account"): Basic auth, same Origin, X-Requested-With, no
# cookies, as the app sends it (credentials: 'omit'). Then the same request with the browser's
# Nextcloud session cookie too: Nextcloud takes the session, ignores Authorization, and refuses
# methods other than GET/HEAD/OPTIONS without the session's CSRF token (401 "CSRF check not passed",
# with a right app password): the cause of "HTTP 401" on the Nextcloud origin, why the app never
# sends cookies with an app password. With the session's token, the page's own session way works.
apppw=$(docker exec -u www-data -e NC_PASS="$PASS" "$NAME" php occ user:auth-tokens:add --password-from-env "$ADMIN" 2>/dev/null | tail -n1 | tr -d '\r')
[ ${#apppw} -ge 20 ] && ok "app password created with occ (user:auth-tokens:add)" || ko "app password: \"$apppw\""
D="$BASE/remote.php/dav/files/$ADMIN"
same() { curl -sS -o "$TMP/dav" -w '%{http_code}' -H "Origin: $BASE" -H 'X-Requested-With: XMLHttpRequest' -u "$ADMIN:$apppw" "$@"; }
code=$(same -X PROPFIND -H 'Depth: 0' "$D/")
[ "$code" = 207 ] && ok "app password, same origin, no cookies: PROPFIND 207" || ko "app password PROPFIND answered $code"
same -X MKCOL "$D/TrianguLair/" >/dev/null
code=$(same -X MKCOL "$D/$TLF/")
case "$code" in 201|405) ok "app password: MKCOL ($code)" ;; *) ko "app password MKCOL answered $code" ;; esac
code=$(same -T "$TMP/m.json" "$D/$TLF/.triangulair-test-smoke.bin")
case "$code" in 201|204) ok "app password: PUT ($code)" ;; *) ko "app password PUT answered $code" ;; esac
code=$(same -I "$D/$TLF/.triangulair-test-smoke.bin")
[ "$code" = 200 ] && ok "app password: HEAD 200" || ko "app password HEAD answered $code"
code=$(same -X DELETE "$D/$TLF/.triangulair-test-smoke.bin")
[ "$code" = 204 ] && ok "app password: DELETE 204" || ko "app password DELETE answered $code"
# A logged-in browser session (its cookies), as in the page inside Nextcloud: the login form, as
# a browser posts it (a session made by a Basic-auth request is a client login, not this).
curl -sS -c "$TMP/sess" -b "$TMP/sess" -o "$TMP/login.html" "$BASE/index.php/login"
ltoken=$(grep -o 'data-requesttoken="[^"]*"' "$TMP/login.html" | head -n1 | cut -d'"' -f2)
code=$(curl -sS -c "$TMP/sess" -b "$TMP/sess" -o /dev/null -w '%{http_code}' -H "Origin: $BASE" \
  --data-urlencode "user=$ADMIN" --data-urlencode "password=$PASS" --data-urlencode "requesttoken=$ltoken" \
  --data-urlencode 'timezone=UTC' --data-urlencode 'timezone_offset=0' "$BASE/index.php/login")
stoken=$(curl -fsS -b "$TMP/sess" -c "$TMP/sess" -H 'X-Requested-With: XMLHttpRequest' "$BASE/index.php/apps/triangulair/api/v1/config" | jq -r '.user.requestToken // empty')
[ -n "$stoken" ] && ok "browser login: a session (login answered $code)" || ko "browser login: no session (login answered $code)"
code=$(same -b "$TMP/sess" -T "$TMP/m.json" "$D/$TLF/.triangulair-test-cookie.bin")
if [ "$code" = 401 ]; then
  ok "app password + session cookie: PUT refused (401, $(grep -o 'CSRF check not passed' "$TMP/dav" | head -n1 || echo 'no message'))"
else
  echo "  note app password + session cookie: PUT answered $code (this Nextcloud does not refuse it)"
fi
code=$(same -b "$TMP/sess" -X PROPFIND -H 'Depth: 0' "$D/$TLF/")
[ "$code" = 401 ] && echo "  note app password + session cookie: PROPFIND refused too (401)" || echo "  note app password + session cookie: PROPFIND answered $code"
code=$(curl -sS -o /dev/null -w '%{http_code}' -b "$TMP/sess" -H "Origin: $BASE" -H 'X-Requested-With: XMLHttpRequest' -H "requesttoken: $stoken" -T "$TMP/m.json" "$D/$TLF/.triangulair-test-session.bin")
case "$code" in 201|204) ok "session cookie + its CSRF token (the page's own way): PUT ($code)" ;; *) ko "session PUT answered $code" ;; esac
curl -sS -o /dev/null -u "$ADMIN:$apppw" -X DELETE "$D/$TLF/.triangulair-test-session.bin" || true
curl -sS -o /dev/null -u "$ADMIN:$apppw" -X DELETE "$D/$TLF/.triangulair-test-cookie.bin" || true
# After the refusal above, the app password still works without cookies (no lockout).
code=$(same -X PROPFIND -H 'Depth: 0' "$D/$TLF/")
[ "$code" = 207 ] && ok "app password, no cookies, after the refused cookie request: PROPFIND 207" || ko "app password after refusal answered $code"

# The public link (POST share, with the session's CSRF token).
token=$(jq -r '.user.requestToken' "$TMP/config.json")
curl -sS -u "$ADMIN:$PASS" -b "$TMP/jar2" -c "$TMP/jar2" -H "requesttoken: $token" -H 'X-Requested-With: XMLHttpRequest' -X POST "$BASE/index.php/apps/triangulair/api/v1/share" -o "$TMP/share.json" -w '%{http_code}\n' > "$TMP/share.code" || true
echo "   share: HTTP $(cat "$TMP/share.code") $(cat "$TMP/share.json")"
if [ "${version:-0}" -ge 29 ]; then
  read_url=$(jq -r '.share.readUrl // empty' "$TMP/share.json")
  if [ -n "$read_url" ]; then
    ok "share: public read address $read_url"
    # Friends read anonymously over public WebDAV: put a file with the account, read it without.
    curl -fsS -u "$ADMIN:$PASS" -T "$TMP/m.json" "$BASE/remote.php/dav/files/$ADMIN/$TLF/probe.json" >/dev/null
    read_url="${read_url/http:\/\/localhost\//$BASE/}"
    check "share: file read anonymously at the read address" sh -c "curl -fsS '${read_url}probe.json' | grep -q start_url"

    # CORS for friends' apps on another origin (lib/Dav/FriendsCorsPlugin.php): reads of this
    # link only, never writes, never another link.
    cors OPTIONS "${read_url}probe.json" -H 'Access-Control-Request-Method: PROPFIND' -H 'Access-Control-Request-Headers: depth, x-requested-with'
    check "CORS: preflight of a read answered (2xx)" grep -Eq '^HTTP/[0-9.]+ 20[04]' "$TMP/c"
    check "CORS: preflight has ACAO * once, no credentials" acao_is_star
    check "CORS: preflight allows GET, HEAD, PROPFIND" sh -c "grep -i '^access-control-allow-methods:' $TMP/c | grep -q 'GET, HEAD, PROPFIND, OPTIONS'"
    check "CORS: preflight allows Depth and Range" sh -c "grep -i '^access-control-allow-headers:' $TMP/c | grep -qi 'Depth, Range'"
    check "CORS: preflight never allows writes" sh -c "! grep -i '^access-control-allow-methods:' $TMP/c | grep -Eq 'PUT|DELETE|MOVE|COPY|MKCOL|PROPPATCH|POST'"
    cors GET "${read_url}probe.json"
    check "CORS: GET 200" sh -c "grep -Eq '^HTTP/[0-9.]+ 200' $TMP/c"
    check "CORS: GET has ACAO *, no credentials" acao_is_star
    check "CORS: GET exposes ETag, Content-Length, Last-Modified" sh -c "grep -i '^access-control-expose-headers:' $TMP/c | grep -q 'ETag.*Content-Length.*Last-Modified'"
    cors HEAD "${read_url}probe.json" -I
    check "CORS: HEAD has ACAO *" acao_is_star
    cors GET "${read_url}missing.json"
    check "CORS: a missing file (404) still has ACAO * (the reader must see the 404)" sh -c "grep -Eq '^HTTP/[0-9.]+ 404' $TMP/c && grep -qi '^access-control-allow-origin: \\*' $TMP/c"
    cors PROPFIND "$read_url" -H 'Depth: 1' -H 'X-Requested-With: XMLHttpRequest'
    check "CORS: PROPFIND 207 with ACAO *" sh -c "grep -Eq '^HTTP/[0-9.]+ 207' $TMP/c && grep -qi '^access-control-allow-origin: \\*' $TMP/c"
    cors OPTIONS "${read_url}x.json" -H 'Access-Control-Request-Method: PUT'
    check "CORS: preflight of a PUT gets no CORS header" no_cors
    cors OPTIONS "${read_url}probe.json" -H 'Access-Control-Request-Method: DELETE'
    check "CORS: preflight of a DELETE gets no CORS header" no_cors
    cors PUT "${read_url}x.json" -H 'X-Requested-With: XMLHttpRequest' --data-binary x
    check "CORS: PUT gets no CORS header" no_cors
    cors DELETE "${read_url}probe.json" -H 'X-Requested-With: XMLHttpRequest'
    check "CORS: DELETE gets no CORS header" no_cors
    check "CORS: the file is still there (read-only link)" sh -c "curl -fsS '${read_url}probe.json' | grep -q start_url"

    # Another link of the same account (not the TrianguLair folder): no CORS at all.
    curl -fsS -u "$ADMIN:$PASS" -X MKCOL "$BASE/remote.php/dav/files/$ADMIN/Other" >/dev/null
    curl -fsS -u "$ADMIN:$PASS" -T "$TMP/m.json" "$BASE/remote.php/dav/files/$ADMIN/Other/probe.json" >/dev/null
    other=$(curl -fsS -u "$ADMIN:$PASS" -H 'OCS-APIRequest: true' -H 'Accept: application/json' -X POST \
      -d 'path=/Other&shareType=3&permissions=1' "$BASE/ocs/v2.php/apps/files_sharing/api/v1/shares" | jq -r '.ocs.data.token // empty')
    if [ -n "$other" ]; then
      check "another link: readable anonymously" sh -c "curl -fsS '$BASE/public.php/dav/files/$other/probe.json' | grep -q start_url"
      cors GET "$BASE/public.php/dav/files/$other/probe.json"
      check "another link: GET gets no CORS header" no_cors
      cors OPTIONS "$BASE/public.php/dav/files/$other/probe.json" -H 'Access-Control-Request-Method: GET'
      check "another link: preflight gets no CORS header" no_cors
    else
      ko "another link: could not be made"
    fi

    # File drops of personal links (suggestions): PUT and its preflight are allowed from another
    # origin only on an upload-only link of <TrianguLair folder>/inbox/<link id>/, size-capped.
    ocs_share() { # <path> <permissions>: the token of a new public link
      curl -fsS -u "$ADMIN:$PASS" -H 'OCS-APIRequest: true' -H 'Accept: application/json' -X POST \
        --data-urlencode "path=$1" -d "shareType=3&permissions=$2" "$BASE/ocs/v2.php/apps/files_sharing/api/v1/shares" | jq -r '.ocs.data.token // empty'
    }
    curl -fsS -u "$ADMIN:$PASS" -X MKCOL "$BASE/remote.php/dav/files/$ADMIN/$TLF/inbox" >/dev/null || true
    curl -fsS -u "$ADMIN:$PASS" -X MKCOL "$BASE/remote.php/dav/files/$ADMIN/$TLF/inbox/abcdefghijkl" >/dev/null || true
    drop=$(ocs_share "$TLP/inbox/abcdefghijkl" 4)
    if [ -n "$drop" ]; then
      D="$BASE/public.php/dav/files/$drop"
      head -c 300 /dev/urandom > "$TMP/s.tls"
      head -c 9000 /dev/urandom > "$TMP/big.tls"
      cors OPTIONS "$D/lz0abc-AAAAAAAAAAAA.tls" -H 'Access-Control-Request-Method: PUT' -H 'Access-Control-Request-Headers: content-type'
      check "drop: preflight of a PUT answered (2xx)" grep -Eq '^HTTP/[0-9.]+ 20[04]' "$TMP/c"
      check "drop: preflight has ACAO * once, no credentials" acao_is_star
      check "drop: preflight allows PUT only" sh -c "grep -i '^access-control-allow-methods:' $TMP/c | grep -q 'PUT, OPTIONS' && ! grep -i '^access-control-allow-methods:' $TMP/c | grep -Eq 'GET|DELETE|PROPFIND'"
      cors OPTIONS "$D/lz0abc-AAAAAAAAAAAA.tls" -H 'Access-Control-Request-Method: GET'
      check "drop: preflight of a read gets no CORS header" no_cors
      cors PUT "$D/lz0abc-AAAAAAAAAAAA.tls" -H 'Content-Type: application/octet-stream' --data-binary "@$TMP/s.tls"
      check "drop: PUT of a suggestion 2xx" grep -Eq '^HTTP/[0-9.]+ 20[1-4]' "$TMP/c"
      check "drop: PUT has ACAO *, no credentials" acao_is_star
      check "drop: the suggestion is in the owner's inbox" sh -c "curl -fsS -u '$ADMIN:$PASS' -o /dev/null '$BASE/remote.php/dav/files/$ADMIN/$TLF/inbox/abcdefghijkl/lz0abc-AAAAAAAAAAAA.tls'"
      # « New content to moderate »: one notification for the owner, without content; a second
      # arrival updates its count (coalesced, no new alert); opening the app's What's new clears it.
      notes drop > "$TMP/n.json"
      check "notify: a drop notifies its owner, once" jq -e 'length == 1 and (.[0].subject | test("moderate")) and (.[0].message | test(": 1$"))' "$TMP/n.json"
      cors PUT "$D/lz0abe-AAAAAAAAAAAA.tls" -H 'Content-Type: application/octet-stream' --data-binary "@$TMP/s.tls"
      notes drop > "$TMP/n.json"
      check "notify: a second arrival is coalesced (one notification, count 2)" jq -e 'length == 1 and (.[0].message | test(": 2$"))' "$TMP/n.json"
      check "notify: the link opens What's new" jq -e '.[0].link | test("/index.php/apps/triangulair/web/whatsnew$")' "$TMP/n.json"
      code=$(curl -sS -o /dev/null -w '%{http_code}' -u "$ADMIN:$PASS" -b "$TMP/jar2" -c "$TMP/jar2" -H "requesttoken: $token" -H 'X-Requested-With: XMLHttpRequest' -X DELETE "$BASE/index.php/apps/triangulair/api/v1/notify")
      notes drop > "$TMP/n.json"
      [ "$code" = 200 ] && jq -e 'length == 0' "$TMP/n.json" >/dev/null && ok "notify: cleared when the app opens What's new" || ko "notify: clear answered $code ($(cat "$TMP/n.json"))"
      # A device transfer's drop (labelled by the app) notifies nobody.
      curl -fsS -u "$ADMIN:$PASS" -X MKCOL "$BASE/remote.php/dav/files/$ADMIN/$TLF/inbox/quietslot123" >/dev/null || true
      qdrop=$(curl -fsS -u "$ADMIN:$PASS" -H 'OCS-APIRequest: true' -H 'Accept: application/json' -X POST \
        --data-urlencode "path=$TLP/inbox/quietslot123" -d 'shareType=3&permissions=4&label=triangulair-quiet' "$BASE/ocs/v2.php/apps/files_sharing/api/v1/shares" | jq -r '.ocs.data.token // empty')
      cors PUT "$BASE/public.php/dav/files/$qdrop/lz0abf-AAAAAAAAAAAA.tls" -H 'Content-Type: application/octet-stream' --data-binary "@$TMP/s.tls"
      notes drop > "$TMP/n.json"
      grep -Eq '^HTTP/[0-9.]+ 20[1-4]' "$TMP/c" && jq -e 'length == 0' "$TMP/n.json" >/dev/null && ok "notify: a device transfer's drop notifies nobody" || ko "notify: quiet drop ($(head -n1 "$TMP/c"), $(cat "$TMP/n.json"))"
      # « Du nouveau chez un ami »: a friend's ping drop (labelled triangulair-ping, one per friend):
      # one notification, not « to moderate »; a second ping on the same drop within 3 h makes no
      # new alert (same notification); another friend's drop alerts again; opening the app clears it.
      pdrop() { # <slot>: the token of a new ping drop
        curl -fsS -u "$ADMIN:$PASS" -X MKCOL "$BASE/remote.php/dav/files/$ADMIN/$TLF/inbox/$1" >/dev/null || true
        curl -fsS -u "$ADMIN:$PASS" -H 'OCS-APIRequest: true' -H 'Accept: application/json' -X POST \
          --data-urlencode "path=$TLP/inbox/$1" -d 'shareType=3&permissions=4&label=triangulair-ping' "$BASE/ocs/v2.php/apps/files_sharing/api/v1/shares" | jq -r '.ocs.data.token // empty'
      }
      p1=$(pdrop pingslot0001)
      p2=$(pdrop pingslot0002)
      head -c 48 /dev/urandom > "$TMP/p.tls"
      cors PUT "$BASE/public.php/dav/files/$p1/lz0ab1-AAAAAAAAAAAA.tls" -H 'Content-Type: application/octet-stream' --data-binary "@$TMP/p.tls"
      notes ping > "$TMP/n.json"
      check "ping: a friend's ping notifies once, « something new », not « to moderate »" jq -e 'length == 1 and (.[0].subject | test("new from a friend")) and (.[0].subject | test("moderate") | not)' "$TMP/n.json"
      notes drop > "$TMP/n2.json"
      check "ping: it is not counted as content to moderate" jq -e 'length == 0' "$TMP/n2.json"
      first=$(jq -r '.[0].notification_id' "$TMP/n.json")
      cors PUT "$BASE/public.php/dav/files/$p1/lz0ab2-AAAAAAAAAAAA.tls" -H 'Content-Type: application/octet-stream' --data-binary "@$TMP/p.tls"
      notes ping > "$TMP/n.json"
      check "ping: a second ping on the same drop within 3 h is coalesced (no new alert)" jq -e --arg id "$first" 'length == 1 and ((.[0].notification_id | tostring) == $id)' "$TMP/n.json"
      cors PUT "$BASE/public.php/dav/files/$p2/lz0ab3-AAAAAAAAAAAA.tls" -H 'Content-Type: application/octet-stream' --data-binary "@$TMP/p.tls"
      notes ping > "$TMP/n.json"
      check "ping: another friend's drop alerts again (one live notification)" jq -e --arg id "$first" 'length == 1 and ((.[0].notification_id | tostring) != $id)' "$TMP/n.json"
      check "ping: the link opens What's new" jq -e '.[0].link | test("/index.php/apps/triangulair/web/whatsnew$")' "$TMP/n.json"
      code=$(curl -sS -o /dev/null -w '%{http_code}' -u "$ADMIN:$PASS" -b "$TMP/jar2" -c "$TMP/jar2" -H "requesttoken: $token" -H 'X-Requested-With: XMLHttpRequest' -X DELETE "$BASE/index.php/apps/triangulair/api/v1/notify/ping")
      notes ping > "$TMP/n.json"
      [ "$code" = 200 ] && jq -e 'length == 0' "$TMP/n.json" >/dev/null && ok "ping: cleared when the app opens" || ko "ping: clear answered $code ($(cat "$TMP/n.json"))"
      cors PUT "$BASE/public.php/dav/files/$p1/lz0ab4-AAAAAAAAAAAA.tls" -H 'Content-Type: application/octet-stream' --data-binary "@$TMP/p.tls"
      notes ping > "$TMP/n.json"
      check "ping: still within 3 h after clearing, the same drop does not alert again" jq -e 'length == 0' "$TMP/n.json"
      # Web Push: only known push services are accepted as subscriptions; the server's VAPID key.
      wp() { curl -sS -u "$ADMIN:$PASS" -b "$TMP/jar2" -c "$TMP/jar2" -H "requesttoken: $token" -H 'X-Requested-With: XMLHttpRequest' -H 'Content-Type: application/json' "$@"; }
      wp "$BASE/index.php/apps/triangulair/api/v1/notify/push" -o "$TMP/wp.json"
      check "push: the server's VAPID public key (65 bytes, base64url)" jq -e '(.key | test("^B[A-Za-z0-9_-]{86}$")) and .subscriptions == 0' "$TMP/wp.json"
      code=$(wp -o /dev/null -w '%{http_code}' -X PUT -d '{"endpoint":"https://push.example.org/x"}' "$BASE/index.php/apps/triangulair/api/v1/notify/push")
      [ "$code" = 400 ] && ok "push: an unknown push service is refused (400)" || ko "push: unknown endpoint answered $code"
      wp -X PUT -d '{"endpoint":"https://fcm.googleapis.com/fcm/send/smoke"}' "$BASE/index.php/apps/triangulair/api/v1/notify/push" -o "$TMP/wp.json"
      check "push: a subscription is kept" jq -e '.subscriptions == 1' "$TMP/wp.json"
      wp -X DELETE -d '{"endpoint":"https://fcm.googleapis.com/fcm/send/smoke"}' "$BASE/index.php/apps/triangulair/api/v1/notify/push" -o "$TMP/wp.json"
      check "push: and removed" jq -e '.subscriptions == 0' "$TMP/wp.json"
      # The owner's app's upload test (tlprobe-…, src/lists/drops.ts probeDrop): with an If-Match no
      # file has, Nextcloud goes through every check and answers 412 without writing anything (a
      # real upload to a file drop makes Nextcloud 34 log « Cannot set extra headers for
      # non-existing file » at error level); nobody is notified; its preflight allows If-Match.
      cors OPTIONS "$D/tlprobe-0123456789abcdef01.tls" -H 'Access-Control-Request-Method: PUT' -H 'Access-Control-Request-Headers: content-type, if-match, x-requested-with'
      if [ "${version:-0}" -ge 31 ]; then
        check "drop: the upload test's preflight allows If-Match" sh -c "grep -i '^access-control-allow-headers:' $TMP/c | grep -qi 'If-Match'"
      fi
      cors PUT "$D/tlprobe-0123456789abcdef01.tls" -H 'Content-Type: application/octet-stream' -H 'X-Requested-With: XMLHttpRequest' -H 'If-Match: "tlprobe-none"' --data-binary "@$TMP/s.tls"
      notes drop > "$TMP/n.json"
      grep -Eq '^HTTP/[0-9.]+ 412' "$TMP/c" && grep -qi '^access-control-allow-origin: \*' "$TMP/c" && jq -e 'length == 0' "$TMP/n.json" >/dev/null && ok "drop: the owner's upload test passes every check (412, ACAO *) and notifies nobody" || ko "drop: upload test ($(head -n1 "$TMP/c"), $(cat "$TMP/n.json"))"
      code=$(curl -sS -o /dev/null -w '%{http_code}' -u "$ADMIN:$PASS" "$BASE/remote.php/dav/files/$ADMIN/$TLF/inbox/abcdefghijkl/tlprobe-0123456789abcdef01.tls")
      [ "$code" = 404 ] && ok "drop: the upload test leaves no file" || ko "drop: the upload test's file is there ($code)"
      # Outgoing federated shares off: public WebDAV refuses every PUT without X-Requested-With
      # (401), the cause of « the map's drop did not answer » in 0.9.0-beta.54; the page sends it.
      occ config:app:set files_sharing outgoing_server2server_share_enabled --value=no >/dev/null
      outgoing_is() { # <true|false>: wait until the server applies it (recent versions cache app settings for a few seconds)
        for _ in $(seq 1 30); do
          [ "$(curl -fsS -u "$ADMIN:$PASS" -H 'OCS-APIRequest: true' -H 'Accept: application/json' "$BASE/ocs/v2.php/cloud/capabilities" | jq -r '.ocs.data.capabilities.files_sharing.federation.outgoing')" = "$1" ] && return 0
          sleep 1
        done
        return 1
      }
      outgoing_is false || echo "  note drop: outgoing federation still on after 30 s"
      code=$(curl -sS -o /dev/null -w '%{http_code}' -X PUT -H "Origin: $FRIEND" -H 'Content-Type: application/octet-stream' --data-binary "@$TMP/s.tls" "$D/lz0abg-AAAAAAAAAAAA.tls")
      [ "$code" = 401 ] && ok "drop: federation off, a PUT without X-Requested-With is refused by Nextcloud (401)" || ko "drop: federation off, a PUT without X-Requested-With answered $code (expected 401)"
      cors PUT "$D/lz0abh-AAAAAAAAAAAA.tls" -H 'Content-Type: application/octet-stream' -H 'X-Requested-With: XMLHttpRequest' --data-binary "@$TMP/s.tls"
      check "drop: federation off, the page's PUT (X-Requested-With) 2xx with ACAO *" sh -c "grep -Eq '^HTTP/[0-9.]+ 20[1-4]' $TMP/c && grep -qi '^access-control-allow-origin: \\*' $TMP/c"
      occ config:app:delete files_sharing outgoing_server2server_share_enabled >/dev/null
      outgoing_is true || echo "  note drop: outgoing federation still off after 30 s"
      # A drop with a password (an administrator who enforces link passwords: the owner's app sets a
      # random one and publishes it with the drop): still a TrianguLair drop; the preflight allows
      # Authorization; the page's PUT with Basic <token>:<password> goes in; without it, refused.
      curl -fsS -u "$ADMIN:$PASS" -X MKCOL "$BASE/remote.php/dav/files/$ADMIN/$TLF/inbox/pwslot123456" >/dev/null || true
      DPW='Xy7-kq.P2m!Zr8tLw4@Hn9cV'
      pdrop=$(curl -fsS -u "$ADMIN:$PASS" -H 'OCS-APIRequest: true' -H 'Accept: application/json' -X POST \
        --data-urlencode "path=$TLP/inbox/pwslot123456" -d 'shareType=3&permissions=4' --data-urlencode "password=$DPW" "$BASE/ocs/v2.php/apps/files_sharing/api/v1/shares" | jq -r '.ocs.data.token // empty')
      if [ -n "$pdrop" ]; then
        P="$BASE/public.php/dav/files/$pdrop"
        cors OPTIONS "$P/lz0abi-AAAAAAAAAAAA.tls" -H 'Access-Control-Request-Method: PUT' -H 'Access-Control-Request-Headers: authorization, content-type, x-requested-with'
        if [ "${version:-0}" -ge 31 ]; then
          check "password drop: preflight answered with ACAO * (before authentication)" sh -c "grep -Eq '^HTTP/[0-9.]+ 20[04]' $TMP/c && grep -qi '^access-control-allow-origin: \\*' $TMP/c"
          check "password drop: preflight allows Authorization and X-Requested-With" sh -c "grep -i '^access-control-allow-headers:' $TMP/c | grep -qi 'X-Requested-With, Authorization'"
        else
          echo "  note password drop: Nextcloud $version answers the preflight after authentication ($(head -n1 "$TMP/c" | tr -d '\r')): same-origin pages and the phone apps only"
        fi
        cors PUT "$P/lz0abi-AAAAAAAAAAAA.tls" -H 'Content-Type: application/octet-stream' -H 'X-Requested-With: XMLHttpRequest' -u "$pdrop:$DPW" --data-binary "@$TMP/s.tls"
        check "password drop: PUT with Basic token:password 2xx, ACAO *" sh -c "grep -Eq '^HTTP/[0-9.]+ 20[1-4]' $TMP/c && grep -qi '^access-control-allow-origin: \\*' $TMP/c"
        check "password drop: the suggestion is in the owner's inbox" sh -c "curl -fsS -u '$ADMIN:$PASS' -o /dev/null '$BASE/remote.php/dav/files/$ADMIN/$TLF/inbox/pwslot123456/lz0abi-AAAAAAAAAAAA.tls'"
        code=$(curl -sS -o /dev/null -w '%{http_code}' -X PUT -H 'X-Requested-With: XMLHttpRequest' --data-binary "@$TMP/s.tls" "$P/lz0abj-AAAAAAAAAAAA.tls")
        [ "$code" = 401 ] && ok "password drop: without the password, refused (401)" || ko "password drop: without the password answered $code"
        code=$(curl -sS -o /dev/null -w '%{http_code}' -X PUT -H 'X-Requested-With: XMLHttpRequest' -H 'If-Match: "tlprobe-none"' -u "$pdrop:$DPW" --data-binary "@$TMP/s.tls" "$P/tlprobe-0123456789abcdef02.tls")
        [ "$code" = 412 ] && ok "password drop: the upload test with the password passes (412)" || ko "password drop: upload test answered $code"
        cors PUT "$P/evil.php" -H 'X-Requested-With: XMLHttpRequest' -u "$pdrop:$DPW" --data-binary "@$TMP/s.tls"
        check "password drop: another file name is refused (403), password or not" sh -c "grep -Eq '^HTTP/[0-9.]+ 403' $TMP/c"
      else
        ko "password drop: could not be made"
      fi
      cors PUT "$D/lz0abd-AAAAAAAAAAAA.tls" -H 'Content-Type: application/octet-stream' --data-binary "@$TMP/big.tls"
      check "drop: a PUT over the size cap is refused (413)" sh -c "grep -Eq '^HTTP/[0-9.]+ 413' $TMP/c"
      cors PUT "$D/evil.php" -H 'Content-Type: application/octet-stream' --data-binary "@$TMP/s.tls"
      check "drop: a PUT of another file name is refused (403)" sh -c "grep -Eq '^HTTP/[0-9.]+ 403' $TMP/c"
      cors GET "$D/lz0abc-AAAAAAAAAAAA.tls"
      check "drop: a GET gets no CORS header" no_cors
    else
      ko "drop: could not be made"
    fi
    # Friend requests and one-scan device pairing reuse the same drops: the inbox of an invitation
    # or a transfer slot is named by its 22-character id, and a sealed answer (up to 8192 bytes)
    # goes in from any origin; a GET of it from that origin gets nothing.
    inv_id="AbCdEfGhIjKlMnOpQrStUv"
    curl -fsS -u "$ADMIN:$PASS" -X MKCOL "$BASE/remote.php/dav/files/$ADMIN/$TLF/inbox/$inv_id" >/dev/null || true
    idrop=$(ocs_share "$TLP/inbox/$inv_id" 4)
    if [ -n "$idrop" ]; then
      I="$BASE/public.php/dav/files/$idrop"
      head -c 8192 /dev/urandom > "$TMP/answer.tls"
      head -c 8193 /dev/urandom > "$TMP/answer-big.tls"
      cors OPTIONS "$I/m4x9kq2a-BBBBBBBBBBBB.tls" -H 'Access-Control-Request-Method: PUT' -H 'Access-Control-Request-Headers: content-type'
      check "invite drop: preflight of a PUT answered (2xx)" grep -Eq '^HTTP/[0-9.]+ 20[04]' "$TMP/c"
      check "invite drop: preflight has ACAO * once, no credentials" acao_is_star
      cors PUT "$I/m4x9kq2a-BBBBBBBBBBBB.tls" -H 'Content-Type: application/octet-stream' --data-binary "@$TMP/answer.tls"
      check "invite drop: PUT of an answer at the size cap 2xx" grep -Eq '^HTTP/[0-9.]+ 20[1-4]' "$TMP/c"
      check "invite drop: the answer is in the owner's inbox" sh -c "curl -fsS -u '$ADMIN:$PASS' -o /dev/null '$BASE/remote.php/dav/files/$ADMIN/$TLF/inbox/$inv_id/m4x9kq2a-BBBBBBBBBBBB.tls'"
      cors PUT "$I/m4x9kq2b-BBBBBBBBBBBB.tls" -H 'Content-Type: application/octet-stream' --data-binary "@$TMP/answer-big.tls"
      check "invite drop: one byte over the cap is refused (413)" sh -c "grep -Eq '^HTTP/[0-9.]+ 413' $TMP/c"
      cors PUT "$I/invites.bin" -H 'Content-Type: application/octet-stream' --data-binary "@$TMP/s.tls"
      check "invite drop: another file name is refused (403)" sh -c "grep -Eq '^HTTP/[0-9.]+ 403' $TMP/c"
      cors GET "$I/m4x9kq2a-BBBBBBBBBBBB.tls"
      check "invite drop: a GET gets no CORS header" no_cors
    else
      ko "invite drop: could not be made"
    fi
    # Not a TrianguLair drop: an upload-only link of another folder, an upload-only link of the
    # TrianguLair folder itself, and the read link: PUT gets no CORS header.
    curl -fsS -u "$ADMIN:$PASS" -X MKCOL "$BASE/remote.php/dav/files/$ADMIN/Drop" >/dev/null || true
    for tok in "$(ocs_share /Drop 4)" "$(ocs_share /TrianguLair 4)"; do
      if [ -n "$tok" ]; then
        cors OPTIONS "$BASE/public.php/dav/files/$tok/lz0abc-AAAAAAAAAAAA.tls" -H 'Access-Control-Request-Method: PUT'
        check "other upload link: preflight of a PUT gets no CORS header" no_cors
        cors PUT "$BASE/public.php/dav/files/$tok/lz0abc-AAAAAAAAAAAA.tls" --data-binary "@$TMP/s.tls"
        check "other upload link: PUT gets no CORS header" no_cors
      else
        ko "other upload link: could not be made"
      fi
    done
    cors OPTIONS "${read_url}lz0abc-AAAAAAAAAAAA.tls" -H 'Access-Control-Request-Method: PUT'
    check "read link: preflight of a suggestion PUT gets no CORS header" no_cors
    cors PUT "${read_url}lz0abc-AAAAAAAAAAAA.tls" --data-binary "@$TMP/s.tls"
    check "read link: PUT of a suggestion gets no CORS header" no_cors
  else
    ko "share: no read address"
  fi
else
  check "share: Nextcloud $version has no public WebDAV, reported" jq -e '.share.problem == "publicDavMissing"' "$TMP/share.json"
fi

# The personal setting: another folder.
curl -sS -u "$ADMIN:$PASS" -b "$TMP/jar2" -c "$TMP/jar2" -H "requesttoken: $token" -H 'X-Requested-With: XMLHttpRequest' -H 'Content-Type: application/json' \
  -X PUT -d '{"folder":"Apps/Places"}' "$BASE/index.php/apps/triangulair/api/v1/settings" -o "$TMP/settings.json" || true
check "settings: folder saved" jq -e '.user.folder == "Apps/Places" and (.user.davUrl | endswith("/Apps/Places/"))' "$TMP/settings.json"
code=$(curl -sS -o /dev/null -w '%{http_code}' -u "$ADMIN:$PASS" -b "$TMP/jar2" -c "$TMP/jar2" -H "requesttoken: $token" -H 'Content-Type: application/json' -X PUT -d '{"folder":"../x"}' "$BASE/index.php/apps/triangulair/api/v1/settings")
[ "$code" = 400 ] && ok "settings: \"../x\" refused" || ko "settings: \"../x\" answered $code"
if [ "${version:-0}" -ge 29 ] && [ -n "${read_url:-}" ]; then
  # Friends keep the old read address until the owner's app publishes the new one.
  cors GET "${read_url}probe.json"
  check "CORS: the previous folder's link keeps ACAO * after a folder change" acao_is_star
fi
check "settings page renders" sh -c "curl -fsS -u '$ADMIN:$PASS' '$BASE/index.php/settings/user/triangulair' | grep -q 'triangulair-settings'"
curl -fsS -u "$ADMIN:$PASS" "$BASE/index.php/settings/user/triangulair" -o "$TMP/personal.html" || true
check "settings page: one Translations section, the Ollama server field (no Nextcloud translation), no browser/CSP field, no friends' switch (chosen in the app)" sh -c "grep -q 'id=\"triangulair-tshare-url\"' $TMP/personal.html && ! grep -q 'triangulair-tshare-enabled' $TMP/personal.html && grep -q 'is chosen in TrianguLair' $TMP/personal.html && ! grep -q 'triangulair-ollama-form' $TMP/personal.html"
# Translations (l10n/fr.json): the same page in French.
occ user:setting "$ADMIN" core lang fr >/dev/null
check "settings page in French" sh -c "curl -fsS -u '$ADMIN:$PASS' '$BASE/index.php/settings/user/triangulair' | grep -q 'Partage avec vos amis'"
occ user:setting "$ADMIN" core lang en >/dev/null

# Login Flow v2 on the same server (what a phone starts).
check "Login Flow v2 answers" sh -c "curl -fsS -X POST -H 'Accept: application/json' '$BASE/index.php/login/v2' | grep -q '\"poll\"'"

# The installable app on a computer ("Open full screen on this computer"): the manifest's start
# address and scope stay under the web app's route, standalone, with icons, as the service worker.
curl -fsS "$W/manifest.webmanifest" -o "$TMP/manifest.json"
check "manifest: start_url and scope under the app's route" jq -e '.start_url == "/index.php/apps/triangulair/web/" and .scope == "/index.php/apps/triangulair/web/"' "$TMP/manifest.json"
check "manifest: standalone, 192 and 512 px icons" jq -e '.display == "standalone" and ([.icons[].sizes] | index("192x192") != null and index("512x512") != null)' "$TMP/manifest.json"
check "route /computer: the app" sh -c "curl -fsS '$W/computer' | grep -q 'entry-'"
check "route /join: the app" sh -c "curl -fsS '$W/join' | grep -q 'entry-'"

# Hosted guests (lib/Controller/HostingController.php, HostedController.php).
API="$BASE/index.php/apps/triangulair/api/v1"
owner() { curl -sS -u "$ADMIN:$PASS" -b "$TMP/jar2" -c "$TMP/jar2" -H "requesttoken: $token" -H 'X-Requested-With: XMLHttpRequest' -H 'Content-Type: application/json' "$@"; }
anon() { curl -sS -H 'Content-Type: application/json' "$@"; }
code=$(owner -o /dev/null -w '%{http_code}' -X POST -d '{"label":"Sam"}' "$API/hosting/invites")
[ "$code" = 403 ] && ok "hosting: off by default (403)" || ko "hosting: off by default answered $code"
# Through the administrator's setting (the web server's app config cache sees it at once; occ may not).
owner -X PUT -d '{"enabled":true,"defaultQuotaMb":100}' "$API/hosting/admin" -o "$TMP/adm.json"
check "admin: hosting allowed" jq -e '.settings.enabled == true and .settings.defaultQuota == 104857600' "$TMP/adm.json"
owner -X POST -d '{"label":"Sam","days":7}' "$API/hosting/invites" -o "$TMP/inv.json"
invite_url=$(jq -r '.invite.url // empty' "$TMP/inv.json")
itok="${invite_url#*#}"
case "$invite_url" in
  *"/index.php/apps/triangulair/web/join#"*) ok "invite: link to the web app's join page, token in the fragment" ;;
  *) ko "invite: $(cat "$TMP/inv.json")" ;;
esac
sql() { docker exec -u www-data "$NAME" php -r '$d = new PDO("sqlite:/var/www/html/data/nextcloud.db"); foreach ($d->query($argv[1])->fetchAll(PDO::FETCH_COLUMN) as $v) echo $v, "\n";' "$1"; }
stored=$(sql "select token_hash from oc_triangulair_invites" 2>/dev/null)
[ -n "$stored" ] && echo "$stored" | grep -qx "$(printf %s "$itok" | sha256sum | cut -d' ' -f1)" && ! echo "$stored" | grep -q "$itok" && ok "invite: only the token's SHA-256 is stored" || ko "invite: stored token hash ($stored)"
anon -X POST -d "{\"token\":\"$itok\"}" "$API/join/info" -o "$TMP/info.json"
check "join: the invitation names who invites" jq -e --arg u "$ADMIN" '.invite.owner == $u' "$TMP/info.json"
anon -X POST -d "{\"token\":\"$itok\"}" "$API/join/accept" -o "$TMP/guest.json" -w '%{http_code}\n' > "$TMP/accept.code"
check "join: accepted (201)" grep -q 201 "$TMP/accept.code"
gid=$(jq -r '.guest.guestId // empty' "$TMP/guest.json")
gtok=$(jq -r '.guest.token // empty' "$TMP/guest.json")
code=$(anon -o /dev/null -w '%{http_code}' -X POST -d "{\"token\":\"$itok\"}" "$API/join/accept")
[ "$code" = 404 ] && ok "join: single use (second accept 404)" || ko "join: second accept answered $code"
# Pre-accepted links: a used invitation says so (« Ce lien a déjà été utilisé »), not « invalid ».
code=$(anon -o "$TMP/r" -w '%{http_code}' -X POST -d "{\"token\":\"$itok\"}" "$API/join/info")
[ "$code" = 404 ] && jq -e '.error == "usedInvite"' "$TMP/r" >/dev/null && ok "join: a used invitation says it was used (info: 404 usedInvite)" || ko "join: info of a used invitation answered $code $(cat "$TMP/r")"
code=$(anon -o "$TMP/r" -w '%{http_code}' -X POST -d "{\"token\":\"$itok\"}" "$API/join/accept")
[ "$code" = 404 ] && jq -e '.error == "usedInvite"' "$TMP/r" >/dev/null && ok "join: accepting a used invitation again: 404 usedInvite" || ko "join: second accept said $(cat "$TMP/r")"
code=$(anon -o "$TMP/r" -w '%{http_code}' -X POST -d '{"token":"Nope0123456789Nope0123456789Nope0"}' "$API/join/info")
[ "$code" = 404 ] && jq -e '.error == "invalidInvite"' "$TMP/r" >/dev/null && ok "join: an unknown token stays invalidInvite (not used)" || ko "join: unknown token info answered $code $(cat "$TMP/r")"
H="$BASE/index.php/apps/triangulair/hosted/$gid"
T="X-TrianguLair-Token: $gtok"
gstored=$(sql "select token_hash from oc_triangulair_guests" 2>/dev/null)
[ -n "$gstored" ] && ! echo "$gstored" | grep -q "$gtok" && ok "guest: token stored hashed only" || ko "guest: stored token ($gstored)"
printf '{"v":1}' > "$TMP/i1"; printf '{"v":2}' > "$TMP/i2"
curl -sS -D "$TMP/h" -o /dev/null -H "$T" -H 'Content-Type: application/octet-stream' -H 'If-None-Match: *' -T "$TMP/i1" "$H/files/index.json"
check "guest: PUT 201 with an ETag" sh -c "grep -Eq '^HTTP/[0-9.]+ 201' $TMP/h && grep -qi '^etag:' $TMP/h"
e1=$(header "$TMP/h" etag)
check "guest: GET returns the file" sh -c "curl -fsS -H '$T' '$H/files/index.json' | grep -q '\"v\":1'"
code=$(curl -sS -o /dev/null -w '%{http_code}' -H "$T" -H 'If-None-Match: *' -T "$TMP/i2" "$H/files/index.json")
[ "$code" = 412 ] && ok "guest: If-None-Match * on an existing file: 412" || ko "guest: If-None-Match answered $code"
code=$(curl -sS -o /dev/null -w '%{http_code}' -H "$T" -H 'If-Match: "nope"' -T "$TMP/i2" "$H/files/index.json")
[ "$code" = 412 ] && ok "guest: wrong If-Match: 412" || ko "guest: wrong If-Match answered $code"
code=$(curl -sS -o /dev/null -w '%{http_code}' -H "$T" -H "If-Match: $e1" -T "$TMP/i2" "$H/files/index.json")
[ "$code" = 201 ] && ok "guest: right If-Match: 201" || ko "guest: right If-Match answered $code"
curl -fsS -H "$T" -T "$TMP/i1" "$H/files/packs/a1.bin" >/dev/null
check "guest: list under a prefix" sh -c "curl -fsS -H '$T' '$H/list?prefix=packs/' | jq -e '.files | length == 1 and .[0].path == \"packs/a1.bin\"'"
check "guest: HEAD gives the size" sh -c "curl -sS -I -H '$T' '$H/files/index.json' | grep -qi '^x-triangulair-size: 7'"
code=$(curl -sS -o /dev/null -w '%{http_code}' -H "X-TrianguLair-Token: ${gtok}x" "$H/files/index.json")
[ "$code" = 401 ] && ok "guest: wrong token 401" || ko "guest: wrong token answered $code"
code=$(curl -sS -o /dev/null -w '%{http_code}' -u "$ADMIN:$PASS" "$H/files/index.json")
[ "$code" = 401 ] && ok "guest: a Nextcloud login is not a guest token (401)" || ko "guest: Nextcloud login answered $code"
code=$(curl -sS --path-as-is -o /dev/null -w '%{http_code}' -H "$T" -T "$TMP/i1" "$H/files/a/%2e%2e/%2e%2e/x.bin")
case "$code" in 400|404|405) ok "guest: no path traversal ($code)" ;; *) ko "guest: traversal answered $code" ;; esac
printf '\xff\xd8\xff\xe0JFIF' > "$TMP/photo"
code=$(curl -sS -o "$TMP/r" -w '%{http_code}' -H "$T" -T "$TMP/photo" "$H/files/packs/p.bin")
[ "$code" = 415 ] && ok "guest: a JPEG refused (415, $(jq -r .error "$TMP/r"))" || ko "guest: JPEG answered $code"
code=$(curl -sS -o /dev/null -w '%{http_code}' -H "$T" -T "$TMP/i1" "$H/files/media/x.webp")
[ "$code" = 415 ] && ok "guest: a media file name refused (415)" || ko "guest: media name answered $code"
code=$(curl -sS -o /dev/null -w '%{http_code}' -H "$T" -H 'Content-Type: image/png' -T "$TMP/i1" "$H/files/media/y.bin")
[ "$code" = 415 ] && ok "guest: an image content type refused (415)" || ko "guest: image type answered $code"
owner -X PUT -d '{"quota":1}' "$API/hosting/guests/$gid" -o "$TMP/q.json"
check "owner: quota set (at least 1 MB)" jq -e '.quota == 1048576' "$TMP/q.json"
head -c 1200000 /dev/urandom > "$TMP/big"
code=$(curl -sS -o /dev/null -w '%{http_code}' -H "$T" -T "$TMP/big" "$H/files/packs/big.bin")
[ "$code" = 507 ] && ok "guest: quota exceeded (507)" || ko "guest: quota answered $code"
cors GET "$H/pub/index.json"
check "friend: public read 200 with ACAO *, no credentials" sh -c "grep -Eq '^HTTP/[0-9.]+ 200' $TMP/c && [ \"\$(grep -ci '^access-control-allow-origin: \\*' $TMP/c)\" = 1 ] && ! grep -qi '^access-control-allow-credentials:' $TMP/c"
check "friend: served as an attachment, nosniff" sh -c "grep -qi '^content-disposition: attachment' $TMP/c && grep -qi '^x-content-type-options: nosniff' $TMP/c"
check "friend: the file's content" sh -c "curl -fsS '$H/pub/index.json' | grep -q '\"v\":2'"
cors OPTIONS "$H/pub/index.json" -H 'Access-Control-Request-Method: GET'
check "friend: preflight allows reads only" sh -c "grep -i '^access-control-allow-methods:' $TMP/c | grep -q 'GET' && ! grep -i '^access-control-allow-methods:' $TMP/c | grep -Eq 'PUT|DELETE'"
# Safari sends `Cache-Control` and `Pragma` with a `cache: 'no-store'` request: a preflighted read
# from another origin (the guest's new device, a friend) must allow them.
cors OPTIONS "$H/pub/index.json" -H 'Access-Control-Request-Method: GET' -H 'Access-Control-Request-Headers: cache-control, pragma'
check "friend: preflight allows Cache-Control and Pragma (Safari's no-store reads)" sh -c "grep -i '^access-control-allow-headers:' $TMP/c | grep -qi 'cache-control' && grep -i '^access-control-allow-headers:' $TMP/c | grep -qi 'pragma'"
cors OPTIONS "$H/files/index.json" -H 'Access-Control-Request-Method: GET' -H 'Access-Control-Request-Headers: x-triangulair-token, cache-control, pragma'
check "guest: preflight allows Cache-Control and Pragma with the token" sh -c "grep -i '^access-control-allow-headers:' $TMP/c | grep -qi 'cache-control' && grep -i '^access-control-allow-headers:' $TMP/c | grep -qi 'pragma'"
cors OPTIONS "$H/files/index.json" -H 'Access-Control-Request-Method: PUT' -H 'Access-Control-Request-Headers: x-triangulair-token, if-match'
check "guest: preflight allows the token header and writes" sh -c "grep -i '^access-control-allow-headers:' $TMP/c | grep -qi 'X-TrianguLair-Token' && grep -i '^access-control-allow-methods:' $TMP/c | grep -q PUT"
code=$(curl -sS -o /dev/null -w '%{http_code}' -X PUT --data-binary x "$H/pub/x.bin")
case "$code" in 2*) ko "friend: a write to the public address answered $code" ;; *) ok "friend: no write to the public address ($code)" ;; esac
owner "$API/hosting" -o "$TMP/ov.json"
check "owner: the guest listed with label and space used" jq -e --arg g "$gid" '.guests | map(select(.id == $g)) | .[0] | .label == "Sam" and .used > 0' "$TMP/ov.json"
check "owner: their files are in TrianguLair › Guests › <pseudo> (<short id>) (sizes only, encrypted by the app)" sh -c "curl -fsS -u '$ADMIN:$PASS' -X PROPFIND -H 'Depth: 1' '$BASE/remote.php/dav/files/$ADMIN/TrianguLair/Guests/Sam%20(${gid:0:6})/' | grep -q 'index.json'"
curl -fsS -H "$T" -X DELETE "$H/files/packs/a1.bin" >/dev/null
check "guest: DELETE removes the file" sh -c "[ \"\$(curl -sS -o /dev/null -w '%{http_code}' -H '$T' '$H/files/packs/a1.bin')\" = 404 ]"
owner -X DELETE "$API/hosting/guests/$gid" -o /dev/null
code=$(curl -sS -o /dev/null -w '%{http_code}' -H "$T" "$H/files/index.json")
[ "$code" = 401 ] && ok "revoked: the token is refused (401)" || ko "revoked: token answered $code"
code=$(curl -sS -o /dev/null -w '%{http_code}' "$H/pub/index.json")
[ "$code" = 404 ] && ok "revoked: nothing public left (404)" || ko "revoked: public read answered $code"

# Hosted friend invitations (HostingService: credits, tree, suspension): a friend invitation made by
# the owner's app carries a space here; a hosted guest's own friend invitations carry one only
# within their credits, consumed atomically when redeemed; at 0 the redemption is refused.
owner -X PUT -d '{"defaultCredits":3}' "$API/hosting/admin" -o "$TMP/adm.json"
check "admin: default credits per guest (3)" jq -e '.settings.defaultCredits == 3' "$TMP/adm.json"
appf() { curl -sS -u "$ADMIN:$apppw" -H 'X-Requested-With: XMLHttpRequest' -H 'Content-Type: application/json' "$@"; }
appf "$API/hosting/friend" -o "$TMP/fs.json"
check "friend invite: the owner's app (app password, no cookie) may host, no credit limit" jq -e '.canHost == true and .credits == null' "$TMP/fs.json"
code=$(curl -sS -o /dev/null -w '%{http_code}' -b "$TMP/sess" -H 'X-Requested-With: XMLHttpRequest' -X POST "$API/hosting/friend")
[ "$code" = 412 ] && ok "friend invite: the browser's session without its CSRF token refused (412)" || ko "friend invite: session without token answered $code"
appf -X POST -d "{}" "$API/hosting/friend" -o "$TMP/fi.json"
ftok=$(jq -r '.invite.token // empty' "$TMP/fi.json")
[ ${#ftok} -ge 32 ] && ok "friend invite: a single-use token for the owner's friend" || ko "friend invite: $(cat "$TMP/fi.json")"
appf -X POST -d "{\"token\":\"$ftok\"}" "$API/hosting/friend/status" -o "$TMP/fst.json"
check "friend invite status: open until redeemed (app password)" jq -e '.state == "open" and (has("readUrl") | not)' "$TMP/fst.json"
cors OPTIONS "$API/hosting/friend/status" -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: authorization, content-type'
check "friend invite status: CORS preflight from the owner's app (any origin)" sh -c "grep -Eq '^HTTP/[0-9.]+ 204' $TMP/c && grep -i '^access-control-allow-methods:' $TMP/c | grep -q POST"
code=$(curl -sS -o /dev/null -w '%{http_code}' -b "$TMP/sess" -H 'X-Requested-With: XMLHttpRequest' -H 'Content-Type: application/json' -X POST -d "{\"token\":\"$ftok\"}" "$API/hosting/friend/status")
[ "$code" = 412 ] && ok "friend invite status: the browser's session without its CSRF token refused (412)" || ko "friend invite status: session without token answered $code"
code=$(anon -o /dev/null -w '%{http_code}' -H 'X-Requested-With: XMLHttpRequest' -X POST -d "{\"token\":\"$ftok\"}" "$API/hosting/friend/status")
[ "$code" = 401 ] && ok "friend invite status: not without an account (401)" || ko "friend invite status: anonymous answered $code"
cors OPTIONS "$API/join/accept" -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: content-type, x-requested-with'
check "join: CORS preflight from the invitee's app (any origin)" sh -c "grep -Eq '^HTTP/[0-9.]+ 204' $TMP/c && grep -i '^access-control-allow-methods:' $TMP/c | grep -q POST"
curl -sS -D "$TMP/c" -o "$TMP/ga.json" -H "Origin: $FRIEND" -H 'Content-Type: application/json' -X POST -d "{\"token\":\"$ftok\",\"name\":\"Alex\"}" "$API/join/accept"
check "join: accepted from another origin, ACAO *, no credentials" acao_is_star
gA=$(jq -r '.guest.guestId // empty' "$TMP/ga.json"); tA=$(jq -r '.guest.token // empty' "$TMP/ga.json")
HA="$BASE/index.php/apps/triangulair/hosted/$gA"
appf -X POST -d "{\"token\":\"$ftok\"}" "$API/hosting/friend/status" -o "$TMP/fst.json"
check "friend invite status: redeemed, with the guest's read address" jq -e --arg u "$HA/pub/" '.state == "redeemed" and .readUrl == $u' "$TMP/fst.json"
appf -X POST -d '{"token":"Nope0123456789Nope0123456789Nope0"}' "$API/hosting/friend/status" -o "$TMP/fst.json"
check "friend invite status: an unknown token is unknown" jq -e '.state == "unknown"' "$TMP/fst.json"
ga() { curl -sS -H "X-TrianguLair-Token: $tA" -H 'Content-Type: application/json' "$@"; }
ga "$HA/invite" -o "$TMP/as.json"
check "guest A: may host, 3 credits" jq -e '.canHost == true and .credits == 3' "$TMP/as.json"
t1=$(ga -X POST -d "{}" "$HA/invite" | jq -r '.invite.token // empty')
t2=$(ga -X POST -d "{}" "$HA/invite" | jq -r '.invite.token // empty')
t3=$(ga -X POST -d "{}" "$HA/invite" | jq -r '.invite.token // empty')
[ -n "$t1" ] && [ -n "$t2" ] && [ -n "$t3" ] && ok "guest A: three invitations with storage" || ko "guest A: minting failed"
# Pre-accepted links made by a guest: their app asks who took the space (hosted/<id>/invite/status).
ga -X POST -d "{\"token\":\"$t1\"}" "$HA/invite/status" -o "$TMP/gst.json"
check "guest invite status: open until redeemed (the guest's token)" jq -e '.state == "open" and (has("readUrl") | not)' "$TMP/gst.json"
code=$(curl -sS -o /dev/null -w '%{http_code}' -H 'X-TrianguLair-Token: Nope0123456789Nope0123456789Nope0' -H 'Content-Type: application/json' -X POST -d "{\"token\":\"$t1\"}" "$HA/invite/status")
[ "$code" = 401 ] && ok "guest invite status: a wrong guest token is refused (401)" || ko "guest invite status: wrong token answered $code"
cors OPTIONS "$HA/invite/status" -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: x-triangulair-token, content-type'
check "guest invite status: CORS preflight (the guest's app on any origin)" sh -c "grep -Eq '^HTTP/[0-9.]+ 204' $TMP/c && grep -i '^access-control-allow-methods:' $TMP/c | grep -q POST && grep -i '^access-control-allow-headers:' $TMP/c | grep -qi 'x-triangulair-token'"
ga "$HA/invite" -o "$TMP/as.json"
check "guest A: open invitations count, none left" jq -e '.canHost == false and .credits == 0' "$TMP/as.json"
code=$(ga -o "$TMP/r" -w '%{http_code}' -X POST "$HA/invite")
[ "$code" = 403 ] && jq -e '.error == "noCredits"' "$TMP/r" >/dev/null && ok "guest A: no invitation beyond the credits (403 noCredits)" || ko "guest A: fourth mint answered $code"
code=$(anon -o /dev/null -w '%{http_code}' -X POST -d "{\"token\":\"$t3\"}" "$API/join/release")
[ "$code" = 200 ] && ok "join: an unused invitation given back (the invitee has a storage)" || ko "join: release answered $code"
ga "$HA/invite" -o "$TMP/as.json"
check "guest A: the released invitation no longer counts" jq -e '.canHost == true and .credits == 1' "$TMP/as.json"
code=$(anon -o /dev/null -w '%{http_code}' -X POST -d "{\"token\":\"$t3\"}" "$API/join/accept")
[ "$code" = 404 ] && ok "join: a released invitation cannot be redeemed (404)" || ko "join: released redeem answered $code"
anon -X POST -d "{\"token\":\"$t1\",\"name\":\"Bea\"}" "$API/join/accept" -o "$TMP/gb.json"
gB=$(jq -r '.guest.guestId // empty' "$TMP/gb.json"); tB=$(jq -r '.guest.token // empty' "$TMP/gb.json")
[ -n "$gB" ] && [ "$(sql "select credits from oc_triangulair_guests where guest_id = '$gA'")" = 2 ] && ok "chain: A's guest B redeemed, one credit consumed (2 left)" || ko "chain: B ($(cat "$TMP/gb.json"))"
anon -X POST -d "{\"token\":\"$t2\",\"name\":\"Cy\"}" "$API/join/accept" -o "$TMP/gc.json"
gC=$(jq -r '.guest.guestId // empty' "$TMP/gc.json")
[ -n "$gC" ] && [ "$(sql "select credits from oc_triangulair_guests where guest_id = '$gA'")" = 1 ] && ok "chain: A's guest C redeemed (1 left)" || ko "chain: C ($(cat "$TMP/gc.json"))"
HB="$BASE/index.php/apps/triangulair/hosted/$gB"
curl -sS -H "X-TrianguLair-Token: $tB" "$HB/invite" -o "$TMP/bs.json"
ga -X POST -d "{\"token\":\"$t1\"}" "$HA/invite/status" -D "$TMP/c" -o "$TMP/gst.json"
check "guest invite status: redeemed, with the new guest's read address" jq -e --arg u "$HB/pub/" '.state == "redeemed" and .readUrl == $u' "$TMP/gst.json"
check "guest invite status: ACAO *, no credentials" acao_is_star
curl -sS -H "X-TrianguLair-Token: $tB" -H 'Content-Type: application/json' -X POST -d "{\"token\":\"$t1\"}" "$HB/invite/status" -o "$TMP/gst.json"
check "guest invite status: another guest's invitation is unknown to me" jq -e '.state == "unknown"' "$TMP/gst.json"
# The redeemer's pre-accepted answer in its own space, read at its public address (answers/<id>.bin).
printf 'sealed-answer' > "$TMP/pa"
code=$(curl -sS -o /dev/null -w '%{http_code}' -H "X-TrianguLair-Token: $tB" -H 'Content-Type: application/octet-stream' -T "$TMP/pa" "$HB/files/answers/AbCdEfGh12345678ABCDEF.bin")
[ "$code" = 201 ] && curl -fsS "$HB/pub/answers/AbCdEfGh12345678ABCDEF.bin" | grep -q sealed-answer && ok "pre-accepted answer: written in the redeemer's space, read at its public address" || ko "pre-accepted answer: PUT answered $code"
check "chain: B gets the default credits (3) for their own friends" jq -e '.canHost == true and .credits == 3' "$TMP/bs.json"
ga -X POST -d '{"days":30}' "$HA/invite" -o "$TMP/m30.json"
check "guest A: a space offered to a friend they have lasts 30 days" jq -e '.invite.expiresAt > (now + 29 * 86400)' "$TMP/m30.json"
t30=$(jq -r '.invite.token // empty' "$TMP/m30.json")
anon -o /dev/null -X POST -d "{\"token\":\"$t30\"}" "$API/join/release"
t4=$(ga -X POST -d "{}" "$HA/invite" | jq -r '.invite.token // empty')
owner -X PUT -d '{"credits":0}' "$API/hosting/guests/$gA" -o "$TMP/uc.json"
check "owner: A's credits set to 0" jq -e '.credits == 0' "$TMP/uc.json"
code=$(anon -o "$TMP/r" -w '%{http_code}' -X POST -d "{\"token\":\"$t4\"}" "$API/join/accept")
[ "$code" = 403 ] && jq -e '.error == "noCredits"' "$TMP/r" >/dev/null && ok "chain: at 0 credits the redemption is refused (403 noCredits)" || ko "chain: redeem at 0 answered $code"
owner "$API/hosting" -o "$TMP/ov.json"
check "owner: the tree (B and C invited by A), labels from the invitees, A at 0" jq -e --arg a "$gA" --arg b "$gB" --arg c "$gC" '(.guests | map({(.id): .}) | add) as $g | $g[$b].parent == $a and $g[$c].parent == $a and $g[$a].parent == null and $g[$a].credits == 0 and $g[$a].label == "Alex" and $g[$b].label == "Bea"' "$TMP/ov.json"
check "owner: quota applied to a guest's guest (the default space)" jq -e --arg b "$gB" '.guests | map(select(.id == $b)) | .[0].quota == 104857600' "$TMP/ov.json"
owner -X PUT -d '{"quota":1}' "$API/hosting/guests/$gB" -o /dev/null
code=$(curl -sS -o /dev/null -w '%{http_code}' -H "X-TrianguLair-Token: $tB" -T "$TMP/big" "$HB/files/packs/big.bin")
[ "$code" = 507 ] && ok "chain: B's quota enforced (507)" || ko "chain: B's quota answered $code"
owner -X PUT -d '{"credits":-1}' "$API/hosting/guests/$gA" -o /dev/null
ga "$HA/invite" -o "$TMP/as.json"
check "owner: A without limit" jq -e '.canHost == true and .credits == null' "$TMP/as.json"
t5=$(ga -X POST -d "{}" "$HA/invite" | jq -r '.invite.token // empty')
code=$(anon -o /dev/null -w '%{http_code}' -X POST -d "{\"token\":\"$t5\"}" "$API/join/accept")
[ "$code" = 201 ] && [ "$(sql "select credits from oc_triangulair_guests where guest_id = '$gA'")" = -1 ] && ok "chain: unlimited credits stay unlimited" || ko "chain: unlimited redeem answered $code"
owner -X PUT -d '{"suspended":true}' "$API/hosting/guests/$gB" -o "$TMP/us.json"
check "owner: B suspended" jq -e '.suspended == true' "$TMP/us.json"
code=$(curl -sS -o /dev/null -w '%{http_code}' -H "X-TrianguLair-Token: $tB" "$HB/list")
[ "$code" = 403 ] && ok "suspended: the token is refused (403)" || ko "suspended: token answered $code"
code=$(curl -sS -o /dev/null -w '%{http_code}' -H "X-TrianguLair-Token: $tB" -X POST "$HB/invite")
[ "$code" = 403 ] && ok "suspended: no invitation with storage (403)" || ko "suspended: mint answered $code"
code=$(curl -sS -o /dev/null -w '%{http_code}' "$HB/pub/index.json")
[ "$code" = 403 ] && ok "suspended: the read address too (403)" || ko "suspended: public read answered $code"
owner -X PUT -d '{"suspended":false}' "$API/hosting/guests/$gB" -o /dev/null
code=$(curl -sS -o /dev/null -w '%{http_code}' -H "X-TrianguLair-Token: $tB" "$HB/list")
[ "$code" = 200 ] && ok "suspension lifted: the token works again" || ko "unsuspended: token answered $code"
t6=$(ga -X POST -d "{}" "$HA/invite" | jq -r '.invite.token // empty')
owner -X DELETE "$API/hosting/guests/$gA" -o /dev/null
code=$(anon -o /dev/null -w '%{http_code}' -X POST -d "{\"token\":\"$t6\"}" "$API/join/info")
[ "$code" = 404 ] && ok "deleted guest: their open invitations with storage go too" || ko "deleted guest: invitation answered $code"
owner "$API/hosting" -o "$TMP/ov.json"
check "deleted guest: the people they invited keep their spaces" jq -e --arg b "$gB" '.guests | map(.id) | index($b) != null' "$TMP/ov.json"

# The folder layout (lib/Service/LayoutService.php): a user of the former layout (data folder
# `TrianguLair` with its public link and a drop, two hosted guests in `.triangulair-guests/<id>/`),
# migrated on their first request: TrianguLair › My places and TrianguLair › Guests › <pseudo> (<id>),
# moved (file ids kept), the link, the drop and the guests' tokens still work; a second run moves nothing.
LU=legacyuser; LP='Legacy-Smoke-Pass-2026'
docker exec -u www-data -e OC_PASS="$LP" "$NAME" php occ user:add --password-from-env "$LU" >/dev/null 2>&1
LD="$BASE/remote.php/dav/files/$LU"
lu() { curl -sS -u "$LU:$LP" "$@"; }
printf '{"legacy":1}' > "$TMP/l.json"
lu -o /dev/null -X MKCOL "$LD/TrianguLair"; lu -o /dev/null -T "$TMP/l.json" "$LD/TrianguLair/index.json"
lu -o /dev/null -X MKCOL "$LD/TrianguLair/inbox"; lu -o /dev/null -X MKCOL "$LD/TrianguLair/inbox/legacyslot12"
lshare() { lu -H 'OCS-APIRequest: true' -H 'Accept: application/json' -X POST --data-urlencode "path=$1" -d "shareType=3&permissions=$2" "$BASE/ocs/v2.php/apps/files_sharing/api/v1/shares" | jq -r '.ocs.data.token // empty'; }
ltok=$(lshare /TrianguLair 1)
ldrop=$(lshare /TrianguLair/inbox/legacyslot12 4)
lu -o /dev/null -X MKCOL "$LD/.triangulair-guests"
now=$(date +%s)
for n in 1 2; do
  lg=$(printf 'legacyguest%09d' "$n"); lt=$(printf 'LegacyGuestToken%027d' "$n")
  lu -o /dev/null -X MKCOL "$LD/.triangulair-guests/$lg"; lu -o /dev/null -T "$TMP/l.json" "$LD/.triangulair-guests/$lg/index.json"
  sql "insert into oc_triangulair_guests (guest_id, owner_uid, token_hash, label, quota, created_at, last_active, credits, suspended, space_deleted) values ('$lg', '$LU', '$(printf %s "$lt" | sha256sum | cut -d' ' -f1)', 'Old $n', 104857600, $now, $now, 3, 0, 0)" >/dev/null 2>&1
done
lg1=legacyguest000000001; lt1=LegacyGuestToken000000000000000000000000001
[ -n "$ltok" ] && [ -n "$ldrop" ] && [ "$(sql "select count(*) from oc_triangulair_guests where owner_uid = '$LU'")" = 2 ] && ok "layout: a user of the former layout set up (link, drop, 2 guests)" || ko "layout: setup ($ltok $ldrop)"
lu -H 'X-Requested-With: XMLHttpRequest' "$BASE/index.php/apps/triangulair/api/v1/config" -o "$TMP/lc.json"
check "layout: migrated on the first request (the data folder is TrianguLair › My places)" jq -e '.user.folder == "TrianguLair/My places"' "$TMP/lc.json"
check "layout: the data moved, not copied (nothing left at the former place)" sh -c "[ \"\$(curl -sS -o /dev/null -w '%{http_code}' -u '$LU:$LP' '$LD/TrianguLair/index.json')\" = 404 ] && curl -fsS -u '$LU:$LP' '$LD/TrianguLair/My%20places/index.json' | grep -q legacy"
[ "${version:-0}" -ge 29 ] && check "layout: the public read link still serves (the share followed the folder)" sh -c "curl -fsS '$BASE/public.php/dav/files/$ltok/index.json' | grep -q legacy"
check "layout: the guests' folders moved to TrianguLair › Guests › <pseudo> (<short id>)" sh -c "curl -fsS -u '$LU:$LP' '$LD/TrianguLair/Guests/Old%201%20(legacy)/index.json' | grep -q legacy && curl -fsS -u '$LU:$LP' '$LD/TrianguLair/Guests/Old%202%20(legacy)/index.json' | grep -q legacy"
code=$(curl -sS -o /dev/null -w '%{http_code}' -u "$LU:$LP" -X PROPFIND "$LD/.triangulair-guests")
[ "$code" = 404 ] && ok "layout: the former guests folder is gone (it was empty)" || ko "layout: .triangulair-guests answered $code"
check "layout: a guest's token still works (its folder found by file id)" sh -c "curl -fsS -H 'X-TrianguLair-Token: $lt1' '$BASE/index.php/apps/triangulair/hosted/$lg1/files/index.json' | grep -q legacy"
if [ "${version:-0}" -ge 29 ]; then
  printf 'sealed' > "$TMP/ld.tls"
  code=$(curl -sS -o /dev/null -w '%{http_code}' -H "Origin: $FRIEND" -H 'Content-Type: application/octet-stream' -T "$TMP/ld.tls" "$BASE/public.php/dav/files/$ldrop/lz0abd-AAAAAAAAAAAA.tls")
  case "$code" in 20[1-4]) ok "layout: the drop still accepts ($code)" ;; *) ko "layout: drop answered $code" ;; esac
  check "layout: the drop's file is in My places › inbox" sh -c "curl -fsS -u '$LU:$LP' -o /dev/null '$LD/TrianguLair/My%20places/inbox/legacyslot12/lz0abd-AAAAAAAAAAAA.tls'"
fi
lid_before=$(occ user:setting "$LU" triangulair folder_id 2>/dev/null | tr -d '\r')
lu -o /dev/null -H 'X-Requested-With: XMLHttpRequest' "$BASE/index.php/apps/triangulair/api/v1/config"
lid_after=$(occ user:setting "$LU" triangulair folder_id 2>/dev/null | tr -d '\r')
[ -n "$lid_before" ] && [ "$lid_before" = "$lid_after" ] && [ "$(occ user:setting "$LU" triangulair layout 2>/dev/null | tr -d '\r')" = 1 ] && curl -fsS -u "$LU:$LP" "$LD/TrianguLair/My%20places/index.json" | grep -q legacy && ok "layout: a second request moves nothing (idempotent, same folder id)" || ko "layout: second run ($lid_before → $lid_after)"
check "layout: one log line for the migration" sh -c "docker exec '$NAME' grep -c 'folder layout for $LU' /var/www/html/data/nextcloud.log | grep -qx 1"
cors GET "$BASE/public.php/dav/files/$(lshare /TrianguLair 1)/My%20places/index.json"
check "layout: a link of the parent folder gets no CORS for friends" no_cors
lu -H 'X-Requested-With: XMLHttpRequest' "$BASE/index.php/apps/triangulair/api/v1/config" -o "$TMP/lc.json"
check "layout: the parent folder shared is flagged (« do not share it »)" jq -e '.share.parentShared == true' "$TMP/lc.json"
check "layout: flagged in the personal settings too" sh -c "curl -fsS -u '$LU:$LP' '$BASE/index.php/settings/user/triangulair' | grep -q 'triangulair-parent-shared'"
# A guest's folder deleted by hand: « space deleted », 410 for the guest, shown to the host.
lu -o /dev/null -X DELETE "$LD/TrianguLair/Guests/Old%202%20(legacy)"
code=$(curl -sS -o "$TMP/r" -w '%{http_code}' -H "X-TrianguLair-Token: LegacyGuestToken000000000000000000000000002" "$BASE/index.php/apps/triangulair/hosted/legacyguest000000002/list")
[ "$code" = 410 ] && jq -e '.error == "spaceDeleted"' "$TMP/r" >/dev/null && ok "layout: a guest folder deleted by hand → the guest gets 410 spaceDeleted" || ko "layout: deleted folder answered $code"
code=$(curl -sS -o /dev/null -w '%{http_code}' -H "X-TrianguLair-Token: LegacyGuestToken000000000000000000000000002" -T "$TMP/l.json" "$BASE/index.php/apps/triangulair/hosted/legacyguest000000002/files/index.json")
[ "$code" = 410 ] && [ "$(curl -sS -o /dev/null -w '%{http_code}' -u "$LU:$LP" -X PROPFIND "$LD/TrianguLair/Guests/Old%202%20(legacy)")" = 404 ] && ok "layout: never made again by a write" || ko "layout: write after deletion answered $code"

# The state of the 0.9.0-beta.63 report: a host whose own data is in a nested folder the Nextcloud
# app does not know (their phone app set up as WebDAV on `Documents/TrianguLair`), a hosted guest
# in the former `.triangulair-guests/<id>/`. The migration leaves the owner's nested data where it
# is and moves the guest to a new `TrianguLair/Guests/`; the guest's token, writes and read address
# follow (file id). Then a publication's parallel writes: each waits for the guest's lock (HTTP 500
# for all but the first before beta.64, « storage unreachable » in the guest's app).
NU=nesteduser; NP='Nested-Smoke-Pass-2026'
docker exec -u www-data -e OC_PASS="$NP" "$NAME" php occ user:add --password-from-env "$NU" >/dev/null 2>&1
ND="$BASE/remote.php/dav/files/$NU"
nu() { curl -sS -u "$NU:$NP" "$@"; }
printf '{"nested":1}' > "$TMP/n.json"
nu -o /dev/null -X MKCOL "$ND/Documents"; nu -o /dev/null -X MKCOL "$ND/Documents/TrianguLair"; nu -o /dev/null -T "$TMP/n.json" "$ND/Documents/TrianguLair/index.json"
nu -o /dev/null -X MKCOL "$ND/.triangulair-guests"; ng=nestedguest000000001; nt=NestedGuestToken000000000000000000000000001
nu -o /dev/null -X MKCOL "$ND/.triangulair-guests/$ng"; nu -o /dev/null -T "$TMP/n.json" "$ND/.triangulair-guests/$ng/index.json"
sql "insert into oc_triangulair_guests (guest_id, owner_uid, token_hash, label, quota, created_at, last_active, credits, suspended, space_deleted) values ('$ng', '$NU', '$(printf %s "$nt" | sha256sum | cut -d' ' -f1)', 'Sam (le neveu)', 104857600, $now, $now, 3, 0, 0)" >/dev/null 2>&1
NH="$BASE/index.php/apps/triangulair/hosted/$ng"
code=$(curl -sS -o /dev/null -w '%{http_code}' -H "X-TrianguLair-Token: $nt" "$NH/files/index.json")
[ "$code" = 200 ] && ok "nested owner: the guest's first request migrates and still finds their files" || ko "nested owner: guest read answered $code"
check "nested owner: the guest's certified read address (pub/, by guest id) still serves after the move" sh -c "curl -fsS '$NH/pub/index.json' | grep -q nested"
check "nested owner: their own data stays in Documents/TrianguLair (not moved by surprise)" sh -c "curl -fsS -u '$NU:$NP' '$ND/Documents/TrianguLair/index.json' | grep -q nested && [ \"\$(curl -sS -o /dev/null -w '%{http_code}' -u '$NU:$NP' -X PROPFIND '$ND/TrianguLair/My%20places')\" = 404 ]"
check "nested owner: the guest's folder is TrianguLair › Guests › Sam (le neveu) (nested)" sh -c "curl -fsS -u '$NU:$NP' '$ND/TrianguLair/Guests/Sam%20(le%20neveu)%20(nested)/index.json' | grep -q nested"
code=$(curl -sS -o /dev/null -w '%{http_code}' -u "$NU:$NP" -X PROPFIND "$ND/.triangulair-guests")
[ "$code" = 404 ] && ok "nested owner: the former guests folder is gone" || ko "nested owner: .triangulair-guests answered $code"
head -c 300000 /dev/urandom > "$TMP/pk"
for i in 1 2 3 4 5 6 7 8; do
  curl -sS -o /dev/null -w '%{http_code}\n' -H "X-TrianguLair-Token: $nt" -H 'Content-Type: application/octet-stream' -H 'If-None-Match: *' -T "$TMP/pk" "$NH/files/packs/p$i.bin" > "$TMP/par.$i" &
done
wait
codes=$(cat "$TMP"/par.* | sort | uniq -c | tr -s ' ' | tr '\n' ',')
[ "$(cat "$TMP"/par.* | grep -cx 201)" = 8 ] && ok "guest: 8 parallel writes all written (each waits for the guest's lock)" || ko "guest: parallel writes answered $codes"
check "guest: the 8 files listed, read anonymously at the read address" sh -c "curl -fsS -H 'X-TrianguLair-Token: $nt' '$NH/list?prefix=packs/' | jq -e '.files | length == 8' && curl -fsS -o /dev/null '$NH/pub/packs/p8.bin'"

# Account requests of visitors without an account (lib/Service/AccountRequestService.php).
anon "$API/request/open" -o "$TMP/ro.json"
check "requests: closed until an administrator registers a key" jq -e '.open == false and .key == null' "$TMP/ro.json"
code=$(anon -o /dev/null -w '%{http_code}' -X PUT -d '{"key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}' "$API/hosting/requests/key")
case "$code" in 401|403) ok "requests: an anonymous caller cannot set the key ($code)" ;; *) ko "requests: anonymous key answered $code" ;; esac
rkey="$(head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n' | cut -c1-43)"
owner -X PUT -d "{\"key\":\"$rkey\"}" "$API/hosting/requests/key" -o "$TMP/rk.json"
check "requests: the administrator registers a key" jq -e --arg k "$rkey" '.key == $k' "$TMP/rk.json"
anon "$API/request/open" -o "$TMP/ro.json"
check "requests: open, with the key to seal to" jq -e --arg k "$rkey" '.open == true and .key == $k' "$TMP/ro.json"
code=$(anon -o /dev/null -w '%{http_code}' -X POST -d '{"sealed":"short"}' "$API/request")
[ "$code" = 400 ] && ok "requests: a malformed request refused (400)" || ko "requests: malformed answered $code"
sealed="$(head -c 300 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n')"
anon -X POST -d "{\"sealed\":\"$sealed\"}" "$API/request" -o "$TMP/rq.json" -w '%{http_code}\n' > "$TMP/rq.code"
check "requests: a sealed request taken (201)" grep -q 201 "$TMP/rq.code"
notes request > "$TMP/n.json"
check "notify: the administrator who registered the key is notified of a request" jq -e 'length == 1 and (.[0].link | test("/web/hosting$"))' "$TMP/n.json"
rid=$(jq -r '.request.id // empty' "$TMP/rq.json")
rpoll=$(jq -r '.request.poll // empty' "$TMP/rq.json")
rstored=$(sql "select poll_hash from oc_triangulair_requests" 2>/dev/null)
[ -n "$rstored" ] && ! echo "$rstored" | grep -q "$rpoll" && ok "requests: the polling secret is stored hashed only" || ko "requests: stored poll ($rstored)"
code=$(anon -o /dev/null -w '%{http_code}' -X POST -d "{\"id\":\"$rid\",\"poll\":\"${rpoll}x\"}" "$API/request/status")
[ "$code" = 404 ] && ok "requests: a wrong polling secret 404" || ko "requests: wrong poll answered $code"
anon -X POST -d "{\"id\":\"$rid\",\"poll\":\"$rpoll\"}" "$API/request/status" -o "$TMP/rs.json"
check "requests: pending for the visitor" jq -e '.status == "pending" and .answer == null' "$TMP/rs.json"
code=$(anon -o /dev/null -w '%{http_code}' "$API/hosting/requests")
case "$code" in 401|403) ok "requests: the list is not public ($code)" ;; *) ko "requests: anonymous list answered $code" ;; esac
owner "$API/hosting/requests" -o "$TMP/rl.json"
check "requests: the administrator lists the sealed request" jq -e --arg id "$rid" --arg s "$sealed" '.requests | map(select(.id == $id)) | .[0].sealed == $s' "$TMP/rl.json"
notes request > "$TMP/n.json"
check "notify: opening the requests clears the notification" jq -e 'length == 0' "$TMP/n.json"
answer="$(head -c 120 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n')"
owner -X POST -d "{\"answer\":\"$answer\"}" "$API/hosting/requests/$rid/answer" -o /dev/null
anon -X POST -d "{\"id\":\"$rid\",\"poll\":\"$rpoll\"}" "$API/request/status" -o "$TMP/rs.json"
check "requests: the visitor gets the sealed answer" jq -e --arg a "$answer" '.status == "answered" and .answer == $a' "$TMP/rs.json"
anon -X POST -d "{\"id\":\"$rid\",\"poll\":\"$rpoll\"}" "$API/request/forget" -o /dev/null
code=$(anon -o /dev/null -w '%{http_code}' -X POST -d "{\"id\":\"$rid\",\"poll\":\"$rpoll\"}" "$API/request/status")
[ "$code" = 404 ] && ok "requests: forgotten by the visitor (404)" || ko "requests: forgotten answered $code"
anon -X POST -d "{\"sealed\":\"$sealed\"}" "$API/request" -o "$TMP/rq2.json"
rid2=$(jq -r '.request.id // empty' "$TMP/rq2.json"); rpoll2=$(jq -r '.request.poll // empty' "$TMP/rq2.json")
notes request > "$TMP/n.json"
check "notify: a new request notifies again" jq -e 'length == 1' "$TMP/n.json"
owner -X DELETE "$API/hosting/requests/$rid2" -o /dev/null
anon -X POST -d "{\"id\":\"$rid2\",\"poll\":\"$rpoll2\"}" "$API/request/status" -o "$TMP/rs2.json"
check "requests: refused for the visitor" jq -e '.status == "refused"' "$TMP/rs2.json"
notes request > "$TMP/n.json"
check "notify: cleared once no request is pending" jq -e 'length == 0' "$TMP/n.json"
rsealed=$(sql "select sealed from oc_triangulair_requests where req_id = '$rid2'" 2>/dev/null)
[ -z "$rsealed" ] && ok "requests: a refused request's content is deleted" || ko "requests: refused content kept ($rsealed)"
owner -X PUT -d '{"enabled":false}' "$API/hosting/admin" -o /dev/null

# "Share my Ollama with my friends" (lib/Controller/TranslateController.php): a stub Ollama on the
# server's loopback (PHP's built-in server; it refuses a request without think:false, stream:false
# and keep_alive, answers 404 for another model than stub:1, lists its models, writes nothing), the owner's settings, the public route with a token, CORS, the
# daily limit, rotation, sharing off, revocation, and no text left anywhere on the server.
docker exec -i "$NAME" sh -c 'cat > /tmp/tl-ollama-stub.php' <<'PHP'
<?php
$in = json_decode((string)file_get_contents('php://input'), true);
header('Content-Type: application/json');
if ($_SERVER['REQUEST_URI'] === '/api/tags') {
  echo json_encode(['models' => [['name' => 'nomic-embed-text:latest'], ['name' => 'stub:1']]]);
  return;
}
if ($_SERVER['REQUEST_URI'] === '/api/chat' && is_array($in) && ($in['model'] ?? '') !== 'stub:1') {
  http_response_code(404);
  echo json_encode(['error' => "model '" . ($in['model'] ?? '') . "' not found"]);
  return;
}
if ($_SERVER['REQUEST_URI'] !== '/api/chat' || !is_array($in) || ($in['think'] ?? null) !== false || ($in['stream'] ?? null) !== false || !isset($in['keep_alive'])) {
  http_response_code(400);
  echo '{"error":"unexpected request"}';
  return;
}
echo json_encode(['model' => 'stub:1', 'message' => ['role' => 'assistant', 'content' => "<think>hmm</think>\n\"Bonjour le monde\""], 'done' => true]);
PHP
docker exec -d -u www-data "$NAME" php -S 127.0.0.1:11434 /tmp/tl-ollama-stub.php
TR="$BASE/index.php/apps/triangulair/translate"
secret="SmokeSecretText$RANDOM$RANDOM"
tpost() { curl -sS -o "$TMP/tr.json" -D "$TMP/c" -w '%{http_code}' -X POST -H "Origin: $FRIEND" -H 'Content-Type: application/json' "$@" "$TR"; }
code=$(tpost -d '{"text":"hello","target":"fr"}')
[ "$code" = 401 ] && ok "translate: no token 401" || ko "translate: no token answered $code"
code=$(tpost -H "Authorization: Bearer $(printf 'x%.0s' $(seq 43))" -d '{"text":"hello","target":"fr"}')
[ "$code" = 401 ] && ok "translate: invalid token 401" || ko "translate: invalid token answered $code"
code=$(owner -o "$TMP/ts.json" -w '%{http_code}' -X PUT -d '{"url":"http://8.8.8.8:11434"}' "$API/translate/settings")
[ "$code" = 400 ] && jq -e '.error == "addressNotAllowed"' "$TMP/ts.json" >/dev/null && ok "translate settings: a public Ollama address refused by default" || ko "translate settings: public address answered $code"
code=$(owner -o /dev/null -w '%{http_code}' -X PUT -d '{"url":"http://169.254.169.254"}' "$API/translate/settings")
[ "$code" = 400 ] && ok "translate settings: a link-local address refused" || ko "translate settings: link-local answered $code"
owner -X PUT -d '{"enabled":true,"url":"http://127.0.0.1:11434/","model":"stub:1","daily":3,"maxChars":50}' "$API/translate/settings" -o "$TMP/ts.json"
check "translate settings: saved (loopback Ollama, limits)" jq -e '.settings.enabled and .settings.url == "http://127.0.0.1:11434" and .settings.daily == 3 and .settings.maxChars == 50 and (.translateUrl | endswith("/index.php/apps/triangulair/translate"))' "$TMP/ts.json"
owner -X POST "$API/translate/token" -o "$TMP/tok.json"
ttok=$(jq -r '.token // empty' "$TMP/tok.json")
[ ${#ttok} -ge 32 ] && ok "translate: a token is made (shown once)" || ko "translate token: $(cat "$TMP/tok.json")"
tstored=$(sql "select configvalue from oc_preferences where appid = 'triangulair' and configkey = 'tshare_token_hash'" 2>/dev/null)
[ "$tstored" = "$(printf %s "$ttok" | sha256sum | cut -d' ' -f1)" ] && ok "translate: only the token's SHA-256 is stored" || ko "translate: stored token ($tstored)"
cors OPTIONS "$TR" -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: authorization, content-type'
check "translate: CORS preflight (any origin, the token headers, POST, no credentials)" sh -c "grep -Eq '^HTTP/[0-9.]+ 204' $TMP/c && grep -i '^access-control-allow-headers:' $TMP/c | grep -qi authorization && grep -i '^access-control-allow-headers:' $TMP/c | grep -qi x-triangulair-token && grep -i '^access-control-allow-methods:' $TMP/c | grep -q POST"
check "translate: preflight ACAO * once, no credentials" acao_is_star
code=$(tpost -H "Authorization: Bearer $ttok" -d "{\"text\":\"$secret is great\",\"source\":\"en\",\"target\":\"fr\"}")
[ "$code" = 200 ] && jq -e '.text == "Bonjour le monde"' "$TMP/tr.json" >/dev/null && ok "translate: Bearer token, the stub's translation (cleaned)" || ko "translate: answered $code $(cat "$TMP/tr.json")"
check "translate: answer with ACAO *, no credentials" acao_is_star
code=$(tpost -H "X-TrianguLair-Token: $ttok" -d "{\"text\":\"$secret again\",\"target\":\"fr\"}")
[ "$code" = 200 ] && ok "translate: X-TrianguLair-Token works too" || ko "translate: X-TrianguLair-Token answered $code"
code=$(tpost -H "X-TrianguLair-Token: $ttok" -d "{\"text\":\"$(printf 'y%.0s' $(seq 60))\",\"target\":\"fr\"}")
[ "$code" = 413 ] && ok "translate: over the owner's length limit 413" || ko "translate: long text answered $code"
code=$(tpost -H "X-TrianguLair-Token: $ttok" -d '{"text":"hi","target":"not a language"}')
[ "$code" = 400 ] && ok "translate: a bad language 400" || ko "translate: bad language answered $code"
code=$(tpost -H "X-TrianguLair-Token: $ttok" -d '{"text":"three","target":"fr"}')
[ "$code" = 200 ] && ok "translate: third request of the day 200" || ko "translate: third answered $code"
code=$(tpost -H "X-TrianguLair-Token: $ttok" -d '{"text":"four","target":"fr"}')
[ "$code" = 429 ] && jq -e '.error == "dailyLimit"' "$TMP/tr.json" >/dev/null && ok "translate: daily limit enforced (429)" || ko "translate: over the daily limit answered $code"
owner -X PUT -d '{"daily":20}' "$API/translate/settings" -o /dev/null
owner -X POST "$API/translate/token" -o "$TMP/tok2.json"
ttok2=$(jq -r '.token // empty' "$TMP/tok2.json")
code=$(tpost -H "X-TrianguLair-Token: $ttok" -d '{"text":"old","target":"fr"}')
[ "$code" = 401 ] && ok "translate: rotated, the old token is refused (401)" || ko "translate: old token answered $code"
code=$(tpost -H "X-TrianguLair-Token: $ttok2" -d '{"text":"new","target":"fr"}')
[ "$code" = 200 ] && ok "translate: the new token works" || ko "translate: new token answered $code"
owner -X PUT -d '{"enabled":false}' "$API/translate/settings" -o /dev/null
code=$(tpost -H "X-TrianguLair-Token: $ttok2" -d '{"text":"off","target":"fr"}')
[ "$code" = 403 ] && ok "translate: sharing off 403" || ko "translate: sharing off answered $code"
owner -X DELETE "$API/translate/token" -o /dev/null
owner -X PUT -d '{"enabled":true}' "$API/translate/settings" -o /dev/null
code=$(tpost -H "X-TrianguLair-Token: $ttok2" -d '{"text":"revoked","target":"fr"}')
[ "$code" = 401 ] && ok "translate: revoked token 401" || ko "translate: revoked token answered $code"
# "My server" (the user's own app, POST api/v1/translate/mine): logged in as the user (an app
# password without cookies, or the browser's session with its CSRF token), no friend token, needs
# only the address and the model (not the friends' switch), its own daily limit.
MINE="$API/translate/mine"
mine() { curl -sS -o "$TMP/mine.json" -D "$TMP/c" -w '%{http_code}' -H 'Content-Type: application/json' -H 'X-Requested-With: XMLHttpRequest' "$@"; }
owner -X PUT -d '{"enabled":false,"ownDaily":3}' "$API/translate/settings" -o "$TMP/ts.json"
check "my server: own daily limit saved, separate from the friends' one" jq -e '.settings.ownDaily == 3 and .settings.daily == 20 and .settings.enabled == false' "$TMP/ts.json"
code=$(mine -H "Origin: $FRIEND" -X POST -d '{"text":"hello","target":"fr"}' "$MINE")
[ "$code" = 401 ] && ok "my server: not logged in 401" || ko "my server: anonymous answered $code"
# Nextcloud's own refusals before the route runs (not logged in: a wrong app password) are
# readable from another origin (lib/Middleware/HostedCorsMiddleware.php): the app says « refused », not « unreachable ».
check "my server: Nextcloud's own 401 (not logged in) carries ACAO *, no credentials" acao_is_star
code=$(mine -u "$ADMIN:$apppw" "$MINE")
[ "$code" = 200 ] && jq -e '.ready == true and .source == "ollama" and .model == "stub:1" and .daily == 3 and .maxChars == 50 and .usedToday == 0 and (has("url") | not)' "$TMP/mine.json" >/dev/null && ok "my server: state with an app password (ready, model, limits, no address)" || ko "my server: state answered $code $(cat "$TMP/mine.json")"
code=$(mine -u "$ADMIN:$apppw" -H "Origin: $FRIEND" -X POST -d "{\"text\":\"$secret mine\",\"source\":\"en\",\"target\":\"fr\"}" "$MINE")
[ "$code" = 200 ] && jq -e '.text == "Bonjour le monde"' "$TMP/mine.json" >/dev/null && ok "my server: app password, no cookie, friends' sharing off: translated" || ko "my server: app password answered $code $(cat "$TMP/mine.json")"
check "my server: answer with ACAO *, no credentials" acao_is_star
cors OPTIONS "$MINE" -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: authorization, cache-control, content-type, ocs-apirequest, pragma, x-requested-with'
check "my server: CORS preflight without login (Authorization, Content-Type, OCS-APIRequest, X-Requested-With, Cache-Control, Pragma; GET, POST, OPTIONS)" sh -c "grep -Eq '^HTTP/[0-9.]+ 204' $TMP/c && for h in authorization content-type ocs-apirequest x-requested-with cache-control pragma; do grep -i '^access-control-allow-headers:' $TMP/c | grep -qi \$h || exit 1; done && for m in GET POST OPTIONS; do grep -i '^access-control-allow-methods:' $TMP/c | grep -q \$m || exit 1; done"
check "my server: preflight ACAO * once, no credentials" acao_is_star
code=$(mine -u "$ADMIN:$apppw" -H "Origin: $FRIEND" "$MINE")
[ "$code" = 200 ] && acao_is_star && ok "my server: its state from another origin (ACAO *)" || ko "my server: state from another origin answered $code"
code=$(mine -b "$TMP/sess" -X POST -d '{"text":"csrf","target":"fr"}' "$MINE")
[ "$code" = 412 ] && ok "my server: the browser's session without its CSRF token refused (412)" || ko "my server: session without token answered $code"
code=$(mine -b "$TMP/sess" -H "requesttoken: $stoken" -X POST -d '{"text":"session","target":"fr"}' "$MINE")
[ "$code" = 200 ] && ok "my server: the browser's session with its CSRF token" || ko "my server: session answered $code $(cat "$TMP/mine.json")"
code=$(mine -u "$ADMIN:$apppw" -X POST -d "{\"text\":\"$(printf 'y%.0s' $(seq 60))\",\"target\":\"fr\"}" "$MINE")
[ "$code" = 413 ] && ok "my server: over the length limit 413" || ko "my server: long text answered $code"
code=$(mine -u "$ADMIN:$apppw" -X POST -d '{"text":"three","target":"fr"}' "$MINE")
[ "$code" = 200 ] && ok "my server: third request of the day 200" || ko "my server: third answered $code"
code=$(mine -u "$ADMIN:$apppw" -X POST -d '{"text":"four","target":"fr"}' "$MINE")
[ "$code" = 429 ] && jq -e '.error == "dailyLimit"' "$TMP/mine.json" >/dev/null && ok "my server: own daily limit enforced (429)" || ko "my server: over the limit answered $code"
owner "$API/translate/settings" -o "$TMP/ts.json"
check "my server: own count separate from the friends' count" jq -e '.settings.ownUsedToday == 3 and .settings.usedToday != 3' "$TMP/ts.json"
owner -X PUT -d '{"model":"","ownDaily":1000}' "$API/translate/settings" -o /dev/null
code=$(mine -u "$ADMIN:$apppw" -X POST -d '{"text":"auto","target":"fr"}' "$MINE")
[ "$code" = 200 ] && jq -e '.text == "Bonjour le monde" and .via == "ollama"' "$TMP/mine.json" >/dev/null && ok "my server: without a model, the server's first chat model" || ko "my server: without a model answered $code $(cat "$TMP/mine.json")"
# Why it failed, in the route's answer (what the app shows): the model, the address as this server sees it.
owner -X PUT -d '{"model":"qwen3.5:9b"}' "$API/translate/settings" -o /dev/null
code=$(mine -u "$ADMIN:$apppw" -X POST -d '{"text":"missing","target":"fr"}' "$MINE")
[ "$code" = 502 ] && jq -e '.error == "modelNotFound" and .model == "qwen3.5:9b" and .url == "http://127.0.0.1:11434" and (.message | test("qwen3.5:9b"))' "$TMP/mine.json" >/dev/null && ok "my server: a missing model is named (modelNotFound, address, model)" || ko "my server: missing model answered $code $(cat "$TMP/mine.json")"
owner -X PUT -d '{"model":"stub:1","url":"http://127.0.0.1:11435"}' "$API/translate/settings" -o /dev/null
code=$(mine -u "$ADMIN:$apppw" -X POST -d '{"text":"down","target":"fr"}' "$MINE")
[ "$code" = 502 ] && jq -e '.error == "unreachable" and .url == "http://127.0.0.1:11435" and (.message | test("11435"))' "$TMP/mine.json" >/dev/null && ok "my server: Ollama unreachable, with the address as the server sees it" || ko "my server: unreachable answered $code $(cat "$TMP/mine.json")"
owner -X PUT -d '{"url":""}' "$API/translate/settings" -o /dev/null
code=$(mine -u "$ADMIN:$apppw" -X POST -d '{"text":"none","target":"fr","test":true}' "$MINE")
[ "$code" = 503 ] && jq -e '.error == "notConfigured" and (.message | length > 0)' "$TMP/mine.json" >/dev/null && ok "my server: no source at all, said so (503 notConfigured, message)" || ko "my server: not configured answered $code $(cat "$TMP/mine.json")"
owner -X PUT -d '{"url":"http://127.0.0.1:11434","model":"stub:1"}' "$API/translate/settings" -o /dev/null
# Addresses under the default `private` policy: Tailscale / Headscale (100.64.0.0/10, fd7a:…) are
# private; just outside 100.64.0.0/10 is public; link-local stays refused.
for a in 'http://100.64.0.1:11434' 'http://100.127.255.254:11434' 'http://[fd7a:115c:a1e0::1]:11434'; do
  code=$(owner -o "$TMP/ts.json" -w '%{http_code}' -X PUT -d "{\"url\":\"$a\"}" "$API/translate/settings")
  [ "$code" = 200 ] && ok "translate settings: $a accepted (private network)" || ko "translate settings: $a answered $code $(cat "$TMP/ts.json")"
done
for a in 'http://100.128.0.1:11434' 'http://100.63.255.255:11434' 'http://[fe80::1]:11434' 'http://169.254.169.254'; do
  code=$(owner -o "$TMP/ts.json" -w '%{http_code}' -X PUT -d "{\"url\":\"$a\"}" "$API/translate/settings")
  [ "$code" = 400 ] && ok "translate settings: $a refused" || ko "translate settings: $a answered $code"
done
owner -X PUT -d '{"url":"http://127.0.0.1:11434"}' "$API/translate/settings" -o /dev/null
found=$(docker exec "$NAME" sh -c "grep -rlaF '$secret' /var/www/html/data /var/www/html/config /var/log 2>/dev/null; true")
[ -z "$found" ] && ok "translate: no text kept on the server (data, database, logs)" || ko "translate: text found in $found"
docker exec "$NAME" sh -c 'pkill -f tl-ollama-stub || true' >/dev/null 2>&1

# "Keys kept in Nextcloud" (lib/Controller/KeysController.php): the logged-in user's own wrapped
# key copy. Administrators: on by default; other users: off until they opt in; never public, never
# a hosted guest, never another user; the key K stored encrypted with the server's secret; off
# deletes the copy; a deleted account leaves nothing.
K="$API/keys"
kblob="$(head -c 600 /dev/urandom | base64 -w0 | tr '+/' '-_' | tr -d '=')"
kkey="$(head -c 32 /dev/urandom | base64 -w0 | tr '+/' '-_' | tr -d '=')"
kowner="ed25519:$(head -c 32 /dev/urandom | base64 -w0 | tr '+/' '-_' | tr -d '=')"
kbody() { jq -nc --arg b "$1" --arg k "$2" --arg o "$3" '{blob: $b, key: $k, owner: $o, blobFormat: 1, rotation: 2}'; }
owner "$K" -o "$TMP/ks.json"
check "keys: administrator, on by default, nothing stored yet" jq -e '.keys.admin == true and .keys.enabled == true and .keys.mode == null and .keys.stored == false' "$TMP/ks.json"
code=$(owner -o "$TMP/kp.json" -w '%{http_code}' -X PUT -d "$(kbody "$kblob" "$kkey" "$kowner")" "$K")
[ "$code" = 200 ] && jq -e '.keys.stored == true and .keys.rotation == 2 and .keys.format == 1' "$TMP/kp.json" >/dev/null && ok "keys: administrator stores the copy" || ko "keys: store answered $code $(cat "$TMP/kp.json")"
owner "$K/blob" -o "$TMP/kb.json"
check "keys: the owner reads it back (blob, key, owner id)" jq -e --arg b "$kblob" --arg k "$kkey" --arg o "$kowner" '.blob.blob == $b and .blob.key == $k and .blob.owner == $o and .blob.rotation == 2' "$TMP/kb.json"
check "keys: answers are not cached" sh -c "curl -sS -D - -o /dev/null -u '$ADMIN:$PASS' -b '$TMP/jar2' -c '$TMP/jar2' -H 'requesttoken: $token' -H 'X-Requested-With: XMLHttpRequest' '$K/blob' | grep -i '^cache-control:' | grep -qi 'no-store'"
kstored=$(sql "select wrap_key from oc_triangulair_keys" 2>/dev/null)
[ -n "$kstored" ] && ! echo "$kstored" | grep -qF "$kkey" && ok "keys: the key is stored encrypted with the server's secret" || ko "keys: stored key ($kstored)"
found=$(docker exec "$NAME" sh -c "grep -rlaF '$kblob' /var/www/html/data/$ADMIN 2>/dev/null; true")
[ -z "$found" ] && ok "keys: nothing in the user's files" || ko "keys: blob found in $found"
code=$(owner -o /dev/null -w '%{http_code}' -X PUT -d "$(kbody "$kblob" "short" "$kowner")" "$K")
[ "$code" = 400 ] && ok "keys: a malformed key refused (400)" || ko "keys: malformed key answered $code"
code=$(owner -o /dev/null -w '%{http_code}' -X PUT -d "$(jq -nc --arg b "$kblob" --arg k "$kkey" --arg o "$kowner" '{blob: $b, key: $k, owner: $o, blobFormat: 9, rotation: 0}')" "$K")
[ "$code" = 400 ] && ok "keys: an unknown format refused (400)" || ko "keys: unknown format answered $code"
code=$(curl -sS -o /dev/null -w '%{http_code}' -H 'X-Requested-With: XMLHttpRequest' "$K/blob")
case "$code" in 401|403) ok "keys: anonymous refused ($code)" ;; *) ko "keys: anonymous answered $code" ;; esac
code=$(curl -sS -o "$TMP/r" -w '%{http_code}' "$K/blob")
case "$code" in 2*) grep -qF "$kkey" "$TMP/r" && ko "keys: anonymous (no XHR header) got the key" || ok "keys: anonymous without the XHR header gets no key ($code, login page)" ;; *) ok "keys: anonymous without the XHR header refused ($code)" ;; esac
code=$(curl -sS -o /dev/null -w '%{http_code}' -H "X-TrianguLair-Token: $gtok" -H 'X-Requested-With: XMLHttpRequest' "$K/blob")
case "$code" in 401|403) ok "keys: a hosted guest's token is not a login ($code)" ;; *) ko "keys: guest token answered $code" ;; esac
# The browser's session cookie (the login form's session) without its CSRF token: refused.
code=$(curl -sS -o "$TMP/r" -w '%{http_code}' -b "$TMP/sess" -H 'X-Requested-With: XMLHttpRequest' "$K/blob")
case "$code" in 412|401|403) ok "keys: session cookie without the CSRF token refused ($code)" ;; *) ko "keys: session without CSRF token answered $code" ;; esac
check "keys: and gets no key" sh -c "! grep -qF '$kkey' '$TMP/r'"
code=$(curl -sS -o /dev/null -w '%{http_code}' -b "$TMP/sess" -H 'X-Requested-With: XMLHttpRequest' -H "requesttoken: $stoken" "$K/blob")
[ "$code" = 200 ] && ok "keys: the session with its CSRF token reads it (the page's own way)" || ko "keys: session with token answered $code"
check "keys: not under the public web route" sh -c "! curl -sS '$BASE/index.php/apps/triangulair/web/api/v1/keys/blob' | grep -qF '$kkey'"
# Another user (not an administrator): off by default, opt in, their own copy only.
UPASS='Smoke-User-Pass-2026'
docker exec -u www-data -e OC_PASS="$UPASS" "$NAME" php occ user:add --password-from-env bob >/dev/null
curl -fsS -u "bob:$UPASS" -H 'X-Requested-With: XMLHttpRequest' -c "$TMP/jarb" -b "$TMP/jarb" "$BASE/index.php/apps/triangulair/api/v1/config" -o "$TMP/bconf.json"
btoken=$(jq -r '.user.requestToken' "$TMP/bconf.json")
bob() { curl -sS -u "bob:$UPASS" -b "$TMP/jarb" -c "$TMP/jarb" -H "requesttoken: $btoken" -H 'X-Requested-With: XMLHttpRequest' -H 'Content-Type: application/json' "$@"; }
bob "$K" -o "$TMP/bks.json"
check "keys: a user, off by default" jq -e '.keys.admin == false and .keys.enabled == false and .keys.stored == false' "$TMP/bks.json"
code=$(bob -o /dev/null -w '%{http_code}' "$K/blob")
[ "$code" = 404 ] && ok "keys: the user cannot read the administrator's copy (404, own copy only)" || ko "keys: user blob answered $code"
bkey="$(head -c 32 /dev/urandom | base64 -w0 | tr '+/' '-_' | tr -d '=')"
code=$(bob -o /dev/null -w '%{http_code}' -X PUT -d "$(kbody "$kblob" "$bkey" "$kowner")" "$K")
[ "$code" = 409 ] && ok "keys: a user who did not opt in cannot store (409)" || ko "keys: user store before opt-in answered $code"
bob -X PUT -d '{"enabled":true,"noticeSeen":true}' "$K/settings" -o "$TMP/bks.json"
check "keys: the user opts in" jq -e '.keys.enabled == true and .keys.mode == true and .keys.noticeSeen == true' "$TMP/bks.json"
code=$(bob -o /dev/null -w '%{http_code}' -X PUT -d "$(kbody "$kblob" "$bkey" "$kowner")" "$K")
[ "$code" = 200 ] && ok "keys: then stores their copy" || ko "keys: user store answered $code"
check "keys: the user reads their own key" sh -c "curl -sS -u 'bob:$UPASS' -b '$TMP/jarb' -c '$TMP/jarb' -H 'requesttoken: $btoken' -H 'X-Requested-With: XMLHttpRequest' '$K/blob' | jq -e --arg k '$bkey' '.blob.key == \$k'"
check "keys: the administrator still reads their own key, never the user's" sh -c "curl -sS -u '$ADMIN:$PASS' -b '$TMP/jar2' -c '$TMP/jar2' -H 'requesttoken: $token' -H 'X-Requested-With: XMLHttpRequest' '$K/blob' | jq -e --arg k '$kkey' '.blob.key == \$k'"
bob -X PUT -d '{"enabled":false}' "$K/settings" -o "$TMP/bks.json"
check "keys: turning it off deletes the copy" jq -e '.keys.enabled == false and .keys.stored == false' "$TMP/bks.json"
code=$(bob -o /dev/null -w '%{http_code}' "$K/blob")
[ "$code" = 404 ] && ok "keys: off, nothing to read (404)" || ko "keys: off blob answered $code"
[ "$(sql "select count(*) from oc_triangulair_keys where uid = 'bob'" 2>/dev/null)" = 0 ] && ok "keys: off, no row left" || ko "keys: off, a row is left"
bob -X PUT -d '{"enabled":true}' "$K/settings" -o /dev/null
bob -X PUT -d "$(kbody "$kblob" "$bkey" "$kowner")" "$K" -o /dev/null
occ user:delete bob >/dev/null
[ "$(sql "select count(*) from oc_triangulair_keys where uid = 'bob'" 2>/dev/null)" = 0 ] && ok "keys: a deleted account leaves no copy" || ko "keys: deleted account left a row"
owner -X DELETE "$K" -o "$TMP/ks.json"
check "keys: DELETE removes the administrator's copy, keeps the choice" jq -e '.keys.stored == false and .keys.enabled == true' "$TMP/ks.json"
owner -X PUT -d "$(kbody "$kblob" "$kkey" "$kowner")" "$K" -o /dev/null

# The real flow with the app's own code (apps/mobile src/lists/guestDrop.nextcloud.test.ts):
# the creator's app on this Nextcloud makes its guest inbox's drop after a first attempt with no
# answer, publishes the map, the public page uploads a maximal suggestion, the creator reads it and
# is notified (Nextcloud notification and Web Push), also when the app's storage names another
# folder than the Nextcloud app's setting (settings typed as WebDAV);
# under the administrator's rules (federation off, enforced link password and expiry, public
# uploads off) and with the browser session. Run when TL_E2E_APP names apps/mobile with its
# node_modules installed (the CI job does).
if [ -n "${TL_E2E_APP:-}" ]; then
  # The checks above made wrong-token and unknown-token calls on purpose (guest routes, join,
  # handoff): forgotten, so Nextcloud's brute force protection does not slow the end-to-end runs.
  sql "delete from oc_bruteforce_attempts" >/dev/null 2>&1 || true
  # The app makes several links in a few minutes here (Nextcloud allows 20 per user every 10 minutes).
  occ config:system:set ratelimit.protection.enabled --value=false --type=boolean >/dev/null
  e2e_start=$(date +%s)
  if (cd "$TL_E2E_APP" && TL_NC_URL="$BASE" TL_NC_USER="$ADMIN" TL_NC_PASS="$PASS" TL_NC_APPPW="$apppw" TL_NC_OCC="docker exec -u www-data $NAME php occ" \
      npx vitest run src/lists/guestDrop.nextcloud.test.ts); then
    ok "end to end: guest inbox, drop, a visitor's maximal suggestion, read by the creator"
  else
    ko "end to end: guest inbox, drop, a visitor's maximal suggestion, read by the creator"
  fi
  # A hosted guest's own app (apps/mobile src/devices/hostedPairing.nextcloud.test.ts): publications
  # (parallel writes), a second device paired, which publishes, removed (key change), the recovery kit.
  owner -X PUT -d '{"enabled":true}' "$API/hosting/admin" -o /dev/null
  hinvs=""
  for who in 'Sam (le neveu) Lee' Sam Ben Cy 'Sam K' 'Ben K'; do
    u=$(owner -X POST -d "{\"label\":\"$who\",\"days\":7}" "$API/hosting/invites" | jq -r '.invite.url // empty')
    hinvs="$hinvs${hinvs:+,}${u#*#}"
  done
  if (cd "$TL_E2E_APP" && TL_NC_URL="$BASE" TL_NC_USER="$ADMIN" TL_NC_APPPW="$apppw" TL_HOSTED_INVITE="$hinvs" npx vitest run src/devices/hostedPairing.nextcloud.test.ts); then
    ok "end to end: a hosted guest publishes, adds a device, removes it, restores with the recovery kit; a new device shows the friends' places, also a friend who still seals to my earlier key"
  else
    ko "end to end: a hosted guest publishes, adds a device, removes it, restores with the recovery kit; a new device shows the friends' places, also a friend who still seals to my earlier key"
  fi
  # A friend accepted without storage takes the space I offered (apps/mobile
  # src/hosted/friendStorage.nextcloud.test.ts): my request for their address (a drop), their note,
  # their address adopted and their places read without any action; my server's status of the offer.
  if (cd "$TL_E2E_APP" && TL_NC_URL="$BASE" TL_NC_USER="$ADMIN" TL_NC_APPPW="$apppw" npx vitest run src/hosted/friendStorage.nextcloud.test.ts); then
    ok "end to end: a friend accepted without storage takes the space I offered; my app learns their address and reads their places by itself"
  else
    ko "end to end: a friend accepted without storage takes the space I offered; my app learns their address and reads their places by itself"
  fi
  # The web app on another origin than this Nextcloud, in a browser (TL_E2E_WEB: a web export,
  # Playwright's Chromium installed): a hosted guest's new device pairs by pasting the codes, another
  # restores with the 12 words (nextcloud/tests/cross-origin.sh).
  if [ -n "${TL_E2E_WEB:-}" ]; then
    # The invitation made here (Nextcloud 28 wants the browser session's CSRF token for it).
    cinv=$(owner -X POST -d '{"label":"Sam (le neveu)","days":7}' "$API/hosting/invites" | jq -r '.invite.url // empty')
    # The Ollama stub again, for my server's translation from the other origin (translate-cross-origin.spec.ts).
    docker exec -d -u www-data "$NAME" php -S 127.0.0.1:11434 /tmp/tl-ollama-stub.php
    owner -X PUT -d '{"url":"http://127.0.0.1:11434","model":"stub:1"}' "$API/translate/settings" -o /dev/null
    if TL_HOSTED_INVITE="${cinv#*#}" bash "$(dirname "$0")/cross-origin.sh" "$PORT" "$TL_E2E_WEB" "$apppw" "docker exec -u www-data $NAME php occ"; then
      ok "cross-origin: a hosted guest's device on another origin pairs by pasting the codes, another restores with the 12 words; my Nextcloud translates for the web app there (app password, no cookies); a one-step hosted invitation: one screen, friends both ways with no tap, verified by the link"
    else
      ko "cross-origin: a hosted guest's device on another origin pairs by pasting the codes, another restores with the 12 words; my Nextcloud translates for the web app there (app password, no cookies); a one-step hosted invitation: one screen, friends both ways with no tap, verified by the link"
    fi
    docker exec "$NAME" sh -c 'pkill -f tl-ollama-stub || true' >/dev/null 2>&1
    # The browser test's wrong app password counts in the brute force protection: forgotten, so later logins are not slowed down.
    sql "delete from oc_bruteforce_attempts" >/dev/null 2>&1 || true
  fi
  owner -X PUT -d '{"enabled":false}' "$API/hosting/admin" -o /dev/null
  # The creator's « New content to moderate » made by the visitor's suggestion (the app's drop, the
  # page's upload), in Nextcloud's own table (the test checked the notifications API and the Web Push).
  if [ "${version:-0}" -ge 29 ]; then
    n=$(sql "select count(*) from oc_notifications where user = '$ADMIN' and app = 'triangulair' and object_id = 'drop' and timestamp >= $e2e_start" 2>/dev/null)
    [ "${n:-0}" -ge 1 ] && ok "end to end: the visitor's suggestion left a notification for the creator (oc_notifications)" || ko "end to end: no oc_notifications row for the creator ($n)"
  fi
fi

# This Nextcloud's own translation first (lib/Service/TranslateService.php), last because it
# restarts the server (its app cache): a test app registers a
# translation provider (OCP\Translation\ITranslationProvider, Nextcloud 26 and later; on 30 and
# later Nextcloud may also offer it through Task Processing). TrianguLair then uses it, for the user
# and their friends, before the user's Ollama, which the settings page still offers as its fallback.
docker exec -i "$NAME" sh -c 'mkdir -p /var/www/html/custom_apps/tlfaketranslate/appinfo /var/www/html/custom_apps/tlfaketranslate/lib/AppInfo && cat > /var/www/html/custom_apps/tlfaketranslate/appinfo/info.xml' <<'XML'
<?xml version="1.0"?>
<info>
  <id>tlfaketranslate</id>
  <name>Smoke translator</name>
  <summary>Test translation provider</summary>
  <description>Test translation provider for the TrianguLair smoke test.</description>
  <version>1.0.0</version>
  <licence>agpl</licence>
  <author>Test</author>
  <namespace>TlFakeTranslate</namespace>
  <category>tools</category>
  <dependencies><nextcloud min-version="28" max-version="99"/></dependencies>
</info>
XML
docker exec -i "$NAME" sh -c 'cat > /var/www/html/custom_apps/tlfaketranslate/lib/AppInfo/Application.php' <<'PHP'
<?php
declare(strict_types=1);
namespace OCA\TlFakeTranslate\AppInfo;
use OCP\AppFramework\App;
use OCP\AppFramework\Bootstrap\IBootContext;
use OCP\AppFramework\Bootstrap\IBootstrap;
use OCP\AppFramework\Bootstrap\IRegistrationContext;
class Application extends App implements IBootstrap {
	public function __construct() { parent::__construct('tlfaketranslate'); }
	public function register(IRegistrationContext $context): void { $context->registerTranslationProvider(\OCA\TlFakeTranslate\Provider::class); }
	public function boot(IBootContext $context): void {}
}
PHP
docker exec -i "$NAME" sh -c 'cat > /var/www/html/custom_apps/tlfaketranslate/lib/Provider.php' <<'PHP'
<?php
declare(strict_types=1);
namespace OCA\TlFakeTranslate;
use OCP\Translation\ITranslationProvider;
use OCP\Translation\LanguageTuple;
class Provider implements ITranslationProvider {
	public function getName(): string { return 'Smoke translator'; }
	public function getAvailableLanguages(): array { return [new LanguageTuple('en', 'English', 'fr', 'French'), new LanguageTuple('fr', 'French', 'en', 'English')]; }
	public function translate(?string $fromLanguage, string $toLanguage, string $text): string { return 'smoke ' . $toLanguage; }
}
PHP
docker exec "$NAME" chown -R www-data:www-data /var/www/html/custom_apps/tlfaketranslate
occ app:enable tlfaketranslate >/dev/null 2>&1 || true
docker restart "$NAME" >/dev/null
for _ in $(seq 1 60); do curl -fsS "$BASE/status.php" >/dev/null 2>&1 && break; sleep 2; done
code=$(mine -u "$ADMIN:$apppw" "$MINE")
[ "$code" = 200 ] && jq -e '.ready == true and .source == "nextcloud" and (.provider == "" or (.provider | test("Smoke translator"))) and .model == ""' "$TMP/mine.json" >/dev/null && ok "Nextcloud's own translation: the source, before my Ollama" || ko "Nextcloud translation state answered $code $(cat "$TMP/mine.json")"
code=$(mine -u "$ADMIN:$apppw" -X POST -d '{"text":"hello","source":"en","target":"fr"}' "$MINE")
[ "$code" = 200 ] && jq -e '.text == "smoke fr"' "$TMP/mine.json" >/dev/null && ok "Nextcloud's own translation: my app's translation through it" || ko "Nextcloud translation answered $code $(cat "$TMP/mine.json")"
owner -X PUT -d '{"enabled":true}' "$API/translate/settings" -o /dev/null
owner -X POST "$API/translate/token" -o "$TMP/tok3.json"
code=$(tpost -H "X-TrianguLair-Token: $(jq -r '.token // empty' "$TMP/tok3.json")" -d '{"text":"hello","source":"en","target":"fr"}')
[ "$code" = 200 ] && jq -e '.text == "smoke fr"' "$TMP/tr.json" >/dev/null && ok "Nextcloud's own translation: friends' translations too" || ko "Nextcloud translation for friends answered $code $(cat "$TMP/tr.json")"
check "settings page: one source, Nextcloud's translation, works; the Ollama fields are gone" sh -c "curl -fsS -u '$ADMIN:$PASS' '$BASE/index.php/settings/user/triangulair' > $TMP/personal.html; grep -q 'Translation: Nextcloud Assistant' $TMP/personal.html && ! grep -q 'id=\"triangulair-tshare-url\"' $TMP/personal.html && grep -q 'id=\"triangulair-tself-test\"' $TMP/personal.html"
owner -X DELETE "$API/translate/token" -o /dev/null
occ app:disable tlfaketranslate >/dev/null 2>&1 || true
docker restart "$NAME" >/dev/null
for _ in $(seq 1 60); do curl -fsS "$BASE/status.php" >/dev/null 2>&1 && break; sleep 2; done
code=$(mine -u "$ADMIN:$apppw" "$MINE")
[ "$code" = 200 ] && jq -e '.source == "ollama" and .model == "stub:1"' "$TMP/mine.json" >/dev/null && ok "no Nextcloud translation any more: my Ollama again" || ko "after disabling the provider answered $code $(cat "$TMP/mine.json")"
docker exec "$NAME" rm -rf /var/www/html/custom_apps/tlfaketranslate

# Task Processing (Nextcloud 30 and later) with a provider that is not synchronous: its tasks are
# scheduled and run by a worker (here a PHP loop inside the container that takes the next scheduled
# translate task and sets its result, as an ExApp or a worker would, a few seconds later).
# - with the worker: TrianguLair schedules the task, polls it, and uses its output;
# - without it (an Assistant whose backend is down: « Failed to get a provider for the translate
#   task »): TrianguLair waits 30 s, then falls back to the user's Ollama silently (info, not an
#   error), leaves Nextcloud's translation aside for a while (the next request goes to Ollama at
#   once), and the settings page shows the Ollama fields (not « nothing to set »);
# - a failed task, with no Ollama to take over: the route says why (the task's error message);
# - the settings' test tries Nextcloud's translation again;
# and no error from TrianguLair in nextcloud.log.
if [ "${version:-0}" -ge 30 ]; then
  docker exec -i "$NAME" sh -c 'mkdir -p /var/www/html/custom_apps/tlfaketp/appinfo /var/www/html/custom_apps/tlfaketp/lib/AppInfo && cat > /var/www/html/custom_apps/tlfaketp/appinfo/info.xml' <<'XML'
<?xml version="1.0"?>
<info>
  <id>tlfaketp</id>
  <name>Smoke Task Processing</name>
  <summary>Test scheduled Task Processing provider</summary>
  <description>A scheduled translate provider for the TrianguLair smoke test.</description>
  <version>1.0.0</version>
  <licence>agpl</licence>
  <author>Test</author>
  <namespace>TlFakeTp</namespace>
  <category>tools</category>
  <dependencies><nextcloud min-version="30" max-version="99"/></dependencies>
</info>
XML
  docker exec -i "$NAME" sh -c 'cat > /var/www/html/custom_apps/tlfaketp/lib/AppInfo/Application.php' <<'PHP'
<?php
declare(strict_types=1);
namespace OCA\TlFakeTp\AppInfo;
use OCP\AppFramework\App;
use OCP\AppFramework\Bootstrap\IBootContext;
use OCP\AppFramework\Bootstrap\IBootstrap;
use OCP\AppFramework\Bootstrap\IRegistrationContext;
class Application extends App implements IBootstrap {
	public function __construct() { parent::__construct('tlfaketp'); }
	public function register(IRegistrationContext $context): void { $context->registerTaskProcessingProvider(\OCA\TlFakeTp\Provider::class); }
	public function boot(IBootContext $context): void {}
}
PHP
  docker exec -i "$NAME" sh -c 'cat > /var/www/html/custom_apps/tlfaketp/lib/Provider.php' <<'PHP'
<?php
declare(strict_types=1);
namespace OCA\TlFakeTp;
use OCP\TaskProcessing\IProvider;
use OCP\TaskProcessing\ShapeEnumValue;
class Provider implements IProvider {
	public function getId(): string { return 'tlfaketp-translate'; }
	public function getName(): string { return 'Smoke scheduled assistant'; }
	public function getTaskTypeId(): string { return 'core:text2text:translate'; }
	public function getExpectedRuntime(): int { return 1; }
	public function getOptionalInputShape(): array { return []; }
	public function getOptionalOutputShape(): array { return []; }
	public function getInputShapeEnumValues(): array {
		$l = [new ShapeEnumValue('English', 'en'), new ShapeEnumValue('French', 'fr')];
		return ['origin_language' => array_merge([new ShapeEnumValue('Detect language', 'detect_language')], $l), 'target_language' => $l];
	}
	public function getInputShapeDefaults(): array { return []; }
	public function getOptionalInputShapeEnumValues(): array { return []; }
	public function getOptionalInputShapeDefaults(): array { return []; }
	public function getOutputShapeEnumValues(): array { return []; }
	public function getOptionalOutputShapeEnumValues(): array { return []; }
}
PHP
  docker exec -i "$NAME" sh -c 'cat > /tmp/tl-worker.php' <<'PHP'
<?php
// A Task Processing worker for the smoke test: the next scheduled translate task, answered 2 s later
// ("async <target>"), or failed when its text is "fail-me".
require '/var/www/html/lib/base.php';
$m = \OCP\Server::get(\OCP\TaskProcessing\IManager::class);
$end = time() + 900;
while (time() < $end) {
	try {
		$t = $m->getNextScheduledTask(['core:text2text:translate']);
	} catch (\Throwable $e) {
		usleep(300000);
		continue;
	}
	try {
		sleep(2);
		$in = $t->getInput();
		if (($in['input'] ?? '') === 'fail-me') {
			$m->setTaskResult((int)$t->getId(), 'Smoke provider failure', null);
		} else {
			$m->setTaskResult((int)$t->getId(), null, ['output' => 'async ' . ($in['target_language'] ?? '?')]);
		}
		file_put_contents('/tmp/tl-worker.log', 'task ' . $t->getId() . ' ' . json_encode($in['origin_language'] ?? null) . "\n", FILE_APPEND);
	} catch (\Throwable $e) {
		file_put_contents('/tmp/tl-worker.log', get_class($e) . ': ' . $e->getMessage() . "\n", FILE_APPEND);
	}
}
PHP
  docker exec "$NAME" chown -R www-data:www-data /var/www/html/custom_apps/tlfaketp
  occ app:enable tlfaketp >/dev/null 2>&1 || true
  docker restart "$NAME" >/dev/null
  for _ in $(seq 1 60); do curl -fsS "$BASE/status.php" >/dev/null 2>&1 && break; sleep 2; done
  docker exec -d -u www-data "$NAME" php -S 127.0.0.1:11434 /tmp/tl-ollama-stub.php
  worker_on() { docker exec -d -u www-data "$NAME" php /tmp/tl-worker.php; sleep 3; }
  worker_off() { docker exec "$NAME" sh -c 'pkill -f tl-worker.php || true' >/dev/null 2>&1; sleep 1; }
  log_lines=$(docker exec "$NAME" sh -c 'wc -l < /var/www/html/data/nextcloud.log 2>/dev/null || echo 0' | tr -d ' \r')
  # With the worker: scheduled, polled, its output used.
  worker_on
  code=$(mine -u "$ADMIN:$apppw" -X POST -d '{"text":"hello","source":"en","target":"fr"}' "$MINE")
  [ "$code" = 200 ] && jq -e '.text == "async fr" and .via == "nextcloud"' "$TMP/mine.json" >/dev/null && ok "Task Processing, scheduled provider run by a worker: TrianguLair polls the task and uses its output" || ko "Task Processing with a worker answered $code $(cat "$TMP/mine.json")"
  code=$(mine -u "$ADMIN:$apppw" -X POST -d '{"text":"hello","target":"fr"}' "$MINE")
  [ "$code" = 200 ] && jq -e '.text == "async fr"' "$TMP/mine.json" >/dev/null && ok "Task Processing: an unknown source language goes as detect_language" || ko "Task Processing without a source language answered $code $(cat "$TMP/mine.json") (worker: $(docker exec "$NAME" sh -c 'tail -n 5 /tmp/tl-worker.log 2>/dev/null' | tr '\n' ' '))"
  # Without the worker: Ollama after the wait, then at once.
  worker_off
  code=$(mine -u "$ADMIN:$apppw" -X POST -d '{"text":"hello","source":"en","target":"fr"}' "$MINE")
  [ "$code" = 200 ] && jq -e '.text == "Bonjour le monde" and .via == "ollama"' "$TMP/mine.json" >/dev/null && ok "Task Processing nobody runs: falls back to my Ollama" || ko "Task Processing without a worker answered $code $(cat "$TMP/mine.json")"
  code=$(mine -u "$ADMIN:$apppw" "$MINE")
  [ "$code" = 200 ] && jq -e '.ready == true and .source == "ollama"' "$TMP/mine.json" >/dev/null && ok "Task Processing nobody runs: the state says Ollama now" || ko "Task Processing state answered $code $(cat "$TMP/mine.json")"
  start=$(date +%s)
  code=$(mine -u "$ADMIN:$apppw" -X POST -d '{"text":"again","source":"en","target":"fr"}' "$MINE")
  [ "$code" = 200 ] && [ $(( $(date +%s) - start )) -lt 10 ] && ok "Task Processing nobody runs: left aside a while (the next one goes to Ollama at once)" || ko "Task Processing second request answered $code in $(( $(date +%s) - start )) s"
  check "settings page: Nextcloud's translation failed, one source: my Ollama server, its fields there" sh -c "curl -fsS -u '$ADMIN:$PASS' '$BASE/index.php/settings/user/triangulair' > $TMP/personal.html; ! grep -q 'nothing to set' $TMP/personal.html && grep -q 'id=\"triangulair-tshare-url\"' $TMP/personal.html && grep -q 'Translation: your Ollama server' $TMP/personal.html && grep -q 'Assistant failed a moment ago' $TMP/personal.html"
  # A failed task and no Ollama: the route says why (the settings' test tries Nextcloud again).
  worker_on
  owner -X PUT -d '{"url":""}' "$API/translate/settings" -o /dev/null
  code=$(mine -u "$ADMIN:$apppw" -X POST -d '{"text":"fail-me","source":"en","target":"fr","test":true}' "$MINE")
  [ "$code" = 502 ] && jq -e '.error == "nextcloudFailed" and (.nextcloudError | test("Smoke provider failure"))' "$TMP/mine.json" >/dev/null && ok "Task Processing: a failed task's error message is the route's reason when no Ollama takes over" || ko "Task Processing failed task answered $code $(cat "$TMP/mine.json")"
  owner -X PUT -d '{"url":"http://127.0.0.1:11434"}' "$API/translate/settings" -o /dev/null
  code=$(mine -u "$ADMIN:$apppw" -X POST -d '{"text":"Hello","source":"en","target":"fr","test":true}' "$MINE")
  [ "$code" = 200 ] && jq -e '.via == "nextcloud" and .text == "async fr"' "$TMP/mine.json" >/dev/null && ok "Task Processing: the settings' test tries it again (and it works again)" || ko "Task Processing test answered $code $(cat "$TMP/mine.json")"
  owner -X PUT -d '{"url":""}' "$API/translate/settings" -o /dev/null
  # One text failing (the queue's « stuck » items) is that text's: said so (textOnly), and the
  # provider is not set aside, so the next text still goes to it.
  code=$(mine -u "$ADMIN:$apppw" -X POST -d '{"text":"fail-me","source":"en","target":"fr"}' "$MINE")
  [ "$code" = 502 ] && jq -e '.error == "nextcloudFailed" and .textOnly == true' "$TMP/mine.json" >/dev/null && ok "Task Processing: a task failing on one text says textOnly" || ko "Task Processing one failing text answered $code $(cat "$TMP/mine.json")"
  code=$(mine -u "$ADMIN:$apppw" -X POST -d '{"text":"hello","source":"en","target":"fr"}' "$MINE")
  [ "$code" = 200 ] && jq -e '.via == "nextcloud" and .text == "async fr"' "$TMP/mine.json" >/dev/null && ok "Task Processing: after one text failed, the next one still goes to it (not left aside)" || ko "Task Processing after a failing text answered $code $(cat "$TMP/mine.json")"
  # A language its provider does not offer, and no Ollama: 422 languageNotOffered (the app gives that comment up).
  code=$(mine -u "$ADMIN:$apppw" -X POST -d '{"text":"hello","source":"en","target":"de"}' "$MINE")
  [ "$code" = 422 ] && jq -e '.error == "languageNotOffered"' "$TMP/mine.json" >/dev/null && ok "Task Processing: a language it does not offer, no Ollama: 422 languageNotOffered" || ko "Task Processing unsupported language answered $code $(cat "$TMP/mine.json")"
  owner -X PUT -d '{"url":"http://127.0.0.1:11434"}' "$API/translate/settings" -o /dev/null
  worker_off
  docker exec "$NAME" sh -c "tail -n +$(( ${log_lines:-0} + 1 )) /var/www/html/data/nextcloud.log 2>/dev/null" > "$TMP/tplog" || true
  if jq -e -s 'map(select(.level >= 3 and ((.app // "") == "triangulair" or ((.message // "") | test("TrianguLair|triangulair"))))) | length == 0' "$TMP/tplog" >/dev/null 2>&1; then
    ok "Task Processing: no error from TrianguLair in nextcloud.log"
  else
    ko "Task Processing logged errors: $(jq -c -s 'map(select(.level >= 3)) | .[0:3]' "$TMP/tplog" 2>/dev/null | head -c 600)"
  fi
  docker exec "$NAME" sh -c 'pkill -f tl-ollama-stub || true' >/dev/null 2>&1
  occ app:disable tlfaketp >/dev/null 2>&1 || true
  docker exec "$NAME" rm -rf /var/www/html/custom_apps/tlfaketp
fi

# The drops' upload tests (and everything above) left no error line about a probe in nextcloud.log
# (« Cannot set extra headers for non-existing file '…/tlprobe-….tls' »).
docker exec "$NAME" sh -c 'cat /var/www/html/data/nextcloud.log 2>/dev/null' > "$TMP/nclog" || true
n=$(jq -s 'map(select(.level >= 3 and ((.message // "") | test("tlprobe")))) | length' "$TMP/nclog" 2>/dev/null || grep -c 'tlprobe' "$TMP/nclog")
[ "${n:-0}" = 0 ] && ok "drops: no error about an upload test in nextcloud.log" || ko "drops: $n error line(s) about an upload test in nextcloud.log ($(grep -m1 tlprobe "$TMP/nclog" | head -c 300))"

# A refusal Nextcloud makes itself before the hosted routes run (here its rate limit, 429) is
# readable from any origin too (lib/Middleware/HostedCorsMiddleware.php): the guest's app on another
# origin sees its status, not « no answer ».
occ config:system:delete ratelimit.protection.enabled >/dev/null 2>&1
seq 1 130 | xargs -P 8 -I{} curl -sS -o /dev/null -H "X-TrianguLair-Token: $tB" "$HB/invite"
cors GET "$HB/invite" -H "X-TrianguLair-Token: $tB"
check "hosted: Nextcloud's own 429 (rate limit) carries Access-Control-Allow-Origin: *" sh -c "grep -Eq '^HTTP/[0-9.]+ 429' $TMP/c && grep -qi '^access-control-allow-origin: \\*' $TMP/c"
# The same for my server's translation (the web app on another origin with an app password).
seq 1 130 | xargs -P 8 -I{} curl -sS -o /dev/null -u "$ADMIN:$apppw" -H 'Content-Type: application/json' -X POST -d '{"text":"","target":"fr"}' "$MINE"
cors POST "$MINE" -u "$ADMIN:$apppw" -H 'Content-Type: application/json' -d '{"text":"","target":"fr"}'
check "my server: Nextcloud's own 429 (rate limit) carries Access-Control-Allow-Origin: *" sh -c "grep -Eq '^HTTP/[0-9.]+ 429' $TMP/c && grep -qi '^access-control-allow-origin: \\*' $TMP/c"
# A wrong app password is refused by Nextcloud before any app runs (lib/Listener/LoginFailedCorsListener.php):
# readable from another origin too. Last, as it counts against this address in the brute force
# protection, which slows down every later login from here.
code=$(mine -u "$ADMIN:not-the-app-password" -H "Origin: $FRIEND" "$MINE")
[ "$code" = 401 ] && acao_is_star && ok "my server: a wrong app password, 401 readable from another origin" || ko "my server: wrong app password answered $code ($(grep -i '^access-control' "$TMP/c" | tr '\r\n' '  '))"

# Clean removal.
occ app:disable triangulair >/dev/null
occ app:remove triangulair >/dev/null 2>&1 || true
check "removed: no user setting left" sh -c "! docker exec -u www-data $NAME php occ user:setting $ADMIN triangulair folder"
left=$(sql "select count(*) from oc_triangulair_keys" 2>/dev/null)
[ "${left:-0}" = 0 ] && ok "removed: no key copy left (${left:-table gone})" || ko "removed: $left key copies left"

echo "== $IMAGE: $failures failure(s)"
[ "$failures" -eq 0 ]
