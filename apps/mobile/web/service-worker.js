/*
 * TrianguLair service worker (web build only). Template: scripts/pwa.mjs writes it to <export>/sw.js
 * after `expo export`, with `TL_PWA` (below) filled in: the build's version, the list of exported
 * files, the app's first-level routes and the base map hosts, after web/basemap-cache.js. See
 * docs/self-host-web.md.
 *
 * What it does, and nothing more:
 * - precaches the exported app shell (index.html, the hashed JavaScript and CSS bundles, the
 *   fonts, icons and the MapLibre worker) in one cache per build, and deletes the caches of older
 *   builds of the same app (same scope) once the new one is active;
 * - answers the app's own files from that cache (they are content-hashed, so never stale);
 * - navigations to the app's routes: network first (the server's index.html), the cached shell when
 *   the network fails, takes too long, or the server has no file for that route (a reload of
 *   /place/<id> on a static host);
 * - a new build waits until the page asks it to take over ("update available, reload");
 * - the base map only (style, TileJSON, sprites, glyphs and tiles of the configured map hosts:
 *   OpenFreeMap and the build's own): a runtime cache of its own, stale-while-revalidate, capped (80 MB, oldest
 *   use first) and expiring after 30 days, keyed without any access token (web/basemap-cache.js),
 *   so the map of the areas already seen is not downloaded again at every visit, and shows offline.
 *
 * - shows « New content to moderate » when the Nextcloud app sends an (empty) Web Push.
 *
 * It never answers or stores anything else: requests to another origin (WebDAV, S3, OpenStreetMap
 * services, photos, a custom map style's host) and same-origin requests outside the app's files
 * (a Nextcloud on the same domain) go to the network untouched, and are never cached here.
 */
/* global TL_PWA, createBaseMapCache */
'use strict';

const CACHE_PREFIX = 'triangulair-shell';
const SCOPE = new URL(self.registration.scope); // ends with "/"
// One app per scope: a root build and a /triangulair/ build on one origin keep their own caches.
const CACHE_GROUP = `${CACHE_PREFIX} ${SCOPE.pathname} `;
const CACHE = CACHE_GROUP + TL_PWA.version;
const SHELL_URL = new URL('index.html', SCOPE).href;
/** Absolute URLs (without query) of the precached files. */
const PRECACHE = new Set(TL_PWA.files.map((f) => new URL(f, SCOPE).href));
const ROUTES = new Set(TL_PWA.routes);
/** A navigation slower than this gets the cached shell (the page then talks to the network itself). */
const NAVIGATION_TIMEOUT_MS = 6000;
/** The base map's runtime cache (web/basemap-cache.js, concatenated before this file). */
const BASEMAP = createBaseMapCache({
  caches: self.caches,
  fetch: (r) => fetch(r),
  scope: SCOPE.pathname,
  ...(TL_PWA.mapHosts ? { hosts: TL_PWA.mapHosts } : {}),
});

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      // `reload`: bypass the HTTP cache, so a half-updated server never mixes two builds.
      cache.addAll([...PRECACHE].map((url) => new Request(url, { cache: 'reload' }))),
    ),
  );
  // No skipWaiting here: an update waits for the page's "Reload" (see the message handler). The
  // very first install has nothing to wait for and activates at once.
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if ((name.startsWith(CACHE_GROUP) && name !== CACHE) || BASEMAP.isOldCache(name)) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  const type = event.data && event.data.type;
  if (type === 'skip-waiting') self.skipWaiting();
  else if (type === 'version' && event.ports && event.ports[0]) event.ports[0].postMessage({ version: TL_PWA.version });
});

// « Let me know when there is something to moderate » (src/notify, served by the Nextcloud app):
// the push message is empty by design (nextcloud/lib/Service/WebPush.php), so the text is fixed
// and says nothing about what arrived. One notification at a time (same tag); a tap opens What's new.
const MODERATE_TAG = 'triangulair-moderation';
self.addEventListener('push', (event) => {
  const fr = /^fr\b/i.test((self.navigator && self.navigator.language) || '');
  event.waitUntil(
    self.registration.showNotification(fr ? 'Nouveau contenu à modérer dans TrianguLair' : 'New content to moderate in TrianguLair', {
      tag: MODERATE_TAG,
      renotify: true,
      icon: new URL('icons/icon-192.png', SCOPE).href,
      badge: new URL('icons/favicon-32.png', SCOPE).href,
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // `open=`: a link that targets What's new (nav/launch.ts keeps it instead of opening on the map).
  const target = new URL('whatsnew?open=notification', SCOPE).href;
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const mine = open.find((c) => c.url.startsWith(SCOPE.href));
      if (mine) {
        await mine.focus();
        if ('navigate' in mine) await mine.navigate(target).catch(() => undefined);
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});

/** Is this same-origin navigation one of the app's pages (and not, e.g., a Nextcloud on the same domain)? */
function isAppPage(url) {
  if (!url.pathname.startsWith(SCOPE.pathname)) return false;
  const rest = url.pathname.slice(SCOPE.pathname.length);
  if (rest === '' || rest === 'index.html') return true;
  return ROUTES.has(rest.split('/')[0]);
}

async function cachedShell() {
  const cache = await caches.open(CACHE);
  return cache.match(SHELL_URL);
}

async function navigate(request) {
  const network = fetch(request);
  network.catch(() => {}); // when the shell was served first, a later failure is not an error
  let timer;
  const slow = new Promise((resolve) => {
    timer = setTimeout(resolve, NAVIGATION_TIMEOUT_MS, 'slow');
  });
  try {
    const first = await Promise.race([network, slow]);
    if (first === 'slow') {
      const shell = await cachedShell();
      if (shell) return shell;
      return await network;
    }
    // A static host without a fallback page answers 404 for /place/<id>: the app handles the route.
    if (first.status === 404 || first.status === 410) {
      const shell = await cachedShell();
      if (shell) return shell;
    }
    return first;
  } catch (e) {
    const shell = await cachedShell();
    if (shell) return shell;
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function precached(request, key) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(key);
  return hit || fetch(request);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (BASEMAP.matches(url)) {
    event.respondWith(BASEMAP.handle(request, (p) => event.waitUntil(p)));
    return;
  }
  if (url.origin !== self.location.origin) return; // storage, OSM, photos: never touched
  if (request.mode === 'navigate') {
    if (isAppPage(url)) event.respondWith(navigate(request));
    return;
  }
  // The app's own files only, matched without the query (the MapLibre worker has `?v=<version>`).
  const key = url.origin + url.pathname;
  if (PRECACHE.has(key)) event.respondWith(precached(request, key));
});
