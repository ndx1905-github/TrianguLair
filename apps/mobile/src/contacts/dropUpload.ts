/**
 * Uploads one small sealed file to someone's drop (personal-links.ts `DropTarget`): a Nextcloud
 * file drop (`PUT <drop>/<file>`, allowed from any origin by the TrianguLair Nextcloud app only on
 * such drops) or an S3 presigned POST policy (a form). No cookies, no referrer. Used for a
 * suggestion without an account (viewer/guest.ts), a personal link's suggestion
 * (viewer/personal.ts), a friend's answer to my invitation (contacts/service.ts), a new device's
 * request when it scans my code (devices/sessions.ts `DropReceiver`), and the owner's upload test
 * (lists/drops.ts `checkDropHealth`). Refused or unreachable: the caller falls back to a link.
 *
 * A Nextcloud drop's PUT carries `X-Requested-With: XMLHttpRequest`: Nextcloud's public WebDAV
 * (`public.php/dav`, 29 and later) refuses every method but GET with 401 when that header is
 * missing and the administrator turned off "Allow users on this server to send shares to other
 * servers" (Federated Cloud Sharing). With a password (a Nextcloud that enforces link passwords),
 * Basic auth `<share token>:<password>`.
 */
import type { FetchLike } from '@triangulair/storage';
import { s3DropFields, type DropTarget } from '@triangulair/sync';

/** Base64 of a UTF-8 string without btoa/Buffer (Hermes). */
export function b64(s: string): string {
  const bytes = new TextEncoder().encode(s);
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += A[(n >> 18) & 63]! + A[(n >> 12) & 63]! + (i + 1 < bytes.length ? A[(n >> 6) & 63]! : '=') + (i + 2 < bytes.length ? A[n & 63]! : '=');
  }
  return out;
}

/** The headers of a PUT to a Nextcloud drop (exported for tests). */
export function dropPutHeaders(drop: Extract<DropTarget, { kind: 'webdav' }>): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/octet-stream', 'X-Requested-With': 'XMLHttpRequest' };
  if (drop.password) {
    const token = /\/public\.php\/dav\/files\/([^/]+)\/$/.exec(drop.url)?.[1] ?? 'anonymous';
    h['Authorization'] = `Basic ${b64(`${token}:${drop.password}`)}`;
  }
  return h;
}

/** What an upload gave: taken, refused with an HTTP status, or no answer (`status` undefined). */
export type DropPut = { ok: true } | { ok: false; status?: number };

export async function putToDrop(drop: DropTarget, file: string, bytes: Uint8Array, opts: { fetch?: FetchLike } = {}): Promise<DropPut> {
  const f: FetchLike = opts.fetch ?? ((i, init) => globalThis.fetch(i, init));
  try {
    const body = new Blob([bytes as BlobPart], { type: 'application/octet-stream' });
    let res: Response;
    if (drop.kind === 'webdav') {
      res = await f(drop.url + file, { method: 'PUT', body, credentials: 'omit', referrerPolicy: 'no-referrer', headers: dropPutHeaders(drop) });
    } else {
      const form = new FormData();
      for (const [k, v] of s3DropFields(drop, file)) form.append(k, v);
      form.append('file', body, file);
      res = await f(drop.url, { method: 'POST', body: form, credentials: 'omit', referrerPolicy: 'no-referrer' });
    }
    return res.ok ? { ok: true } : { ok: false, status: res.status };
  } catch {
    return { ok: false };
  }
}

export async function uploadToDrop(drop: DropTarget, file: string, bytes: Uint8Array, opts: { fetch?: FetchLike } = {}): Promise<boolean> {
  return (await putToDrop(drop, file, bytes, opts)).ok;
}
