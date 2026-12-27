# Ping drop (`notify_drop`, lists payload minor 3)

Where a friend's app pings me when it publishes something I can see (SPEC "Notifications from
friends"; packages/sync `notify-drops.ts`). It travels inside an ordinary pack (pack.md) listed in my
signed index (signed-index.md), sealed to that one friend and to my own key: only they can read it.

## Payload

The pack's body is a lists payload (`kind` `"lists"`, version 1) of **minor 3**, with no list and no
feature, and one member `notify_drop` in `triangulair`:

```json
{"type":"FeatureCollection",
 "triangulair":{"kind":"lists","version":1,"minor":3,"lists":[],
   "notify_drop":{"kind":"webdav","url":"https://cloud.example/public.php/dav/files/<share token>/"}},
 "features":[]}
```

| Member | Required | Meaning |
|---|---|---|
| `notify_drop.kind` | yes | `"webdav"` only: a Nextcloud upload-only link (an S3 policy notifies nobody, so it is never published here; a reader ignores any other kind) |
| `notify_drop.url` | yes | The link's public WebDAV address, ending with `/` (`https` or `http`, no user info or fragment, at most 600 characters) |
| `notify_drop.password` | no | The link's password when the server enforces one (8 to 128 printable ASCII characters), sent as Basic auth `<share token>:<password>` |

Nothing else: no name, no key, no identifier of the friend, and never the share's id (which only my
devices keep, to delete the link). My devices keep the drops in my document (account preference
`notify-friends.drops`, `{ <friend identity>: { "id": <inbox id>, "drop": … } }`), never published.

## Ping

The reader (the friend) uploads, at most once every 3 hours per recipient and only after a
publication that changed what the recipient can see, one file named like any drop file
(`<base36 time>-<random>.tls`, matching `^[A-Za-z0-9_-]{8,64}\.tls$`) holding a few random bytes, with
`PUT <url><file>` (as for the drops of personal links, packages/sync `personal-links.ts`: no cookies, no referrer, `X-Requested-With: XMLHttpRequest`). The file means
nothing; the recipient's app deletes it.

## Compatibility

A reader of lists minor 2 or less reads such a pack leniently (README §6: higher minor, unknown
members ignored) and finds no list: it never pings. A reader of minor 3 ignores a `notify_drop` it
cannot check (it does not ping) and keeps reading the pack.
