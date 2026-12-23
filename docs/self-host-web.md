# Host the TrianguLair web app yourself (YunoHost)

The web version of TrianguLair is an **installable web app** (a "PWA"): you put a folder of files on
your own web server, your friends open its address, add it to their Home Screen, and it then opens
like an app, also **offline**. On an iPhone this avoids the free sideloading route (an app that stops
opening after 7 days and must be installed again).

This guide is written for a [YunoHost](https://yunohost.org) server and a Nextcloud used as the
storage. It uses two example addresses; replace them with yours everywhere:

| | Example | What runs there |
|---|---|---|
| **Server A** | `https://cloud.example.org` | Nextcloud, at the root of its domain: your storage |
| **Server B** | `https://triangulair.example.org` | the TrianguLair web app, at the root of its own (sub)domain |

Servers A and B can be two machines or one YunoHost with two domains: the steps are the same.

Contents:

1. [Which file to download](#1-which-file-to-download)
2. [Server B: install "My webapp" and upload TrianguLair](#2-server-b-install-my-webapp-and-upload-triangulair)
3. [Server A: let the web app talk to Nextcloud (CORS)](#3-server-a-let-the-web-app-talk-to-nextcloud-cors)
4. [Friends' storages](#4-friends-storages)
5. [Install the app on a phone](#5-install-the-app-on-a-phone)
6. [Update to a new version](#6-update-to-a-new-version)
7. [Other setups: a sub-path, or the same domain as Nextcloud](#7-other-setups-a-sub-path-or-the-same-domain-as-nextcloud)
8. [Limits of the web app on an iPhone](#8-limits-of-the-web-app-on-an-iphone)
9. [Troubleshooting](#9-troubleshooting)
10. [Building it yourself](#10-building-it-yourself)

And for someone who has a space hosted on another person's Nextcloud: [Move your data from a hosted
space](#move-your-data-from-a-hosted-space).

## What you need to know first

- **HTTPS is required.** Browsers only run the part that makes the app work offline (the
  *service worker*) on `https://` addresses. YunoHost gives every domain a free Let's Encrypt
  certificate: make sure server B's domain has one (webadmin › Domains › your domain ›
  Certificate).
- **The web app keeps your data in the browser.** Your keys and places live in that browser (or that
  Home Screen app) only, and are less protected than in the phone apps: the local database is not
  encrypted, and a browser can clear its data. **Keep your recovery kit (the 12 words) safe**: it is
  the only way back if the browser loses its data. Settings › *Storage in this browser* shows
  whether the browser promised to keep it.
- **The web app can only use storages that allow its address** (step 3). That is your own storage,
  and also **each friend's storage**, since the app reads your friends' places from their servers
  (step 4). The phone apps are not affected by any of this.

## 1. Which file to download

Each release (the repository's **Releases** page) has two web zips:

| File | For an address like |
|---|---|
| `TrianguLair-web-<version>-root.zip` | `https://triangulair.example.org/` (the root of a domain): **this guide** |
| `TrianguLair-web-<version>.zip` | `https://cloud.example.org/triangulair/` (the sub-path `/triangulair/`; see [section 7](#7-other-setups-a-sub-path-or-the-same-domain-as-nextcloud)) |

The address is built into the files: a "root" build does not work under a sub-path, and the other
way round. Check the download against `SHA256SUMS.txt` of the same release:

```sh
sha256sum -c SHA256SUMS.txt --ignore-missing
```

Unzip it: you get one folder, `TrianguLair-web-<version>-root/`. Its **contents** go on the server.

## 2. Server B: install "My webapp" and upload TrianguLair

[My webapp](https://apps.yunohost.org/app/my_webapp) (`my_webapp`) is YunoHost's app for "a folder
of web pages that I upload myself". TrianguLair needs nothing else: no PHP, no database.

### 2.1 The domain

If `triangulair.example.org` is not on your YunoHost yet: webadmin › **Domains** › **Add domain**,
set its DNS records as YunoHost suggests (webadmin › Domains › the domain › DNS), then install a
**Let's Encrypt certificate** for it (same page › Certificate).

### 2.2 Install My webapp

Webadmin › **Applications** › **Install** › search "My webapp", then:

- **Domain**: `triangulair.example.org`; **path**: `/`;
- **Who can access**: **Visitors** (everyone). The files are the same for everybody and hold no
  data: your places stay in each person's browser and, encrypted, on your storage. If you restrict
  it to YunoHost users, the Home Screen app and its offline files cannot be fetched without the
  YunoHost login, and your friends need a YunoHost account;
- **SFTP**: enabled, with a password you choose (you can change it later in webadmin ›
  Applications › My webapp › My Webapp configuration);
- **PHP version**: "none" if it is offered (TrianguLair does not use PHP); **database**: none.

Or on the command line (as root on server B; answer the questions it asks):

```sh
yunohost app install my_webapp
```

When it is installed, open `https://triangulair.example.org/`: the default page shows the SFTP
user name (`my_webapp` for the first instance, `my_webapp__2` for a second one…), host and port.

### 2.3 Upload the files by SFTP

With [FileZilla](https://filezilla-project.org) (or any SFTP client):

1. Connect: protocol **SFTP**, host `triangulair.example.org`, port **22** (or your SSH port), user
   `my_webapp`, the password from 2.2.
2. Open the **`www`** folder. Delete the default `index.html` that is there.
3. Upload **everything inside** `TrianguLair-web-<version>-root/` into `www/` (not the folder
   itself): you should see `www/index.html`, `www/sw.js`, `www/manifest.webmanifest`, `www/_expo/`,
   `www/assets/`, `www/icons/`, `www/error/`, …

From a terminal instead:

```sh
cd TrianguLair-web-<version>-root
sftp my_webapp@triangulair.example.org
sftp> cd www
sftp> rm index.html
sftp> put -r .
sftp> bye
```

Open `https://triangulair.example.org/`: TrianguLair starts.

Links such as `https://triangulair.example.org/l#…` and reloading any screen work without changing
the server's configuration: the zip has a copy of the app for every screen, and `www/error/404.html`
(the page My webapp shows for an unknown address) is the app too.

## 3. Server A: let the web app talk to Nextcloud (CORS)

The app at `https://triangulair.example.org` sends requests to `https://cloud.example.org`. Browsers
allow this only if the server answers with the right **CORS headers** (Cross-Origin Resource
Sharing): which page may talk to it, with which methods and headers, and which answer headers that
page may read. Nextcloud does not send them for WebDAV, and it answers the browser's "may I?"
question (the *preflight*, an `OPTIONS` request without a password) with `401`. So nginx on server A
must answer the preflight itself and add the headers.

What the rule allows, for **your web app's address only** (never `*`: these requests carry your
Nextcloud app password):

| | Value |
|---|---|
| `Access-Control-Allow-Origin` | `https://triangulair.example.org` (exactly the address bar's scheme and host, no path, no trailing `/`) |
| `Access-Control-Allow-Methods` | `GET, HEAD, PUT, DELETE, PROPFIND, MKCOL, MOVE, COPY, POST, OPTIONS` (`POST`: the Nextcloud browser login and share link) |
| `Access-Control-Allow-Headers` | `Authorization, Content-Type, Depth, Destination, Overwrite, If-Match, If-None-Match, OCS-APIRequest, Accept` |
| `Access-Control-Expose-Headers` | `ETag, OC-ETag, Content-Length, Last-Modified` (without it the app cannot see `ETag`, which it needs to write safely) |
| `Access-Control-Max-Age` | `3600` (the browser asks again at most once an hour) |
| `Access-Control-Allow-Credentials` | not sent: the app sends the password itself (`Authorization`), never Nextcloud's cookies |

Where it applies:

- `/remote.php/dav/…`: your TrianguLair folder (WebDAV);
- `/ocs/v2.php/…`, `/index.php/login/v2…`: the account check, the automatic share link and "Sign in
  with Nextcloud" in the storage settings (without them, fill in the app password and share link by
  hand);
- `/public.php/dav/…`: your **public share link**, through which friends read your encrypted files.
  Readable from **any** address (`Access-Control-Allow-Origin: *`, read only: `GET` and `HEAD`), so
  that friends who use the web app, on any server, can read it. Everything there is encrypted.
  **With the TrianguLair Nextcloud app installed, leave this part out** (the two `+public` blocks
  below): the app sends these headers itself, for the TrianguLair link only
  ([nextcloud-app.md](nextcloud-app.md#cors-for-friends)), and a second rule would duplicate them.

### 3.1 Add the rule

YunoHost includes every `.conf` file of `/etc/nginx/conf.d/<domain>.d/` in that domain's server
block. YunoHost and app upgrades do not touch files they did not create there, so the rule stays
through upgrades (YunoHost's own files and Nextcloud's `nextcloud.conf` in the same folder are
rewritten; leave them alone).

On server A, as root:

```sh
nano /etc/nginx/conf.d/cloud.example.org.d/triangulair-cors.conf
```

Paste this, and change the address on the first `set` line to your web app's:

```nginx
# TrianguLair web app -> this Nextcloud: CORS. See docs/self-host-web.md in TrianguLair.
# The web app's address, exactly as in the browser's address bar (scheme + host, no path):
set $tl_app_origin "https://triangulair.example.org";

set $tl_cors "";
if ($http_origin = $tl_app_origin) {
    set $tl_cors "app";
}
# The owner's WebDAV folder, the account check and share link (OCS), the browser login (Login Flow v2).
if ($uri ~ "^/(remote\.php/dav|ocs/v[12]\.php|index\.php/login/v2|login/v2)(/|$)") {
    set $tl_cors "${tl_cors}+owner";
}
# Public share links (friends read the owner's encrypted files): readable from any web page.
if ($uri ~ "^/public\.php/dav/") {
    set $tl_cors "${tl_cors}+public";
}

set $tl_allow_origin "";
set $tl_allow_methods "";
set $tl_allow_headers "";
set $tl_expose "";
set $tl_max_age "";
if ($tl_cors = "app+owner") {
    set $tl_allow_origin $http_origin;
    set $tl_allow_methods "GET, HEAD, PUT, DELETE, PROPFIND, MKCOL, MOVE, COPY, POST, OPTIONS";
    set $tl_allow_headers "Authorization, Content-Type, Depth, Destination, Overwrite, If-Match, If-None-Match, OCS-APIRequest, Accept";
    set $tl_expose "ETag, OC-ETag, Content-Length, Last-Modified";
    set $tl_max_age "3600";
}
if ($tl_cors ~ "\+public$") {
    set $tl_allow_origin "*";
    set $tl_allow_methods "GET, HEAD, OPTIONS";
    set $tl_expose "ETag, Content-Length, Last-Modified";
    set $tl_max_age "3600";
}

# Preflight (OPTIONS) from the app: answered here, before Nextcloud, which would answer 401.
set $tl_preflight "${tl_cors}:${request_method}";
if ($tl_preflight = "app+owner:OPTIONS") {
    return 204;
}
if ($tl_preflight ~ "\+public:OPTIONS$") {
    return 204;
}

# Empty values add nothing: every other request is left as it was.
more_set_headers "Access-Control-Allow-Origin: $tl_allow_origin";
more_set_headers "Access-Control-Allow-Methods: $tl_allow_methods";
more_set_headers "Access-Control-Allow-Headers: $tl_allow_headers";
more_set_headers "Access-Control-Expose-Headers: $tl_expose";
more_set_headers "Access-Control-Max-Age: $tl_max_age";
```

Then check the configuration and reload nginx:

```sh
nginx -t && systemctl reload nginx
```

If `nginx -t` reports an error, fix or remove the file before reloading: nginx keeps running with
the previous configuration until then.

Notes:

- `more_set_headers` (rather than nginx's `add_header`) is what YunoHost's own configuration uses.
  It adds the headers to every answer, errors included, and they are not lost in Nextcloud's own
  `location` blocks.
- **Nextcloud under a sub-path** (`https://cloud.example.org/nextcloud/`): put the sub-path in both
  `$uri` lines, e.g. `"^/nextcloud/(remote\.php/dav|ocs/v[12]\.php|index\.php/login/v2|login/v2)(/|$)"`
  and `"^/nextcloud/public\.php/dav/"`.
- **Several addresses** of the web app (say, also a test one): copy the first `if` block with the
  other address, each setting `$tl_cors "app"`.
- Not on YunoHost: the same lines work in any nginx `server { }` block that has the
  [headers-more](https://github.com/openresty/headers-more-nginx-module) module (Debian and Ubuntu:
  `libnginx-mod-http-headers-more-filter`). For Apache, the app's storage test shows a snippet.

### 3.2 Check it

From any computer, ask like the browser does (replace both addresses and `alice` with your
Nextcloud user name):

```sh
curl -si -X OPTIONS 'https://cloud.example.org/remote.php/dav/files/alice/TrianguLair/' \
  -H 'Origin: https://triangulair.example.org' \
  -H 'Access-Control-Request-Method: PROPFIND' \
  -H 'Access-Control-Request-Headers: authorization,depth,if-match'
```

Expected: `HTTP/2 204` (not `401`), with these lines among the headers:

```text
access-control-allow-origin: https://triangulair.example.org
access-control-allow-methods: GET, HEAD, PUT, DELETE, PROPFIND, MKCOL, MOVE, COPY, POST, OPTIONS
access-control-allow-headers: Authorization, Content-Type, Depth, Destination, Overwrite, If-Match, If-None-Match, OCS-APIRequest, Accept
access-control-expose-headers: ETag, OC-ETag, Content-Length, Last-Modified
access-control-max-age: 3600
```

A real request, with your Nextcloud user name and an **app password** (Nextcloud › Settings ›
Security › Devices & sessions):

```sh
curl -si -X PROPFIND 'https://cloud.example.org/remote.php/dav/files/alice/' \
  -u 'alice:app-password' -H 'Depth: 0' -H 'Origin: https://triangulair.example.org' | head -20
```

Expected: `HTTP/2 207` with the same `access-control-allow-origin` line. With another `Origin` (try
`https://example.net`), no `access-control-…` line at all: other sites still cannot use your
Nextcloud.

Your public share link (the part after `/s/` in `https://cloud.example.org/s/AbCdEf…`), as a friend's
web app would read it:

```sh
curl -sI 'https://cloud.example.org/public.php/dav/files/AbCdEf/' -H 'Origin: https://example.net'
```

Expected: `access-control-allow-origin: *` and `access-control-expose-headers: ETag, …` (the status
itself may be `200`, `207`, `404` or `405`, depending on what is in the folder).

Then in the web app: Settings › Storage › Storage settings, connect your Nextcloud, and run the
**connection test**: every step should be green. A step that says "it does not allow the web
version's address (CORS)" means the rule does not apply yet: check the address in `$tl_app_origin`
(scheme, no trailing `/`) and that nginx was reloaded.

## 4. Friends' storages

The app reads each friend's places from **their** storage, at the read address they gave (for
Nextcloud, their public share link). The phone apps can read any address; the **web app** can only
read storages that allow it:

- a friend on **Nextcloud** adds the same rule on their server. They need only the "public" part if
  they use the phone apps themselves, but the whole file does no harm (with `$tl_app_origin` set to
  the address of the web app *they* use, if any);
- a friend on **S3** adds the bucket CORS rules that the app's storage test shows (`GET`, `HEAD` from
  `*`, `ETag` exposed);
- a friend on a **plain HTTPS** folder (static hosting) needs `Access-Control-Allow-Origin: *` and
  `Access-Control-Expose-Headers: ETag` on it.

Until they do, their places do not load in the web app: Settings › Sync status shows "Their storage
could not be reached yet" for them, with a hint about this, while the same friend's places load fine
in the phone apps.

### Public lists (uMap and other websites)

Each **public** list is published as its own plain GeoJSON file, `public/<name>.geojson`, in the
folder of your read address (since 0.9.0-beta.49; `<name>` is 43 characters derived from the list,
so the file of one list cannot be found from another's). The file holds that list only, without
your name unless you switch on "Show my first name" for it. `public/lists.geojson` is the index of
these files (hashes only). With a Nextcloud share link as read address, the app reads a list at
`https://cloud.example.org/public.php/dav/files/<token>/public/<name>.geojson` (Nextcloud 29 and
later serve this address **without a password** when the share link has none); the share screen
shows each list's own address. The CORS rule below covers the whole `public/` path. Three kinds of
readers:

- **The public page** (share screen › *Public page*, the first choice):
  `https://<your web app>/v#<file>`, a read-only page of this web app that shows the list of the
  file on the app's own map, with your pins, a card per place (tags if you publish their names,
  public comment, Directions) and "Get TrianguLair". Anyone can open it in a browser, without the
  app or an account; it creates nothing in their browser (no identity, no database). The file's
  address is after the `#` (base64url), so it never reaches the web app's server or its logs. The
  **visitor's browser** reads the file, anonymously (no password, no cookie, no referrer): the
  storage must allow the web app's address, or `*`, on the public path (CORS, below). The page
  says what is wrong otherwise (no file, a password, a login page, CORS). It is not for search
  engines (`noindex`) and measures nothing. The page is part of the web app: host the web app
  (sections 1–3) for it to exist; the phone apps build the link with the address of Settings ›
  Friends.
- **"View on uMap"** opens `https://umap.openstreetmap.fr/<lang>/map/new/?dataUrl=<file>&dataFormat=geojson`.
  uMap does **not** read `dataUrl` from the browser: it hands it to its own server (its
  *ajax proxy*, `/ajax-proxy/<ttl>/?url=<file>`), which downloads the file and keeps it for about
  5 minutes. So **no CORS rule is needed for this link**. What it needs: the file answers `200` to
  anyone (no password on the share link, no YunoHost login page), at an address on the Internet
  (uMap's server refuses `localhost`, private IP addresses and names it cannot resolve), within
  10 seconds and under 25 MB.
  Since uMap 3.8.0 this link can fail with *Cannot load remote data*: uMap calls its proxy without
  the cache time (`/ajax-proxy//?url=…`, a uMap bug). Do it by hand meanwhile (below).
- **Pages that read the file from the browser**: the public page above, uMap's own *Import data ›
  Copy into the layer*, other map websites (geojson.io…), and friends who use the web version of
  TrianguLair at another address. Those need `Access-Control-Allow-Origin: *` on the file (or, for
  the public page alone, your web app's address).

On the share screen of a public list, **Check the file** reads it like a stranger would (no
password) and says which of these work. In the phone apps it also says whether other websites may
read it (CORS); a browser hides that answer from web pages, so the web version cannot tell.

**If you used the file of [section 3](#3-server-a-let-the-web-app-talk-to-nextcloud-cors)**, you
already have this: its "public" part sends `*` for `/public.php/dav/`. **If you wrote your own
rule** that allows only your web app's address on `/public.php/dav/`, other websites are refused.
Allowing every website there is safe: it is read-only (`GET`, `HEAD`, `OPTIONS`), it carries no
password and no cookie, and what it serves is public anyway. Create
`/etc/nginx/conf.d/cloud.example.org.d/triangulair-public-cors.conf`:

```nginx
# Public share links of this Nextcloud (public.php/dav): readable from any web page, read-only.
# For TrianguLair's public lists in uMap and other websites. See docs/self-host-web.md in TrianguLair.
set $tl_pub "";
if ($uri ~ "^/public\.php/dav/") {
    set $tl_pub "yes";
}
set $tl_pub_origin "";
set $tl_pub_methods "";
set $tl_pub_expose "";
set $tl_pub_max_age "";
if ($tl_pub = "yes") {
    set $tl_pub_origin "*";
    set $tl_pub_methods "GET, HEAD, OPTIONS";
    set $tl_pub_expose "ETag, Content-Length, Last-Modified";
    set $tl_pub_max_age "3600";
}
# Preflight (OPTIONS): answered here, before Nextcloud.
set $tl_pub_preflight "${tl_pub}:${request_method}";
if ($tl_pub_preflight = "yes:OPTIONS") {
    return 204;
}
# Empty values add nothing: every other address is left as it was.
more_set_headers "Access-Control-Allow-Origin: $tl_pub_origin";
more_set_headers "Access-Control-Allow-Methods: $tl_pub_methods";
more_set_headers "Access-Control-Expose-Headers: $tl_pub_expose";
more_set_headers "Access-Control-Max-Age: $tl_pub_max_age";
```

and take `/public.php/dav/` out of your own rule (two rules setting the same header: the one
nginx reads last wins). Then `nginx -t && systemctl reload nginx`. Nextcloud under a sub-path: put
it in the `$uri` line, e.g. `"^/nextcloud/public\.php/dav/"`.

Check it from any computer, without a password (replace `AbCdEf` with your share's token):

```sh
curl -s -o /dev/null -D - -H 'Origin: https://example.net' \
  'https://cloud.example.org/public.php/dav/files/AbCdEf/public/lists.geojson'
```

Expected: `HTTP/2 200` and `access-control-allow-origin: *`. Instead:

- `401`: the share link has a password; make a link without one for the read address.
- `302` to a YunoHost login page (`…/yunohost/sso/`), or an HTML page: YunoHost asks visitors to
  log in before Nextcloud. Share links then work only for YunoHost users. In the webadmin › Users ›
  Manage groups and permissions, give **Visitors** Nextcloud's main permission (Nextcloud still
  shows its own login page everywhere except share links).
- `404`: no public list was published yet, or the read address is not the TrianguLair folder.

If uMap still says *Cannot load remote data* while the check is fine: on uMap, *Create a map*, then
*Import data*, paste the file's address, format *GeoJSON*, and choose *Link to the layer as remote
data*; in the layer's settings › *Remote data*, turn on *Proxy request* (uMap's server reads it, so
no CORS rule is needed, and the map follows the file when it changes).

### Optional: my own Ollama server for translation

Settings › Translation can use an [Ollama](https://ollama.com) server of yours (for example a Mac mini at home with
a small model such as `llama3.2:3b` or `gemma3:4b`) to suggest translations of your comments, to translate the
comments you read (when "Translate comments automatically" is on and the browser cannot translate on the device),
and, if you turn it on for that device, to translate your own comments in the background. Comments are sent to that
address and nowhere else; the address stays on that device. The browser calls Ollama directly, so:

- Ollama must allow the web app's origin. On macOS: `launchctl setenv OLLAMA_ORIGINS "https://app.example.org"`, then
  restart Ollama (on Linux, `Environment="OLLAMA_ORIGINS=https://app.example.org"` in its systemd unit). To reach it
  from other devices, also `OLLAMA_HOST=0.0.0.0`.
- A web app served over https can only call an https address (browsers block "mixed content"). Chrome and Firefox
  make an exception for `http://localhost` and `http://127.0.0.1`; **Safari does not** (on a Mac, and every browser
  on an iPhone or iPad): the app then says so. Use Chrome or Firefox on that computer, or put a local https proxy in
  front of Ollama (below). For other devices of your network, put Ollama behind https, for example a reverse proxy
  with a certificate on your network.
- Test it with **Test** in Settings › Translation: it also says when the model is a "thinking" model (the app turns
  thinking off for translations, `think: false`, but such models stay slower). The app shows the time a suggestion
  takes, and suggests a lighter model after 15 seconds. Browsers with on-device translation (Chrome, Edge on desktop)
  need none of this for reading: they translate on the device.

#### Safari on a Mac: a local https proxy with Caddy

[Caddy](https://caddyserver.com) serves `https://localhost:11443` with a certificate of its own local authority and
forwards to Ollama:

```sh
brew install caddy
caddy reverse-proxy --from localhost:11443 --to localhost:11434
# in another terminal, once, while it runs: trust Caddy's local authority (asks for your password)
caddy trust
```

Then use `https://localhost:11443` as the Ollama address in Settings › Translation (and add the web app's origin to
`OLLAMA_ORIGINS` as above). To keep it running after a restart, write a Caddyfile and start it as a service:

```sh
cat > "$(brew --prefix)/etc/Caddyfile" <<'CADDY'
localhost:11443 {
	reverse_proxy localhost:11434
}
CADDY
brew services start caddy
```

(`caddy trust` is needed once per Mac; Safari then trusts the certificate.)

## 5. Install the app on a phone

### iPhone and iPad (Safari)

1. Open `https://triangulair.example.org/` in **Safari**.
2. Tap **Share** (the square with an arrow) › **Add to Home Screen** › **Add**. (Since iOS 16.4,
   Chrome and Edge on the iPhone offer the same in their Share menu.)
3. **Open TrianguLair from the Home Screen icon** and set it up there: create your identity, restore
   it with your 12 words, or add it as a new device of your identity. The Home Screen app has its
   **own storage, separate from Safari**: what you set up in a Safari tab is not in the Home Screen
   app, and the other way round.
4. Settings › *Storage in this browser* should say "Kept". Save your recovery kit if you have not
   yet.

### Android (Chrome, Edge, Samsung Internet, Firefox)

Open `https://triangulair.example.org/`, then the browser's menu › **Install app** (or **Add to Home
screen**). Chrome may also offer it in a banner. The app then has its own icon and window, and
appears in the list of apps. On Android, the TrianguLair APK (phone app) is usually the better
choice: it can open invitation links directly, and keeps its data in the system's protected storage.

### Computer

Chrome and Edge show an **Install** icon at the right of the address bar. Firefox and Safari on a
Mac use the site like a normal page (Safari 17+: File › Add to Dock).

## 6. Update to a new version

1. Download the new `TrianguLair-web-<version>-root.zip` (check it with `SHA256SUMS.txt`) and unzip it.
2. Upload its contents into `www/` again, replacing the files (SFTP: `put -r .` in `www`). You can
   delete the old `www/_expo/` folder first; leftover old files do no harm.
   For a clean switch, upload `index.html` and `sw.js` **last**.
3. That's all. The next time someone opens the app (or within an hour if it stays open), it
   downloads the new version in the background and shows **"A new version of TrianguLair is ready ·
   Reload"**. *Reload* saves and restarts on the new version; *Later* keeps the current one until
   the app is next closed and opened.

Your data is not touched by an update: it stays in each browser, and on your storage.

Nothing to change on server A, unless the release notes say so.

## 7. Other setups: a sub-path, or the same domain as Nextcloud

### The web app under a sub-path

Use `TrianguLair-web-<version>.zip` (built for `/triangulair/`) and install My webapp with **path**
`/triangulair`. The app is then at `https://<domain>/triangulair/`. For another sub-path, build it
yourself with `TL_WEB_BASE=/your-path` ([section 10](#10-building-it-yourself)).

### On the same domain as Nextcloud (no CORS)

If the web app is on the **same domain** as your Nextcloud, the browser sees one site and asks no
CORS question: section 3 is not needed for your own storage (friends' storages still need it).

- **Nextcloud at the root** (`https://cloud.example.org/`): install My webapp on
  `cloud.example.org` with path **`/triangulair`**, and upload the sub-path zip. YunoHost serves
  `/triangulair/` from My webapp and everything else from Nextcloud.
- **Nextcloud under a sub-path** (`https://cloud.example.org/nextcloud/`): the same, My webapp at
  `/triangulair` with the sub-path zip. (The root zip at `/` would also work, but a sub-path keeps
  the two apps clearly apart.)

The app's offline part only ever answers for its own folder (`/triangulair/`), so it never gets in
the way of Nextcloud.

**But think twice**: on one domain, every page of that domain can read the web app's data in the
browser, including your keys. A security hole in Nextcloud or in any Nextcloud app (a page that
runs a hostile script) would then reach TrianguLair's keys too. A separate (sub)domain, as in this
guide, keeps them apart; that is why it is the recommended setup.

## 8. Limits of the web app on an iPhone

- **Data lives in the Home Screen app.** Deleting the icon deletes the app's data (places, keys).
  Keep the recovery kit. A site used only in a Safari tab can lose its data after 7 days without a
  visit; the Home Screen app is exempt from that rule, and the app asks for persistent storage when it starts.
- **Links do not open the Home Screen app.** An invitation, device, list or community link opens
  Safari, which has a separate storage. Opened in Safari, such a link first shows "Already installed
  TrianguLair on your home screen?" with **Copy the link**; then open the app from the Home Screen:
  the map offers to paste the copied link (or Settings › **I have a link**). Links shared from the
  app carry a one-line reminder for iPhone recipients.
- **Sync only while the app is open.** iOS suspends web apps in the background: no sync, no
  notifications in the background. Changes made offline are sent the next time the app is opened
  online.
- **Less protection than the phone apps.** No Face ID / Keychain: the app lock uses a code of your
  own; the local database is not encrypted; keys are encrypted with a browser key that scripts of
  the same site could use. A dedicated domain (section 2) limits who those scripts can be.
- **Status bar.** iOS ignores `theme-color` for a Home Screen web app's status bar and reads
  `apple-mobile-web-app-status-bar-style` once, at launch. The build asks for `black-translucent`
  (white clock and battery, the page under them, `viewport-fit=cover`); the app paints that strip
  with its own background in the dark theme and a dark band in the light theme. A Home Screen
  icon added before this version keeps the old light bar until it is removed and added again.
  Some iOS 26 / 27 releases ignore the request ([WebKit bug 301994](https://bugs.webkit.org/show_bug.cgi?id=301994)):
  iOS draws its own frosted band over the top of the page and may end the page above the bottom
  of the screen. The page's background is the theme's from the first frame, so both areas take the
  theme's colour, not white; the frosted look itself is up to iOS (Settings › Accessibility ›
  Display & Text Size › Reduce Transparency makes it plain).
- **App Library.** iOS files Home Screen web apps under no App Store category; the manifest's
  `categories` (navigation, travel, lifestyle) is for stores and other platforms that read it.
- **No install button.** Safari never offers the installation itself: the user goes through Share ›
  Add to Home Screen.
- **Storage space** is limited by iOS (a share of the free disk space), shared by the database, the
  photo cache and the app's files (about 7 MB).
- **Updates** are applied when the app is opened, after "Reload"; iOS may keep an old version
  running in the background until the app is closed from the app switcher.
- **Camera, location, files**: each asks for permission inside the web app, and iOS may ask again
  more often than for a store app.

## 9. Troubleshooting

| What you see | What to check |
|---|---|
| A blank page, or "You need to enable JavaScript" | Wrong zip for the address (root vs sub-path): see [section 1](#1-which-file-to-download). The browser's console says which file it could not load. |
| No "Add to Home Screen" as an app / no install offer, the app does not open offline | The address must be `https://` with a valid certificate. The app files must be public ("Visitors" in My webapp's permissions). |
| The storage test says CORS | [Section 3.2](#32-check-it): run the `curl` checks; check `$tl_app_origin`; `nginx -t && systemctl reload nginx`. |
| A friend's places never load in the web app, but do on phones | Their storage needs the rule of [section 4](#4-friends-storages). |
| A public list does not show in uMap | Share screen › *Check the file*, and [Public lists](#public-lists-umap-and-other-websites): the file must answer `200` without a password or login page. |
| "Reload" never appears after an update | Close every tab or window of the app and open it again. Check that `sw.js` on the server is the new one (`curl -s https://triangulair.example.org/sw.js \| head -c 120` shows the version). |
| Settings › Storage in this browser says "Not guaranteed" | Install the app on the Home Screen (iPhone) or with *Install app* (Android, computer), open it from there, and tap *Ask the browser to keep my data*. |

## 10. Building it yourself

From a clone of the repository, in `apps/mobile` (Node.js 22):

```sh
npm ci --workspaces=false
npm run export:web:pwa                             # root of a domain: dist-web/
TL_WEB_BASE=/triangulair npm run export:web:pwa    # under /triangulair/: dist-web/
node scripts/check-pwa.mjs dist-web /triangulair   # optional: checks the manifest and service worker
```

Upload the contents of `dist-web/` as in section 2.3. `npm run export:web:pwa:fixtures` makes the
test build that the end-to-end tests use (`e2e/pwa.spec.ts`).

How it works: `expo export` builds the app (`TL_WEB_BASE` sets expo-router's base path), then
`scripts/pwa.mjs` writes `manifest.webmanifest`, the icons' and iOS tags into `index.html`, `sw.js`
(from `web/basemap-cache.js` and `web/service-worker.js`, with the list of the build's files, a
version derived from their contents and the base map hosts) and a copy of the app for every screen.
The service worker caches the app's own files, one cache per build (the previous one is deleted after
an update), and the base map in a cache of its own: the style, sprites, glyphs and tiles of
OpenFreeMap and the hosts of the build's `EXPO_PUBLIC_MAP_*` addresses, stale-while-revalidate
(refreshed in the background after a day), at most 80 MB (least recently used dropped first), entries
older than 30 days expire, and an access token in an address (`access-token`, `access_token`) is never
part of a cache key. It never stores what
the app fetches from storages, OpenStreetMap services, photos or a custom map style's host, and never
answers for addresses outside the app's folder.

## Move your data from a hosted space

A space hosted on someone else's Nextcloud ("Invite someone on my server", or an account request
accepted by its administrator) only holds **encrypted files**: the administrator sees their size,
never what is in them. Your keys are on your device and in your recovery kit. You can leave at any
time, with everything, to a storage of your own:

1. Get a storage of your own: a Nextcloud (yours, or an account at a provider), another WebDAV
   server or an S3 bucket. If you want the web app on your own server too, follow this guide from
   the start (the web app and the storage are independent: any TrianguLair app opens your data).
2. In TrianguLair: **Settings › Storage › Change storage**, connect the new storage and run its test.
3. The app then copies every encrypted file there, checks each copy, certifies the new address with
   your master key (your recovery kit: have it at hand), switches to it, and leaves a signed
   forwarding note at the old address so that friends follow you. Your friends, lists and community
   maps carry on; open invitations are cancelled (send new ones).

Photos of a hosted space were never on the server (they stay on your device), so there is nothing
to move for them. Once the move is done, you can ask the administrator to remove the old space.

