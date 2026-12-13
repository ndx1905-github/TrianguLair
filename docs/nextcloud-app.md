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
- **A public address** for phones and friends: `https://cloud.example.org/index.php/apps/triangulair/web/` (with
  your Nextcloud's address). The links TrianguLair hands out (invitations, lists) use it.

Supported: **Nextcloud 28 to 35**, PHP 8.1 or later (CI installs it on 28 and on the latest release; `info.xml`
declares the next major too, 36, as the app store asks). Friends reading your shared places need **Nextcloud 29 or
later** (the anonymous WebDAV endpoint of public links, `public.php/dav`); on Nextcloud 28 the app works for your own
devices and says so in its settings.

## Install by hand

The app is not in the Nextcloud app store yet. Each GitHub Release has `TrianguLair-nextcloud-app-<version>.tar.gz` (unsigned for
now), one folder `triangulair`:

```sh
cd /var/www/nextcloud/custom_apps          # your server's apps folder for custom apps
sudo -u www-data tar xzf /tmp/TrianguLair-nextcloud-app-<version>.tar.gz
sudo -u www-data php ../occ app:enable triangulair
```

If the app's pages answer "Page not found" right after enabling it (seen on Nextcloud 35 with APCu), restart the
web server or PHP-FPM once: its memory cache still holds the routes from before.

To update, replace the folder with the new one and run `occ upgrade` if Nextcloud asks for it. Nextcloud's code
integrity check only covers its own apps and signed ones, so an unsigned archive shows no warning.

Build the archive from source (Node 22):

```sh
cd apps/mobile && npm ci --workspaces=false && npm run build:nextcloud   # → build/nextcloud/TrianguLair-nextcloud-app-<version>.tar.gz
```

### Remove

`occ app:remove triangulair` deletes the app and its settings (every user's folder choice and Ollama address;
Nextcloud runs the app's uninstall step when it is disabled, too, so disabling it also resets them). Your
users' TrianguLair folders are their own files (encrypted) and are kept, with their public links: each user decides
what to delete. Phones' app passwords stay in Settings › Security › Devices & sessions until revoked.

## What goes where (privacy)

Your places, notes, photos and lists are encrypted on your devices before they reach your Nextcloud: the server only
keeps encrypted files. Your friends' apps read them anonymously through the folder's read-only public link and can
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
| Your Ollama server | yours, only if you set one | the comments you ask to translate |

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

Each user can also add their own Ollama server in Nextcloud › Settings › TrianguLair.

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

## Checks

- `cd apps/mobile && npm run build:nextcloud`: builds the archive and checks it (no inline script, no `eval`, the
  placeholder base path everywhere, the service worker's file list).
- `bash nextcloud/tests/smoke.sh nextcloud:30-apache`: installs the built app in a real Nextcloud (Docker) and checks
  its routes (CSP, service worker scope, caching, config, public link read anonymously, settings, removal). CI runs
  it on Nextcloud 28 and on the latest Nextcloud (job "nextcloud app (docker)", not a required check).
