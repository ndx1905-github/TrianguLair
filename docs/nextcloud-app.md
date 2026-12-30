# TrianguLair as a Nextcloud app

The Nextcloud app (`nextcloud/` in this repository, app id `triangulair`) serves the TrianguLair web app from your
Nextcloud and wires it to it:

- **TrianguLair in the Nextcloud menu**: the app opens below the Nextcloud header and follows the light or dark
  theme chosen in Nextcloud.
- **Storage with nothing to set up**: your places are kept, encrypted on your devices, in a folder of your files
  (`TrianguLair` by default), written with your Nextcloud session. The app makes the folder's read-only public link,
  which your friends' apps read. You can choose another folder in **Nextcloud › Settings › TrianguLair**.
- **Add your phone with a QR code**: Settings › Devices › Add a device › My phone. The phone opens TrianguLair from
  your Nextcloud, gets **its own app password** with one tap ("Grant access"), and your computer confirms with the
  number shown on the phone.
- **Friends read your shared places from anywhere**: the app answers the CORS requests of friends' browsers for
  your TrianguLair folder's public link, so friends whose TrianguLair runs on another address can read it, with no
  server rule to add (see [CORS for friends](#cors-for-friends)).
- **In your language**: the settings page and messages follow your Nextcloud language (English and French for now),
  and the web app inside Nextcloud uses it too when its own language is "Automatic".
- **Open from any browser logged in to Nextcloud** (optional, see [Keys kept in Nextcloud](#keys-kept-in-nextcloud)):
  on by default for administrators, opt-in for other users, never for hosted guests; a memory-only session for public
  or shared computers.
- **A public address** for phones and friends: `https://cloud.example.org/index.php/apps/triangulair/web/` (with
  your Nextcloud's address). The links TrianguLair hands out (invitations, lists) use it.

Supported: **Nextcloud 28 to 35**, PHP 8.1 or later (CI installs it on 28 and on the latest release; `info.xml`
declares the next major too, 36, as the app store asks). Friends reading your shared places need **Nextcloud 29 or
later** (the anonymous WebDAV endpoint of public links, `public.php/dav`); on Nextcloud 28 the app works for your own
devices and says so in its settings.

## Install by hand

The app is not in the Nextcloud app store yet (see [App store readiness](#app-store-readiness)). Each GitHub Release has `TrianguLair-nextcloud-app-<version>.tar.gz` (unsigned for
now), one folder `triangulair`:

```sh
cd /var/www/nextcloud/custom_apps          # your server's apps folder for custom apps
sudo -u www-data tar xzf /tmp/TrianguLair-nextcloud-app-<version>.tar.gz
sudo -u www-data php ../occ app:enable triangulair
```

If the app's pages answer "Page not found" right after enabling it (seen on Nextcloud 35 with APCu), restart the
web server or PHP-FPM once: its memory cache still holds the routes from before.

To update, replace the folder with the new one, run `occ upgrade` if Nextcloud asks for it, then **restart PHP-FPM**
(or the web server running PHP): PHP's memory cache (OPcache, APCu) still holds the app's routes from before, so a
route added by the new version answers 404 until then (seen with `api/v1/translate/mine`). The release `latest-beta`
always holds the newest build under a fixed address, so an update script never changes:

```sh
cd /tmp && curl -fLO https://github.com/ndx1905-github/TrianguLair/releases/download/latest-beta/TrianguLair-nextcloud-app.tar.gz
cd /var/www/nextcloud/custom_apps && sudo rm -rf triangulair
sudo -u www-data tar xzf /tmp/TrianguLair-nextcloud-app.tar.gz
sudo -u www-data php ../occ upgrade
sudo systemctl restart php8.3-fpm          # your PHP version; or: sudo systemctl restart apache2
```

On **YunoHost**, Nextcloud has its own PHP-FPM pool; the PHP version is the one in the folder holding
`nextcloud.conf`:

```sh
ls /etc/php/*/fpm/pool.d/nextcloud.conf    # e.g. /etc/php/8.3/fpm/pool.d/nextcloud.conf → PHP 8.3
sudo systemctl restart php8.3-fpm
```
 Nextcloud's code
integrity check only covers its own apps and signed ones, so an unsigned archive shows no warning.

Build the archive from source (Node 22):

```sh
cd apps/mobile && npm ci --workspaces=false && npm run build:nextcloud   # → build/nextcloud/TrianguLair-nextcloud-app-<version>.tar.gz
```

### Remove

`occ app:remove triangulair` deletes the app and its settings (every user's folder choice and Ollama address, and
every key copy of "Keys kept in Nextcloud";
Nextcloud runs the app's uninstall step when it is disabled, too, so disabling it also resets them). Your
users' TrianguLair folders are their own files (encrypted) and are kept, with their public links: each user decides
what to delete. Phones' app passwords stay in Settings › Security › Devices & sessions until revoked. Hosted guests
(their tokens in the app's tables, their files in the owners' `TrianguLair/Guests/` folders) are kept too, so enabling
the app again gives them their storage back, unless you checked **Delete the guests' spaces when the app is disabled
or removed** (Administration › Sharing): then disabling or removing the app deletes them.

## Folder layout

Everything TrianguLair is in one visible folder of each user's files, so that a manual cleanup is clear:

```
TrianguLair/
├── My places/                  your places (encrypted): the ONLY folder under your public read link
└── Guests/
    └── <pseudo> (<short id>)/  one folder per hosted guest (their files, end-to-end encrypted)
```

- Names are in the user's language when the folders are made (« Mes lieux », « Invités ») and never renamed
  afterwards. You may rename or move them: the app finds every folder again by its file id (the data folder, its
  public link and drops follow it; each guest's folder is stored with the guest by file id).
- **Never share `TrianguLair/` itself nor `Guests/`**: they hold your guests' spaces. Only `My places` is shared, by
  TrianguLair, with a read-only link. A share on the parent or on `Guests/` is flagged in Nextcloud › Settings ›
  TrianguLair and in Invite someone on my server (« Ce dossier contient les espaces de vos invités : ne le partagez
  pas »), and the app's CORS and drop rules never accept them.
- **Upgrade**: on each user's first request after the upgrade (theirs, or one of their guests'), the former layout is
  migrated once, with one line in the Nextcloud log (« TrianguLair: folder layout for <user>: moved … »): the data
  folder is moved (WebDAV-style move, never copied: same file id, same public link, same drops; the devices find it by
  its file id) into `TrianguLair/My places/` — when the data folder was `TrianguLair` itself, it is first renamed
  `TrianguLair (moving)`, then a new `TrianguLair` is made and it goes inside; and each guest's
  `.triangulair-guests/<id>/` moves to `TrianguLair/Guests/<pseudo> (<short id>)/` (their token keeps working). Each
  step is one rename and the next run looks where the folders are now, so an interrupted migration finishes at the
  next request; a second run moves nothing. Nothing else in your files is moved.
- A phone connecting with Login Flow asks the app for the data folder first (never makes or shares the parent).
- **A guest folder deleted by hand**: the guest is marked « Espace supprimé » in Invite someone on my server (the
  credit it used goes back to who invited them), their app answers 410 `spaceDeleted` and shows « Votre espace a été
  supprimé par l'hébergeur » with « Choisir un autre stockage » (their places are still on their device). The folder
  is never made again.

## What goes where (privacy)

Your places, notes, photos and lists are encrypted on your devices before they reach your Nextcloud: the server only
keeps encrypted files. (Exception: with [Keys kept in Nextcloud](#keys-kept-in-nextcloud) on, the server also keeps a copy
of that user's keys and could open their files.) Your friends' apps read them anonymously through the folder's read-only public link and can
only open what you chose to show each of them.

To show the map and find places, **the browser calls these services directly** (they see the device's IP address and
the area or the words searched, never your places):

| Service | Host | For |
|---|---|---|
| OpenFreeMap | `tiles.openfreemap.org` | the base map (style, tiles, fonts) |
| Overpass | `overpass-api.de` and its public mirrors `overpass.private.coffee`, `ovp.dresel.systems` | place data around you |
| Photon | `photon.komoot.io` | search |
| Nominatim, OpenStreetMap | `nominatim.openstreetmap.org`, `api.openstreetmap.org`, `www.openstreetmap.org` | search, place details, map notes |
| Wikimedia | `commons.wikimedia.org`, `upload.wikimedia.org`, `www.wikidata.org` | photos of places |
| This Nextcloud's translation (Assistant), else your Ollama server | run or called by **this server** (see [Translations of comments](#translations-of-comments)) | the comments you translate, and, if you allow it, the comments of yours that your friends translate |
| An Ollama server your browser calls (Advanced) | yours, only if you set one in the app | the comments you ask to translate |
| Your browser's push service (Google, Mozilla, Apple, Microsoft) | called by **this server**, only if you turn on notifications on the installed web app | an empty message that wakes it when there is something to moderate (see [Notifications](#notifications)) |

Your friends' storages (another Nextcloud, any WebDAV or S3 host) are read from wherever they are.

### Content Security Policy

The web app's pages and files are sent with a policy of their own: scripts from your server only (with
`'wasm-unsafe-eval'` for WebAssembly: the encryption library and the local database; never `'unsafe-eval'`: the
build checks that the bundle needs no `eval`), workers from your server and `blob:`, framing by your server only, and
connections and images to your server, the services above and, by default, any `https:` address, since friends'
storages and a custom map style can be anywhere. An administrator can change that:

```sh
# Only your server and the services above (friends on other servers can then no longer be read):
occ config:app:set triangulair csp_any_https --value=no
# More addresses for everyone (an Ollama server shared by your users, a map style host):
occ config:app:set triangulair csp_extra_hosts --value="https://ollama.example.org"
```

An Ollama server a user's browser calls directly (TrianguLair › Settings › Translation › Advanced) is added to that
user's policy by the app itself when it is served by this Nextcloud (`ollama_url`, `PUT api/v1/settings`).

## CORS for friends

Friends' apps read your folder's public link anonymously over public WebDAV,
`https://cloud.example.org/public.php/dav/files/<token>/…` (Nextcloud 29 and later). When their TrianguLair runs on
another address (another Nextcloud, a self-hosted web app), their browser only lets it read the answers if your
server sends CORS headers. The app sends them itself (`lib/Dav/FriendsCorsPlugin.php`):

- **only for the links the app made for a TrianguLair folder**: the folder's current read-only, password-less link,
  or a link the app handed out for a previous folder (friends keep the old address until your app publishes the new
  one). A TrianguLair folder is the one this app's setting names, or any folder holding the app's own files at its
  top (`index.json`, `vault.bin`): the app's storage settings may name another folder (settings typed as WebDAV, a
  folder chosen on a phone). Any other public link of your Nextcloud gets no CORS header;
- **only for reading**: `GET`, `HEAD`, `PROPFIND` get `Access-Control-Allow-Origin: *` and
  `Access-Control-Expose-Headers: ETag, OC-ETag, Content-Length, Content-Range, Content-Type, Last-Modified,
  Accept-Ranges, DAV`; their preflight (`OPTIONS` asking for one of them) is answered `204` with
  `Access-Control-Allow-Methods: GET, HEAD, PROPFIND, OPTIONS`, `Access-Control-Allow-Headers: Depth, Range,
  If-None-Match, If-Modified-Since, Cache-Control, Pragma, Content-Type, X-Requested-With` (Safari sends the
  last two with a `cache: 'no-store'` read) and `Access-Control-Max-Age: 3600`. Writes
  (`PUT`, `DELETE`, `MOVE`…) and their preflight get no CORS header, so a browser refuses them from another origin;
- never `Access-Control-Allow-Credentials`: friends' apps send no password and no cookie (the reader uses plain
  `GET` and `HEAD`, without any header that needs a preflight). The folder holds only encrypted files.
- **one write, for suggestions through personal links** ([SPEC](SPEC.md), "Personal links and suggestions"): on a
  TrianguLair *file drop*, an upload-only (create permission only), unexpired public link of
  `<TrianguLair folder>/inbox/<link id>/` that the owner's app makes for each personal link of a list, guest inbox
  of a community map, invitation or device transfer (OCS Share API, `permissions=4`), `PUT` and its preflight get
  `Access-Control-Allow-Origin: *` (preflight: `Access-Control-Allow-Methods: PUT, OPTIONS`,
  `Access-Control-Allow-Headers: Content-Type, X-Requested-With, Authorization`). The page always sends
  `X-Requested-With: XMLHttpRequest`: Nextcloud's public WebDAV refuses every method but `GET` without it (401) when
  the administrator turned off "Allow users on this server to send shares to other servers" (Federated Cloud
  Sharing). Where the administrator enforces passwords on links, the owner's app gives the drop a random password
  (24 characters), published with the drop in its sealed feed or link, and the page sends it as Basic auth
  (`<share token>:<password>`), checked by Nextcloud; an enforced expiry date is asked within the maximum and
  pushed back by the owner's app before it comes. "Allow public uploads" off: no drop can be made, the owner's
  map screen says so. On Nextcloud 29 and 30 the preflight is answered after authentication, so a drop with a
  password takes uploads from the Nextcloud's own origin and the phone apps only.
  Only a file named like a suggestion (`<8 to 64 letters, digits, - or _>.tls`) directly in the inbox is accepted
  (else `403`), with a declared `Content-Length` of at most 8,192 bytes (else `413`), while the inbox holds fewer
  than 50 files (else `507`). Reads on a drop, any other method, an upload-only link of another folder (or of the
  TrianguLair folder itself), and `PUT` on the read link get no CORS header. Suggestions are sealed boxes to the
  owner's inbox key: the drop holds nothing anyone else can read. Revoking the personal link deletes the share.

How: a Sabre plugin added to Nextcloud's public WebDAV server. On Nextcloud 31 and later through
`OCP\BeforeSabrePubliclyLoadedEvent`, which `public.php/dav` dispatches before authentication, so the preflight is
answered there. On Nextcloud 29 and 30, `public.php/dav` does not dispatch that event (only the older
`public.php/webdav` does), so the plugin is added through `OCP\SabrePluginEvent`, which that server dispatches once
the link is authenticated; the preflight is then answered before Sabre's own `OPTIONS`. (A preflight is never
needed by the reader itself; on those versions it also requires the default "allow outgoing federated shares"
setting, as any non-`GET` anonymous request to `public.php/dav` does.) An app route serving the files was not needed.

**If you added a CORS rule for `/public.php/dav/` to your web server by hand** (earlier versions of this guide or of
[self-host-web.md](self-host-web.md)), remove it: with nginx's `add_header` the header would be sent twice, which
browsers reject, and the rule opened every public link, not only TrianguLair's. Keep the rules for
`/remote.php/dav/` and OCS if a standalone web app writes to this Nextcloud.

## Translations

The PHP side (settings page, messages, the page inside Nextcloud) uses Nextcloud's translation system:
`$l->t('…')` in `lib/` and `templates/`, translations in `l10n/<lang>.json` (and `l10n/<lang>.js`, the same in
Nextcloud's script format). English is the source language; French is in `l10n/fr.*`. `npm run build:nextcloud`
fails if a translated string has no French translation or if the two files differ. The app store listing (name,
summary, description) has an English and a French version in `appinfo/info.xml` (`lang="fr"`).

The web app inside Nextcloud uses the user's Nextcloud language (the `lang` of the Nextcloud page around it) when its
own language is "Automatic", before the browser's languages; a language the web app does not have falls back to
those.

## Translations of comments

TrianguLair translates the comments a user reads, and, if the user allows it, lets their friends translate that
user's comments, **through this server**, from one source chosen automatically in this order:

1. **This Nextcloud's own translation**, when an administrator set one up (the Assistant):
   - Nextcloud 30 and later: Task Processing's "Translate" task (`core:text2text:translate`), from any provider (the
     Assistant with integration_openai pointing to OpenAI, LocalAI or an Ollama server, llm2, translate2…), counted
     only when Nextcloud names the provider that would run it. Input `{input, origin_language, target_language}` with
     the provider's language codes (`detect_language` when the source is unknown), app `triangulair`, the user,
     custom id `triangulair-translate`. Run at once (`runTask`) when the provider is synchronous, else scheduled
     (`scheduleTask`) and polled until a worker or an ExApp answers, 30 seconds at most (90 for the test); a failed
     task's error message is the reason given when Ollama cannot take over; the task (it holds the text) is deleted
     once answered;
   - Nextcloud 28 and later: a translation provider (`OCP\Translation\ITranslationManager`: integration_deepl,
     integration_openai, translate…) that offers languages, also used on 30+ when Task Processing has no translation.
2. Else **the user's Ollama server**: Nextcloud › Settings › TrianguLair › Translations, "Ollama server (as seen from
   this server)" and model, with a Test button. Without an address there, the one the user's TrianguLair told the
   server (the Ollama its browser calls, often reachable from the server too over Tailscale); without a model, the
   first chat model the server lists. `think: false` and any `<think>…</think>` removed (thinking models such as
   qwen3), `keep_alive` 30 minutes, 55 seconds per translation, 120 seconds for the test (a model's first load).

If this Nextcloud's translation fails on a request (no provider picks the task up, « Failed to get a provider… », an
exception, a failed task), the Ollama server takes the request silently (an info line, not an error; which source
answered and why one was skipped are logged at info level too, never the text) and Nextcloud's
translation is left aside for 10 minutes; the Test button always tries it again and says which source answered. A
failure answers `{error, message, url?, model?, status?}`: no source configured, Ollama unreachable (with its address
as the server sees it), model not found, timeout, Ollama's HTTP status; the app and the settings page show that
reason (the fallback is an internal safety: the pages state one source).

**One source, shown as such.** Nextcloud › Settings › TrianguLair › Translations says « Translation: Nextcloud
Assistant (…) — works » with a Test button, and then shows no Ollama fields; without a working Assistant, it says
« Translation: your Ollama server (model) » with the Ollama fields folded under « Change the Ollama server », or
open (« Use another method: my Ollama server ») when none is set or the Assistant failed; a failed Test opens them.
TrianguLair › Settings › Translation does the same: « Traduction : <source> — fonctionne » and « Tester », the other
methods (this browser's translator, an Ollama server the browser calls) only under « Utiliser une autre méthode »,
offered when the source does not work, with « Réinitialiser » to go back to the automatic choice. The app's
automatic choice: this server when the app's storage is this Nextcloud (with an app password, from wherever the web
app is served) or when it is served by this Nextcloud and the user is logged in, unless it is known not to
translate; else (no Nextcloud) a browser-called Ollama server saved on the device; else the browser's built-in
translator. Settings of unused methods stay stored but are not shown or used.

**Translating the whole stock.** With « Traduire automatiquement les commentaires (français ↔ anglais) » (on by
default), the app translates in the background, through this route, every comment in French or English into the
other language: the user's own comments and tags (published with them), and the comments the user reads (kept in
the user's encrypted data, for all their devices). It counts against the user's own daily limit (`ownDaily`, 1,000
by default) and **stops at 80 % of it** (800 a day), so on-screen translations still work; it goes on the next UTC
day. A stock of 1,140 comments therefore takes two days with the default limit. To go faster, raise the user's limit
(at most 10,000): `PUT api/v1/translate/settings` with `{"ownDaily": 3000}`, logged in as that user (each user
sets their own; nothing to change for the others). A model on a small machine
translates a comment in a few seconds; the queue sends one at a time, 10 in a row, then pauses 20 seconds.

The user's route: `GET <webroot>/index.php/apps/triangulair/api/v1/translate/mine` → `{allowed, ready, source,
provider, model, daily, maxChars, usedToday}` (`source`: `nextcloud` or `ollama`; never the Ollama address), `POST`
the same with `{text, target, source?, detect?}` → `{text, via, lang?}` (`detect` without `source`: a comment in
another language than French and English that the app could not name; Task Processing gets `detect_language`, and
Ollama is asked for a strict JSON answer `{"lang", "text"}`, its code coming back as `lang`), with an app password (Basic, no cookies) or the browser's session
and its CSRF token. 401 when not logged in, 412 with a session cookie but no CSRF token, 403 when the administrator
turned translations off, 503 `notConfigured` with no source, 413 over the length limit (2,000 characters by
default), 429 over the user's own daily limit (1,000 by default, counted apart from the friends' quota; also 120
requests per minute), 502/503/504 when the source fails (`textOnly: true` when this Nextcloud's translation ran and
failed on that text only, or ran longer than 50 s: the app counts it against that comment, and this Nextcloud's
translation is not set aside for the next texts), 422 `languageNotOffered` when its translation does not offer the
language (or cannot detect it) and no Ollama is set. **No text is stored or logged.** CORS: any origin, no
credentials (the web app served elsewhere with an app password, also « WebDAV » storage settings: the server is the
part of the address before `/remote.php`); `OPTIONS` answers the preflight without login (allows `Authorization`,
`Content-Type`, `OCS-APIRequest`, `X-Requested-With`, `Cache-Control`, `Pragma`; `GET, POST, OPTIONS`), and
Nextcloud's own refusals before the route (401 for a wrong app password, its rate limit's 429, a throttle) carry
`Access-Control-Allow-Origin: *` too (`lib/Middleware/HostedCorsMiddleware.php`; a wrong app password is refused
by Nextcloud before any app runs: `lib/Listener/LoginFailedCorsListener.php` adds the header on Nextcloud's login
failure event, on these routes only). Limits can be
changed with `PUT api/v1/translate/settings` (`ownDaily`, `daily`, `maxChars`).

What Nextcloud offers: Nextcloud 28 and 29 have only translation providers (`ITranslationManager`); Nextcloud 30 and
later add Task Processing, where most current AI integrations (the Assistant's) register their translation.

### Ollama on another machine over Tailscale or Headscale

Ollama may run on another computer (a Mac mini at home) that the Nextcloud server reaches over a Tailscale or
Headscale network; your devices then need no access to that network.

1. On the Ollama computer, make Ollama listen on every interface, not only `127.0.0.1`: `OLLAMA_HOST=0.0.0.0`
   (macOS app: `launchctl setenv OLLAMA_HOST 0.0.0.0`, then restart Ollama; Linux service: `Environment=
   "OLLAMA_HOST=0.0.0.0"` in `systemctl edit ollama`). Let only the tailnet reach port 11434 (firewall, Tailscale
   ACLs).
2. From the Nextcloud server (in its container, if it runs in one), check that it answers:

   ```sh
   curl http://100.101.102.103:11434/api/tags
   curl -g 'http://[fd7a:115c:a1e0::1234]:11434/api/tags'   # IPv6: -g, the address between brackets
   curl http://mac-mini.tailnet-name.ts.net:11434/api/tags   # a MagicDNS name
   ```

3. Type that address in Nextcloud › Settings › TrianguLair, an IPv6 address between brackets
   (`http://[fd7a:115c:a1e0::1234]:11434`).

Tailscale and Headscale addresses (`100.64.0.0/10`, `fd7a:115c:a1e0::/48`) are private networks for the default
`private` policy below, and so are MagicDNS names that resolve only to them.

## Letting your friends translate your comments

Your friends' apps translate **the comments you wrote** with your Nextcloud's translation source (above: its
Assistant, else your Ollama server, which only your Nextcloud reaches, without exposing it to the internet).

1. Open TrianguLair on this Nextcloud: Settings › Translation › « My friends can use my translation to read my
   comments » (French « Mes amis peuvent utiliser ma traduction pour lire mes commentaires »): the **only** place
   for this choice (the Nextcloud settings page no longer has it). It works whatever the source (Assistant or
   Ollama). Turning it on sets sharing on in this server (`tshare_enabled`, through `PUT api/v1/translate/settings`)
   and asks it for a key (a random token, shown only to your app: the server keeps its SHA-256), kept with the
   endpoint in your recovery vault; your next publication puts both in an encrypted pack only your friends who see
   everything you share can open (not contacts restricted to some lists, never in lists, link-only lists or the
   public file). The friends' daily limit (200 by default) is the small field next to the switch.
2. Since your comments' French and English versions are now published with them (Translating the whole stock,
   above), your friends rarely need it: it serves friends who read in another language.
3. A friend's app, reading one of **your** comments in another language with no translator on its device, sends it
   to `POST <webroot>/index.php/apps/triangulair/translate` with the key (`X-TrianguLair-Token`, or
   `Authorization: Bearer`) and shows "Translated by <you>'s server". It never sends anyone else's comment there.

"Make a new key" in the app makes the old one stop working at once (friends get the new one with your next update);
turning the switch off revokes the key, turns sharing off on the server and removes the key from your next
publication. While a key is active, the Nextcloud settings page shows it with « Revoke the key » (a safety).

The route: `{text, target, source?}` → `{text}`. 401 without a valid key (wrong keys are throttled by Nextcloud's
brute-force protection), 403 when sharing is off, 413 over your length limit, 429 over your daily limit (and 60
requests per minute per address), 502/503/504 when the source fails. For Ollama, the server calls its `/api/chat` with
`stream: false`, `think: false` (retried without it for an Ollama that refuses the field), temperature 0 and a 45 s
timeout, and returns only the translated text. **No text is stored or logged**: only today's count. CORS: any origin,
no credentials (`OPTIONS` answers the preflight).

Which Ollama addresses users may set (checked when saved and at every call, after resolving the host name):

```sh
occ config:app:set triangulair translate_proxy --value=private   # default: loopback and private networks (with Tailscale's)
occ config:app:set triangulair translate_proxy --value=loopback  # this server only
occ config:app:set triangulair translate_proxy --value=any       # also public addresses
occ config:app:set triangulair translate_proxy --value=off       # disabled for everyone
```

Private networks: `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, the shared address space `100.64.0.0/10`
(carrier-grade NAT, Tailscale, Headscale) and IPv6 unique local addresses `fc00::/7` (Tailscale's
`fd7a:115c:a1e0::/48`); a host name only if every address it resolves to is loopback or private. Link-local addresses
(`169.254.0.0/16`, `fe80::/10`, cloud metadata) are always refused. With `private`, any user
can make the server send a JSON `POST` to `/api/chat` of a host on its private network: choose `loopback` or `off`
on a server whose users you do not trust with that.

## Phones

1. On the computer, in TrianguLair: **Settings › Devices › Add a device › My phone**. A QR code is shown for 15
   minutes.
2. Scan it with the phone's camera. TrianguLair opens on the phone, from your Nextcloud.
   - **iPhone**: a web app added to the Home Screen does not share its storage with Safari. The page first asks you
     to add TrianguLair to the Home Screen (Share › Add to Home Screen), then to open it from there: the Home Screen
     app opens on the same transfer and continues. ("Continue in Safari anyway" keeps it in Safari.)
3. Tap **Grant access**: your Nextcloud's page opens (log in if asked), tap **Grant access** there and come back.
   This is Nextcloud's Login Flow: the phone never sees your password and gets **an app password of its own**, named
   after the phone's browser. No server address or user name to type.
4. The phone shows a 12-digit number. On the computer, type its **last 4 digits** and confirm. Only then does the
   phone get your keys (the same transfer as "Link + code", end-to-end encrypted, the storage only sees an opaque
   file for 15 minutes at most).

**To revoke a phone**, delete its app password in **Nextcloud › Settings › Security › Devices & sessions**: it can no
longer write to your folder. To also stop it from reading what it already has, declare it lost in TrianguLair
(Settings › Devices), which changes your keys.

## This computer

In the page inside Nextcloud, **Settings › Storage › Open full screen on this computer** (also under Settings ›
Devices › Add a device › My phone) opens TrianguLair in its own tab, at the public route (same origin: same identity
and places as the page inside Nextcloud).

1. **Allow this computer**: Nextcloud's Login Flow opens in a new tab; tap **Grant access**. The computer gets **an
   app password of its own** (listed and revocable in Settings › Security › Devices & sessions) and from then on
   writes with it (Basic auth, without cookies), like a phone: it works without the Nextcloud page or session. The
   folder and the read address stay the same (no new certificate).
2. **Install as an app**: on Chrome and Edge, the browser's own install prompt; on Safari (macOS), File › Add to
   Dock; Firefox does not install web apps (bookmark or pin the tab). The manifest's `start_url` and `scope` are the
   web app's route (`/index.php/apps/triangulair/web/`), `display: standalone`, with 192 and 512 px icons; the
   service worker's scope is the same route.

## A device paired inside Nextcloud ("Reconnect your storage")

A computer that joins an existing account from the page inside Nextcloud ("I already have a device", then the
pairing with the phone) receives the keys and the storage settings of the account. If they hold no usable password
(the folder was set up with the Nextcloud session, or the password is refused), the map shows **Reconnect your
storage**. The storage form then offers first **Use my Nextcloud account**: Nextcloud's Login Flow opens in this
browser, one click on **Grant access**, and this device gets an app password of its own. It keeps the folder and
read address the account already uses (received through the pairing); if the Nextcloud app's own folder setting
names another folder, the screen offers to point the setting at the account's folder, so that its automatic public
link is the right one. The user name and app password fields stay below as an advanced fallback.

The device that approved the pairing lists the new device at once (Settings › Devices, on every device), marked
**Paired — not connected to the storage yet** until the new device has synced once; it can be removed from there
like any device. My key is delivered by later publications only to devices that signed their own entry (a transfer
cancelled before the new device picked its package up hands it nothing).

**"HTTP 401" with a right app password on the Nextcloud origin.** On the Nextcloud origin the browser also holds
Nextcloud's session cookie (and, on YunoHost, the SSO cookie). A WebDAV request that carries it is authenticated by
the session, not by its `Authorization` header, and Nextcloud refuses every method but GET, HEAD and OPTIONS without
the session's CSRF token: `401 CSRF check not passed`, whatever the app password. Up to 0.9.0-beta.38 the app left
cookies out only for storage set up as "Nextcloud"; a folder of this same Nextcloud set up as plain "WebDAV" sent
them. Every request with an app password to the page's own origin is now sent without cookies (`credentials:
'omit'`). A refused login shows the user name and the exact address used (never the password), to tell a wrong
account id (login name vs user id, e.g. with LDAP) or folder at a glance. `nextcloud/tests/smoke.sh` checks both
cases on a real Nextcloud.

**Safari (macOS and iPhone) groups site data by domain.** Safari › Settings › Privacy › **Manage Website Data**
lists one entry per registrable domain: `cloud.example.org` and `example.org` (or every app of a YunoHost server on
subdomains of the same domain) are grouped under `example.org`. Removing that entry erases TrianguLair's data on
this device (keys, local copy) along with every other site of the domain, and so does "Remove All". Keep the 12
words, and remove the entry only to start this device over.

## Hosted guests

A Nextcloud user (the **owner**) can invite someone who has no storage: the guest uses TrianguLair with a space in the
owner's files, without a Nextcloud account and without ever seeing Nextcloud.

**Administrator** (Administration › Sharing › TrianguLair: hosted guests): **Allow users to host guests** (off by
default), the default space per guest (100 MB) and the largest a user may give (1 GB), the invitations with storage
per guest (3, "Hosted friend invitations" below), and whether disabling or
removing the app deletes the guests' spaces. Same settings with `occ config:app:set triangulair hosting_enabled
--value=yes`, `hosting_default_quota_mb`, `hosting_max_quota_mb`, `hosting_max_file_mb` (largest file, 32 MB),
`hosting_delete_on_uninstall`. Turning hosting off stops new invitations and the guests' writes; their files stay
readable, so they can move to another storage.

**Owner** (TrianguLair › Settings › Storage › **Invite someone on my server**):

- **Create the invitation**: a link `<web>/join#<token>` and its QR code. The token is random (43 characters),
  single use, valid 7 days, with an optional label; it travels after `#`, so no server log sees it, and only its
  SHA-256 hash is stored.
- **Guests**: label, space used, last activity, the space they get (quota), **Delete their space** (their token stops
  working and their files are deleted). Open invitations can be cancelled.
- Hosting someone does not make you friends: each side decides that separately.

**Guest**: the link opens the web app (the Nextcloud app's public route): "You are invited to use TrianguLair on this
server", a first name, **Accept**. The identity is made on the device, then the invitation is accepted and the space
becomes the storage without a question; the usual first-launch steps (app lock, location, import) follow. Later,
**Settings › Storage › Change storage** copies everything to another storage and switches (the usual move).

How the space works:

- Files: `<owner's files>/TrianguLair/Guests/<pseudo> (<short id>)/` ("Folder layout"), outside the owner's `My places` (the owner's app
  never counts, moves or publishes them, and they are not under the owner's public link); they count in the owner's
  Nextcloud quota.
- The guest's app writes through `index.php/apps/triangulair/hosted/<guestId>/files/<path>` (GET, HEAD, PUT, DELETE,
  and `…/list?prefix=`) with its token in `X-TrianguLair-Token` (never `Authorization`, which Nextcloud would try as
  a login). `If-Match` and `If-None-Match: *` are checked and the file written under a per-guest lock (atomic; a write waits up to
  20 s for it, then 503 `busy` with `Retry-After`; the guest's app also sends its writes one at a time), the
  quota is enforced (507), paths are plain segments (`[A-Za-z0-9._-]`, no `..`, at most 8 deep). The token is a
  random 43-character string, stored as a SHA-256 hash and compared in constant time.
- Friends read anonymously at `index.php/apps/triangulair/hosted/<guestId>/pub/` (GET and HEAD only), with
  `Access-Control-Allow-Origin: *` and no credentials, served as `application/octet-stream` attachments with
  `nosniff` (never rendered on your server's origin).
- Every hosted route answers any origin (the guest's app on another address than this Nextcloud, a friend's):
  preflights before the token is checked (the token header, `If-Match`, `If-None-Match`, `Content-Type`,
  `Cache-Control`, `Pragma`), `Access-Control-Allow-Origin: *` without credentials on every answer, also on the
  refusals Nextcloud makes itself before the route runs (rate limit, brute force throttle: lib/Middleware/
  HostedCorsMiddleware.php), so the app sees their status instead of a network failure. The browser's cookies are
  never used there.
- **Photos**: refused by the server when recognisable (an image, video or audio content type, file name or file
  signature: 415) and above the largest file size (413). Encrypted photos look like any other encrypted file, so the
  real guarantee is the guest's app: with this storage it never uploads photos (they stay on the device that took
  them and are not shared), and says so once.
- Rate limits for anonymous callers on every route, and Nextcloud's brute-force protection on a wrong token or
  invitation.
- End-to-end encryption is unchanged: the owner and the server see file names (opaque) and sizes, never content.

### Hosted friend invitations

A friend invitation can bring a space with it, so that a friend without storage is set up by accepting it: no
"No storage", no "Unverifiable", nothing to choose.

- **Who can**: an app whose storage is this Nextcloud (an account here, with an app password or the browser's session)
  while hosting is allowed; or a **hosted guest** while they have **invitations with storage** left (credits).
- **Add a friend** then shows one switch, **Host my guest on my Nextcloud** (« Héberger mon invité sur mon
  Nextcloud »), on by default and remembered on that device. With it, the app asks this server for a single-use
  invitation (`POST index.php/apps/triangulair/api/v1/hosting/friend` for an account, `POST
  …/hosted/<guestId>/invite` for a guest; `GET` on the same routes says whether it can and how many credits are left)
  and publishes it next to its index, at `invites/<invitation id>.host.bin`, sealed (`crypto_box_seal`) to the
  friend invitation's key: only a holder of the link opens it. The link itself is unchanged (still under 200
  characters). Turning the switch off, or cancelling the invitation, removes the file and gives the token back.
- **Pre-accepted, one step** (SPEC "Pre-accepted links"): such a link is accepted in advance. « Lien à usage
  unique », and an optional « Son prénom » prefilled on the friend's screen (in the sealed host file, with `pre`).
- **The friend**: one screen, their first name and « Continuer », which also redeems it (`POST …/api/v1/join/accept`,
  with their first name as the space's label) when they have no storage: their space is made and connected without a
  question, their app publishes at once (their places are shared back) and publishes its answer in that new space
  (`answers/<invitation id>.bin`, sealed to the invitation key, with a proof of the link secret); then the map. The
  recovery kit is asked later (Settings, What's new, then the map once they have a place: a guest's keys are never on
  the server), and the import offer never shows. A token already redeemed answers `404 usedInvite` (join/info and
  join/accept), so the screen says « Ce lien a déjà été utilisé » before anything is made.
- **The inviter**: nothing to tap. At each sync their app asks who took the space (`…/hosting/friend/status` below,
  or for a guest `POST …/hosted/<guestId>/invite/status` with their token: the same answers, for the invitations they
  minted), reads the answer at that space's read address and accepts it by itself when its proof verifies and its
  certified address is that space; What's new says « {name} a rejoint grâce à votre lien », both sides read « Vérifié
  par le lien ». A friend who already has a storage gives it back (`POST …/api/v1/join/release`), so it does not
  count against anyone's credits. Every refusal (no credits left, expired, hosting off) leaves the ordinary invitation.
  The join routes answer CORS `*` without credentials: the friend's app may run on another address.
- **Credits** (anti-squat): each guest starts with **Invitations with storage per guest** (Administration › Sharing ›
  TrianguLair, `hosting_default_credits`, default 3; 0 none, -1 no limit). A guest cannot hold more open invitations
  than credits; each redeemed one consumes a credit of the guest who made it, in one conditional database update when
  it is redeemed (at 0 the redemption is refused: `403 noCredits`, and the friend chooses their own storage or asks for
  an account). At 0 credits the switch is replaced by « Votre invité devra choisir son propre stockage »; inviting
  still works.
- **The owner** (Invite someone on my server) sees who invited whom (a guest's guests under them, "Invited by …"),
  each guest's credits (**+1 invitation**, **None**, **No limit**), the space (quota: the default space per guest),
  **Suspend** (their token and their read address answer 403, their files stay; their open invitations cannot be
  redeemed) and **Delete their space** (their open invitations go too; the people they invited keep their spaces).
  All guests' spaces are in the owner's files and count in the owner's quota.
- **Friends I already have** (« Offrir un espace sur mon Nextcloud » on a friend's page, « À tous mes amis sans
  stockage » in Friends and in Invite someone on my server): the same single-use invitation, valid 30 days
  (`{"days":30}`; a guest uses their credits, same rules), published next to my index at `offers/<name>.bin`, sealed
  to that friend's sharing key; the name comes from our X25519 key agreement, so only the two of us know which file
  is whose. My friend's app reads it at my certified address after its sync passes. Without a storage it is applied by
  itself (the space becomes their storage, what is on the device is published there, the recovery kit reminder
  follows) and What's new says « {name} vous héberge sur son Nextcloud »; with a storage it is « À traiter » « {name}
  vous propose un espace sur son Nextcloud », **Accepter** (the usual change of storage: copied, verified, then
  switched) or **Ignorer** (the token is given back). Never moved without consent. An unused offer expires after 30
  days, which gives its credit back; my app takes the file down once it expired or the friend publishes.
- **Was my offer taken?** `POST /api/v1/hosting/friend/status` (`{"token":"…"}`, the offer's token; an app password
  or the browser's session with its CSRF token; CORS `*` without credentials, as `hosting/friend`) answers `open`
  (not redeemed, not expired), `redeemed` with `readUrl`, the read address of the space it made
  (`…/hosted/<id>/pub/`), or `unknown` (expired, given back, minted by someone else, or a guest since removed). Each
  guest keeps the hash of the invitation they redeemed (`invite_hash`, migration `Version000905`). My app then reads
  my friend's index there, verified for the identity I accepted, and records their address (their own app also tells
  me, through a drop: SPEC "A friend without storage gets one"); the friend's page says « Accepté ».
- **A guest's invitations, taken?** `POST …/hosted/<guestId>/invite/status` (`{"token":"…"}`, the guest's token in
  `X-TrianguLair-Token`, CORS `*`): `open`, `redeemed` with `readUrl`, or `unknown` (not one they minted, expired,
  given back, its space deleted). No new column (the guests' `parent_guest` and `invite_hash`).
- Upgrading adds three columns (migration `Version000903`): `parent_guest` on invitations and guests, `credits` and
  `suspended` on guests. Guests hosted before get 3 credits.

### Invitations carried into an iPhone's installed app

iOS gives a web app added to the Home Screen its own storage, apart from Safari's; links always open
in Safari. An invitation opened in Safari therefore only says to install first, and is carried into
the installed app (apps/mobile/src/install/handoff.ts, lib/Service/HandoffService.php):

- `POST api/v1/handoff` (public, 20 per 5 minutes per address, CORS `*`): `{"blob":"…"}`, the
  invitation link sealed in the browser with a random key (base64url, at most 2048 bytes); answers
  `{"id":…}` (40 characters). Kept one hour under the id's SHA-256 (table `triangulair_handoff`,
  migration `Version000906`), at most 500 at once.
- `POST api/v1/handoff/take` (public, brute-force protected): `{"id":"…"}` gives the sealed bytes
  once (deleted as they are given), else `404`.
- `GET web/invite.webmanifest?h=<id>&k=<key>`: the app's manifest with `start_url`
  `<web>/i?h=<id>&k=<key>`, so the Home Screen app starts on that invitation (the page's address is
  set to it too). The key is in that address: this server could open the invitation within the
  hour; its database alone cannot.
- Rows are deleted when taken, after an hour, and with the app (uninstall step).

### Account requests

A visitor of a public page served by this Nextcloud (a public list, a community map) can ask for a
hosted space without any account: "Get TrianguLair" offers "Install and keep my data where I want"
or "Ask for an account on this server" (lib/Service/AccountRequestService.php, src/hosted/requests.ts).

- Open only while hosting is allowed and an administrator registered a **requests key**: the first
  time an administrator opens "Invite someone on my server" with hosting allowed, their app makes an
  X25519 key pair, keeps the secret on that device and registers the public key
  (`PUT api/v1/hosting/requests/key`, administrators only).
- `GET api/v1/request/open` (public): whether requests are open, and the key. `POST api/v1/request`
  (public, 5 per hour per address): the request sealed in the browser (pseudonym, optional message,
  the visitor's ephemeral public key); the server answers a random id and a polling secret, and
  stores the sealed bytes, the id and the secret's SHA-256 only. At most 50 pending requests.
- `POST api/v1/request/status` (public, brute-force protected): `pending`, `refused`, or `answered`
  with the sealed answer. `POST api/v1/request/forget`: the visitor is done, the row goes.
- Administrators: `GET api/v1/hosting/requests` (pending, sealed), `POST api/v1/hosting/requests/{id}/answer`
  (the token of an invitation made with `POST api/v1/hosting/invites`, sealed to the visitor's
  ephemeral key), `DELETE api/v1/hosting/requests/{id}` (refused: the sealed content is deleted).
- Rows are deleted after 14 days, and with the app (uninstall step). Same origin only (the page is
  served by this server): no CORS headers.
- **From a community map** (0.9.0-beta.54): after sending a suggestion on a community map's public
  page (and on a suggestion waiting), the page offers "Create an account to keep your contributions
  and make your own lists", which opens the request form with the pseudonym filled in. The request
  names the map, inside the sealed bytes (the server does not see it). When the administrator is
  that map's creator or a moderator, the request's card has "Also accept as contributor of the map
  {name}", checked by default: the sealed answer then also carries an admission ticket (random; the
  administrator's app keeps only its hash, in their document), and the new account's join request,
  sent to the administrator's guest inbox with the ticket, is admitted without a second question.
  The server stores nothing new and no route changed (the answer stays under 700 characters).
- The request form and the invitation screen say: "Your data is not readable by the administrator:
  it is end-to-end encrypted. You can host TrianguLair yourself at any time and move your data
  there", with "How to do it" linking to docs/self-host-web.md ("Move your data from a hosted
  space": Settings › Storage › Change storage copies the encrypted files, certifies the new address
  and leaves a signed forwarding note).

## Notifications

When something lands that only the user's app can open, the Nextcloud app tells them, with nothing
to set up (lib/Service/ModerationNotifier.php, lib/Notification/Notifier.php):

- **What notifies**: a file accepted in one of the user's TrianguLair inboxes (`inbox/<id>/`, through
  its upload-only link: a suggestion without an account on a community map they created or moderate,
  a suggestion through a personal link, a friend's answer to an invitation), and, for the
  administrator who registered the requests key, a new [account request](#account-requests). A
  device transfer's drop (shared with the label `triangulair-quiet` by the app) notifies nobody. The
  user notified is the one who made the upload-only link (their app did). Up to 0.9.0-beta.57, a drop
  in a folder other than this app's setting was not recognised: a same-origin page or a phone could
  still upload to it (no CORS needed), but nobody was notified.
- **What it says**: « New content to moderate in TrianguLair » (French « Nouveau contenu à modérer
  dans TrianguLair »), with « Suggestions or answers waiting: N » or « Account requests waiting: N ».
  Nothing of the content (it is encrypted anyway). The server cannot tell a community map's inbox
  from a personal link's or an invitation's (the folders look the same), so it does not say which.
- **Coalesced**: one live notification per user and kind; later arrivals only raise its count (read
  when it is shown). A new alert at most every 10 minutes.
- **Link**: the standalone web app's What's new (« À traiter » at its top), or "Invite someone on my
  server" for account requests.
- **Each new alert also sends the Web Push** below (same event); the server records when it last did
  (user preference `push_sent_at`).
- **Cleared** when the app opens What's new (`DELETE api/v1/notify`, logged-in user), and for
  account requests when the administrator opens them or none is pending any more.
- It reaches the user through Nextcloud's bell, its desktop and phone apps and their push (the
  server's own push proxy setting), like any Nextcloud notification. Without the Notifications app
  (shipped with Nextcloud), nothing is shown.

**Web Push to the installed web app** (optional, one switch in TrianguLair › Settings › Account,
« Me prévenir quand il y a quelque chose à modérer », also offered once in What's new while something
waits; the browser's permission is asked on the tap; on iPhone and iPad only once TrianguLair is
added to the Home Screen) (lib/Service/WebPush.php, pure PHP with OpenSSL, no dependency):

- The push message is **empty**: the service worker shows a fixed text and opens What's new. So
  there is nothing to encrypt (no RFC 8291 payload); the push service (Google, Mozilla, Apple,
  Microsoft) learns only that this server woke this browser, and when.
- VAPID (RFC 8292): one P-256 key pair per server, made on first use (app value
  `vapid_private`); `GET api/v1/notify/push` gives its public key. `PUT` / `DELETE
  api/v1/notify/push` (`endpoint`) add or remove this browser; at most 5 per user, only HTTPS
  endpoints of those push services (this server never posts to another address); a subscription
  the service reports gone (404, 410) is deleted. Sent with each new alert (at most every 10
  minutes per kind), with a 5-second timeout.

Without a Nextcloud server (WebDAV, S3 storage, a hosted guest), no server can notify: the count to
handle shows in the app (the map's bell, « À traiter ») and on the installed app's icon
(`navigator.setAppBadge`, where the system supports it); Settings says so in one line.

**« Du nouveau chez un ami »** (friends' news, the app's « Me prévenir de ses nouveautés »; SPEC
"Notifications from friends"):

- For each friend I asked news from, my app makes one **ping drop**: an upload-only link of
  `inbox/<random id>/`, shared with the label `triangulair-ping`. Neither the folder nor the label
  names the friend. My app publishes that drop for that friend only (a pack sealed to them); their
  app uploads one small random file there after publishing something I can see, at most once every
  3 hours.
- An upload accepted in a ping drop notifies « Something new from a friend in TrianguLair »
  (« Du nouveau chez un ami dans TrianguLair »), « Open TrianguLair to see what is new. », linking to
  What's new; never « to moderate », and not counted with suggestions. **At most one alert per drop
  every 3 hours** (user preference `ping_at_<hash of the share token>`); one live notification per
  user; the Web Push above goes with each alert.
- **Cleared** when the app opens (`DELETE api/v1/notify/ping`); the app deletes the ping files at its
  sync passes, and deletes the link when the switch is turned off.
- **What the server learns**: that a file arrived in one of my ping drops, and when (so roughly when
  one of my friends published something); not who (one random folder per friend, no name), nor what.
  The push services learn when my browser was woken, as above. Hosted guests have no ping drops
  (their storage cannot make upload-only links).

Community maps have no such switch yet (What's new shows their news when the app opens).

## Keys kept in Nextcloud

TrianguLair can open from **any browser logged in to your Nextcloud**, without adding the device, without the 12
words and without installing the web app. For that, the app keeps a copy of your keys for your account on the server.
The trade-off is said once, in plain words, before or as it is on:

| Who | Default | What the app says |
|---|---|---|
| A Nextcloud **administrator** of this server | **on** | "Your keys are kept on your server. Someone who hacks this server or gets one of its backups could recover your decryption keys and access your places." With **Keep it on** / **Turn off**. |
| Another Nextcloud **user** | **off** | "The administrator of this server could recover your decryption keys and access your places." With **Turn on** / **No, thanks**. |
| A **hosted guest** (no Nextcloud account) | never | Their keys stay on their device. Right after accepting the invitation the app asks for the **recovery kit** ("Later" only after confirming), and a reminder stays on the map until it is saved: losing the device would lose everything. |

The switch is in **TrianguLair › Settings › Keys kept in Nextcloud**. Turning it off **deletes the server copy** at
once. A user who never chose follows the default above (administrators are detected with Nextcloud's own admin group,
`IGroupManager::isAdmin`).

**Opening in another browser.** A browser that has no TrianguLair identity, on your Nextcloud (the page inside
Nextcloud or the public route), logged in, with a copy kept for you, first asks **"Is this a public or shared
computer?"**:

- **No, it is my computer**: the app opens on your places, also kept in this browser like any device (faster,
  offline). Installing the web app stays optional.
- **Yes, public or shared**: a **memory-only session**. Nothing of yours is written to the browser (no IndexedDB
  database, no localStorage value, no service worker, no stored credentials: the storage is your folder with the
  Nextcloud session); your changes go straight to your storage. A band says so and offers **Log out**. The session
  ends with **Log out**, after **10 minutes** without activity, or when the tab closes (or the app is left): the page
  is left, which drops everything from memory, and you are logged out of Nextcloud too. The app warns that a
  compromised public computer could still see your data while TrianguLair is open.

Either way the browser becomes a new device of yours, with its own device keys and certificate (it shows in
Settings › Devices as "<browser> (Nextcloud)" or "Public computer (<date>)"; remove old ones there).

**How it works.**

- What is kept: your identity secret as the primary device keeps it (master seed and phrase-derived vault key, the
  equivalent of the 12 words), your owner id, your storage's certified read address and your sharing key's rotation,
  in a versioned payload. The browser **wraps** it with a random 256-bit key K (XChaCha20-Poly1305; the associated
  data binds the format, the Nextcloud account and the owner id), and sends the wrapped blob and K. The server keeps
  the blob in its own table (`oc_triangulair_keys`, one row per user, never in your files and never under a public
  link) and K **encrypted with the server's secret** (`ICrypto`, `secret` in `config.php`): a copy of the database
  alone does not open it; the server itself (or a full backup with `config.php`) does. That is the accepted
  trade-off.
- Routes (logged-in user only, their own copy only, session with its CSRF token or an app password; never public,
  never a hosted guest's token): `GET api/v1/keys` (state, no secret), `GET api/v1/keys/blob` (rate limited,
  brute-force protected), `PUT api/v1/keys`, `DELETE api/v1/keys`, `PUT api/v1/keys/settings` (`enabled`,
  `noticeSeen`). Answers are `Cache-Control: no-store`. Nothing is logged.
- When it is deposited: on a device that holds your master key (the primary device, or the 12 words typed once in
  Settings), the first time the app runs with it on; again after a key change on that device (a new sharing key, or
  an identity change after declaring the primary device lost); never over another identity's copy without asking.
  An older copy still opens your identity (the 12 words do not change with a key rotation): the browser reads your
  current sharing key from your storage, as a restore with the 12 words does.
- A deleted account, disabling or removing the app delete the copies.
- Passkeys (Sign in with my passkey, on a new browser): the same question "Is this a public or shared computer?"
  comes first (yes: the tab becomes a memory-only session and the screen reloads); on this Nextcloud, logged in, the
  read address is the folder's public link and the storage is that folder with the session (nothing to type).

## How it works

- **One archive for every Nextcloud.** The web app is exported once with a placeholder base path. The Nextcloud app
  serves every file through its public route, `<webroot>/index.php/apps/triangulair/web/…`, replacing the placeholder
  with that address on the fly, so the base path is decided at run time by the server: any webroot works (`/`,
  `/nextcloud`…). The form without `index.php` (pretty URLs) is redirected to the one with it, so a server always has
  one address. Content-hashed bundles are cached for a year; `index.html`, `sw.js` and the manifest are checked every
  time.
- **Service worker**: `sw.js` is served with `Service-Worker-Allowed` set to the web app's own path; it can never
  control another part of Nextcloud (Files, Notifications…).
- **Inside Nextcloud** the page shows the web app in a frame of the same origin. The web app asks the app's API
  (`/index.php/apps/triangulair/api/v1/config`) who is logged in and writes to
  `remote.php/dav/files/<user>/<folder>/` with the session and its CSRF token (`requesttoken`). Those storage settings
  hold no password and are never copied to your other devices.
- **On a phone** the web app writes with the phone's app password (Basic auth, without cookies).
- The first device (the browser where you started) keeps the master key; connecting the folder certifies its read
  address with it. A device without the master key connects the folder in Settings › Storage with the 12 words.
- **Keys kept in Nextcloud** (see above): the web app checks, before opening anything, whether this browser has an
  identity; if not and a key copy is kept for the logged-in user, it asks whether the computer is public, opens the
  copy and restores this browser as a new device.

## Checks

- `cd apps/mobile && npm run build:nextcloud`: builds the archive and checks it (no inline script, no `eval`, the
  placeholder base path everywhere, the service worker's file list).
- `bash nextcloud/tests/smoke.sh nextcloud:30-apache`: installs the built app in a real Nextcloud (Docker) and checks
  its routes (CSP, service worker scope, caching, config, public link read anonymously, CORS for friends: preflight
  and reads of the TrianguLair link from `https://friend.example.org`, none on another link or for writes; a
  personal link's file drop: preflight and `PUT` of a suggestion allowed, a too big or misnamed upload refused, no
  CORS for a `PUT` on another upload link or on the read link, the owner's upload test (`If-Match`: 412, nothing
  written, nobody notified, also on a drop with a password), outgoing
  federation off (a `PUT` without `X-Requested-With` refused, the page's accepted), a drop with a password (preflight
  allowing `Authorization`, Basic auth accepted, refused without it); with `TL_E2E_APP=apps/mobile` (CI), the flow of
  a suggestion without an account end to end with the app's code (`src/lists/guestDrop.nextcloud.test.ts`: the
  creator's guest inbox and drop made after a first attempt with no answer, the map published, a visitor's maximal
  suggestion uploaded through the drop and read by the creator; then federation off, enforced link password and
  expiry with the drop's share deleted and made again, public uploads off reported, and the OCS share made with the
  browser's session and its CSRF token); settings
  and their French translation, the installable app's manifest, hosted guests: invitation, single use, the guest's
  files with their token, conditional writes, quota, media refused, public read with CORS, revocation; the translation
  proxy for friends with a stub Ollama: no or wrong key 401, addresses refused, the key stored hashed, CORS preflight,
  translation, length and daily limits, rotation, sharing off, revocation, no text left on the server; the user's route:
  401 anonymously, an app password without cookies or the session with its CSRF token (412 without it), the friends'
  switch not needed, its own daily limit and count, length limit, the server's first model without one, the reason
  of a failure (model not found, Ollama unreachable with its address, no source at all), Tailscale addresses
  (`100.64.0.0/10`, `fd7a:…`) accepted, just outside `100.64.0.0/10` and link-local refused; this Nextcloud's own
  translation first (a test app's translation provider) for the user and friends, the settings page offering the
  Ollama as its fallback, the Ollama again once it is gone; on 30+, a scheduled Task Processing translate provider:
  run by a worker (a loop in the container that answers the next scheduled task), the task polled and its output used
  (also with `detect_language`); without the worker, Ollama after 30 s, then at once, the settings page showing the
  Ollama fields; a failed task's message as the reason when no Ollama is set; the test trying it again; no error from
  TrianguLair in `nextcloud.log`; no error line about an upload test in `nextcloud.log`; keys kept in
  Nextcloud: an administrator's default, the copy stored and read back by its owner only, its key stored encrypted,
  nothing in the user's files, malformed input refused, refused anonymously, with a guest's token or without the CSRF
  token, a user off by default and refused before opting in, off deleting the copy, a deleted account leaving none;
  removal leaving no copy; notifications: a drop notifies its owner once, a second arrival is coalesced, opening What's
  new clears it, a device transfer's drop notifies nobody, an account request notifies the key's administrator and is
  cleared when listed or none is pending; Web Push subscriptions: the VAPID key, an unknown push service refused). CI runs it on Nextcloud 28 and on the latest Nextcloud (job "nextcloud app
  (docker)", not a required check), after validating the built `info.xml` against the app store's schema
  (`xmllint`) and checking the archive's contents.
- `packages/storage/test/nextcloud-cors.test.ts`: the friend-side reader against those CORS answers, with a fetch that
  plays a browser's CORS rules.

## App store readiness

Done:

- `appinfo/info.xml`: name, summary and description in English and French, with a privacy section (the third-party
  services the browser calls and what they see); categories `social` and `organization`; website, bug tracker,
  repository and documentation links; author "TrianguLair contributors"; screenshots
  (`docs/screenshots/nextcloud-*.png`, from the fixture build with invented places, through raw.githubusercontent.com
  on `main`); validated against https://apps.nextcloud.com/schema/apps/info.xsd in CI.
- The archive: one top-level folder `triangulair`, no `.git`, no tests, no build scripts; `CHANGELOG.md` at its top
  (the app store shows the published version's section as release notes); `LICENSE`.
- Translations through Nextcloud's l10n system; Nextcloud 28 to 35 (`max-version` 36).

Left (by the maintainers, not in this repository):

1. **Certificate**: create a private key and a certificate signing request for the app id `triangulair` and submit it
   to https://github.com/nextcloud/app-certificate-requests (pull request); keep the key secret (a CI secret for
   signing releases).
2. **App store account**: log in at https://apps.nextcloud.com (GitHub login) and **register the app id**
   (`triangulair`) with the certificate and a signature of the app id.
3. **Sign and upload each release**: sign the app's code before archiving (`occ integrity:sign-app`, which writes
   `appinfo/signature.json`; Nextcloud checks it for apps from the store), sign the archive
   (`openssl dgst -sha512 -sign triangulair.key TrianguLair-nextcloud-app-<version>.tar.gz | openssl base64`), and give
   the store the release's download URL (the GitHub Release asset) with that signature, by hand or from the release
   workflow through the store's API.
