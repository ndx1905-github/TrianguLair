#!/usr/bin/env bash
# Installs the built app (build/nextcloud/triangulair) in a real Nextcloud (official Docker image)
# and checks its routes with curl: the web app's Content Security Policy, the base path replaced,
# the service worker's narrow scope, caching, the SPA fallback, the iPhone pairing manifest, the
# config with and without an account, the folder's public link read anonymously over public
# WebDAV and its CORS for friends (reads of that link only), the personal setting and its French
# translation, and a clean removal. Not a required check (CI job "nextcloud app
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
check "config with an account: WebDAV folder" jq -e --arg u "$ADMIN" '.user.davUrl | endswith("/remote.php/dav/files/" + $u + "/TrianguLair/")' "$TMP/config.json"

# The public link (POST share, with the session's CSRF token).
token=$(jq -r '.user.requestToken' "$TMP/config.json")
curl -sS -u "$ADMIN:$PASS" -b "$TMP/jar2" -c "$TMP/jar2" -H "requesttoken: $token" -H 'X-Requested-With: XMLHttpRequest' -X POST "$BASE/index.php/apps/triangulair/api/v1/share" -o "$TMP/share.json" -w '%{http_code}\n' > "$TMP/share.code" || true
echo "   share: HTTP $(cat "$TMP/share.code") $(cat "$TMP/share.json")"
if [ "${version:-0}" -ge 29 ]; then
  read_url=$(jq -r '.share.readUrl // empty' "$TMP/share.json")
  if [ -n "$read_url" ]; then
    ok "share: public read address $read_url"
    # Friends read anonymously over public WebDAV: put a file with the account, read it without.
    curl -fsS -u "$ADMIN:$PASS" -T "$TMP/m.json" "$BASE/remote.php/dav/files/$ADMIN/TrianguLair/probe.json" >/dev/null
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
# Translations (l10n/fr.json): the same page in French.
occ user:setting "$ADMIN" core lang fr >/dev/null
check "settings page in French" sh -c "curl -fsS -u '$ADMIN:$PASS' '$BASE/index.php/settings/user/triangulair' | grep -q 'Partage avec vos amis'"
occ user:setting "$ADMIN" core lang en >/dev/null

# Login Flow v2 on the same server (what a phone starts).
check "Login Flow v2 answers" sh -c "curl -fsS -X POST -H 'Accept: application/json' '$BASE/index.php/login/v2' | grep -q '\"poll\"'"

# Clean removal.
occ app:disable triangulair >/dev/null
occ app:remove triangulair >/dev/null 2>&1 || true
check "removed: no user setting left" sh -c "! docker exec -u www-data $NAME php occ user:setting $ADMIN triangulair folder"

echo "== $IMAGE: $failures failure(s)"
[ "$failures" -eq 0 ]
