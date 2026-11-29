# Draft upstream bug report for uMap (not posted)

To post at <https://github.com/umap-project/umap/issues> if the maintainers of TrianguLair decide
to. Checked against uMap `master` at commit `e8732c5` (2026-11-24).

---

**Title:** `map/new/?dataUrl=…` fails: the ajax proxy URL is built without a TTL (`/ajax-proxy//?url=…`)

**What happens**

Opening a new map with remote data in the query string, e.g.

```
https://umap.openstreetmap.fr/en/map/new/?dataUrl=https%3A%2F%2Fexample.org%2Fpublic%2Flists.geojson&dataFormat=geojson
```

shows *Cannot load remote data* (or a 404 in the network panel) for any file, even a small public
GeoJSON that answers `200` with `Content-Type: application/geo+json` and is reachable from the
Internet. The request the browser makes is:

```
GET /en/ajax-proxy//?url=https%3A%2F%2Fexample.org%2Fpublic%2Flists.geojson
```

(note the empty segment between the two slashes), which matches no route: `umap/urls.py` declares
`ajax-proxy/<int:ttl>/`.

**Minimal reproduction**

1. Serve any valid GeoJSON at a public address (here `https://example.org/public/lists.geojson`
   stands for it).
2. Open `https://<umap instance>/en/map/new/?dataUrl=<that address, URL-encoded>&dataFormat=geojson`.
3. Expected: a new map with one layer holding the features. Actual: no data; the proxy request
   above returns 404.

Workaround that works on the same instance with the same file: create a map, *Import data*, paste
the address, *Link to the layer as remote data*, and turn on *Proxy request* in the layer's remote
data settings (that path passes the layer's TTL).

**Root cause**

`App.loadDataFromQueryString()` (`umap/static/umap/js/modules/app.js`) calls
`this.proxyUrl(dataUrl)` without its second argument. `proxyUrl(url, ttl)` fills the
`urls.ajax_proxy` template (`/…/ajax-proxy/{ttl}/?url={url}`) with `Utils.greedyTemplate`, which
replaces a missing value with an empty string, hence `/ajax-proxy//?url=…`. The remote-data layer
path (`data/layer.js`) passes `this.properties.remoteData.ttl || Schema.SCHEMA.ttl.default` and
works. As far as we can tell this started with 3.8.0, when the query-string import moved to this
code path.

**Suggested fix**

Pass a TTL in `loadDataFromQueryString`, e.g.

```js
dataUrl = this.proxyUrl(dataUrl, Schema.SCHEMA.ttl.default)
```

or give `proxyUrl` a default (`ttl = Schema.SCHEMA.ttl.default`), so that every caller gets a valid
proxy URL.
