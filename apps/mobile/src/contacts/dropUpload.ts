/**
 * Uploads one small sealed file to someone's drop (personal-links.ts `DropTarget`): a Nextcloud
 * file drop (`PUT <drop>/<file>`, allowed from any origin by the TrianguLair Nextcloud app only on
 * such drops) or an S3 presigned POST policy (a form). No credentials, no referrer. Used for a
 * friend's answer to my invitation (contacts/service.ts) and for a new device's request when it
 * scans my code (devices/sessions.ts `DropReceiver`). Resolves false when refused or unreachable:
 * the caller falls back to a link.
 */
import type { FetchLike } from '@triangulair/storage';
import { s3DropFields, type DropTarget } from '@triangulair/sync';

export async function uploadToDrop(drop: DropTarget, file: string, bytes: Uint8Array, opts: { fetch?: FetchLike } = {}): Promise<boolean> {
  const f: FetchLike = opts.fetch ?? ((i, init) => globalThis.fetch(i, init));
  try {
    const body = new Blob([bytes as BlobPart], { type: 'application/octet-stream' });
    let res: Response;
    if (drop.kind === 'webdav') {
      res = await f(drop.url + file, { method: 'PUT', body, credentials: 'omit', referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/octet-stream' } });
    } else {
      const form = new FormData();
      for (const [k, v] of s3DropFields(drop, file)) form.append(k, v);
      form.append('file', body, file);
      res = await f(drop.url, { method: 'POST', body: form, credentials: 'omit', referrerPolicy: 'no-referrer' });
    }
    return res.ok;
  } catch {
    return false;
  }
}
