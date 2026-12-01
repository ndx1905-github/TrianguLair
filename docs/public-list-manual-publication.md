# Manual public-list publication and withdrawal

The current storage adapters do not provide a reviewed transaction that orders
`public/lists.geojson` and `index.json` against concurrent devices. Automatic
raw-file writes and deletes are therefore withheld. Sync continues for
encrypted data and the signed index. A pending action is retained in local
sync state across restarts; it is not a claim that the public origin is current.

## Publish or update

1. Export the pending GeoJSON from the app. It is plaintext and contains all
   currently public lists in the owner's aggregate file; review it before use.
2. Upload it to the certified storage's exact `public/lists.geojson` path.
   Do not use a different path and do not delete/recreate the containing
   namespace.
3. Fetch that exact path from the anonymous HTTPS read URL (not an authenticated
   or cached local read). Compare the bytes/hash with the export. Until the app
   has committed the matching reference into its signed index, readers using
   verified-follow flows must not be told the update is confirmed.
4. Repeat for every publishing device and confirm no older app/device can
   write. A stale writer can replace this fixed path after read-back.

## Withdraw, change audience, or retire a URL

The next signed index withdraws the public-file reference when no public list
remains. This does **not** make a previously shared direct GeoJSON URL or uMap
copy disappear. For a partial audience change, export/upload the new aggregate
with every still-public list preserved; never remove the aggregate while any
public list remains.

For actual withdrawal, stop sync on all devices, revoke/disable their storage
write credentials (including old app installations), remove the old object
through the host's administrative interface, and fetch the exact old URL
anonymously to verify 404/410 or an explicitly empty replacement. Check old
read URLs/redirect locations and CDN/proxy caches separately. If the host
cannot invalidate the URL or any writer remains, mark withdrawal uncertain and
tell recipients the old plaintext may remain available. Downloaded copies
cannot be recalled.

The origin confirmation applies only to the URL fetched at that time. It does
not cover provider backups, caches, downloaded copies, or a stale writer that
still has credentials. Do not report withdrawal as confirmed while any of
those origin paths or writers remain unchecked.
