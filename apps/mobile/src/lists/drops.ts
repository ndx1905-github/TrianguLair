/**
 * Drops of personal links (spec "Personal links and suggestions"; @triangulair/sync
 * personal-links.ts): where the holder of a personal link uploads suggestions, made with my
 * storage's own means when it has them.
 *
 * - **Nextcloud**: a "file drop" (upload only, `permissions=4`) public link of the link's inbox
 *   folder `<my TrianguLair folder>/inbox/<link id>/`, through the OCS Share API; the page uploads
 *   with `PUT <server>/public.php/dav/files/<drop token>/<file>`, which the TrianguLair Nextcloud
 *   app allows from other origins (FriendsCorsPlugin: only on such drops, with a size and count
 *   cap). Revoking the link deletes the share. Needs the OCS API to answer this app: a phone (app
 *   password) or the page inside Nextcloud (session); the web app on another origin gets no CORS
 *   answer from OCS, so it falls back.
 * - **S3**: a presigned POST policy limited to the inbox prefix and to DROP_MAX_BYTES, valid
 *   S3_DROP_DAYS (the bucket's CORS must allow POST from the web app's address).
 * - Anything else (generic WebDAV, SFTP, hosted, HTTPS only), or a failure: no drop; the page
 *   offers the suggestion link instead.
 */
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { hex, signingKey, type FetchLike } from '@triangulair/storage';
import { inboxPrefix, signS3Drop, type DropRecord } from '@triangulair/sync';

import { refreshSessionToken, sessionFetch, sessionToken } from '../nextcloud/session';
import type { StorageConfig } from '../storage/config';

export const S3_DROP_DAYS = 365;
const SHARES = '/ocs/v2.php/apps/files_sharing/api/v1/shares';
const PUBLIC_LINK = 3;
const CREATE_ONLY = 4;

/** Base64 of a UTF-8 string without btoa/Buffer (Hermes). */
function b64(s: string): string {
  const bytes = new TextEncoder().encode(s);
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += A[(n >> 18) & 63]! + A[(n >> 12) & 63]! + (i + 1 < bytes.length ? A[(n >> 6) & 63]! : '=') + (i + 2 < bytes.length ? A[n & 63]! : '=');
  }
  return out;
}

interface NcTarget {
  server: string;
  /** WebDAV URL of my TrianguLair folder, ending with "/". */
  folderUrl: string;
  /** Its path in my files ("/TrianguLair"). */
  folderPath: string;
  fetch: FetchLike;
  headers: Record<string, string>;
}

function nextcloudTarget(c: StorageConfig, base?: FetchLike): NcTarget | null {
  if (c.kind !== 'webdav' || c.flavor !== 'nextcloud' || !c.nextcloud) return null;
  const m = /\/remote\.php\/dav\/files\/[^/]+\/(.+?)\/?$/.exec(new URL(c.url).pathname);
  if (!m) return null;
  let folderPath: string;
  try {
    folderPath = '/' + decodeURIComponent(m[1]!);
  } catch {
    return null;
  }
  const f: FetchLike = base ?? ((i, init) => globalThis.fetch(i, init));
  const session = c.nextcloud.session === true;
  return {
    server: c.nextcloud.server.replace(/\/+$/, ''),
    folderUrl: c.url.endsWith('/') ? c.url : `${c.url}/`,
    folderPath,
    fetch: session ? sessionFetch(sessionToken, refreshSessionToken, f) : (i, init) => f(i, { ...init, credentials: 'omit' }),
    headers: session ? {} : { Authorization: `Basic ${b64(`${c.username}:${c.password}`)}` },
  };
}

/**
 * The share label of a drop that must not notify its owner (a transfer to my own new device): the
 * Nextcloud app skips « New content to moderate » for it (FriendsCorsPlugin::dropped).
 */
export const QUIET_DROP_LABEL = 'triangulair-quiet';

async function nextcloudDrop(t: NcTarget, linkId: string, expireDate?: string, quiet = false): Promise<DropRecord | null> {
  for (const dir of ['inbox/', inboxPrefix(linkId)]) {
    const r = await t.fetch(t.folderUrl + dir, { method: 'MKCOL', headers: t.headers });
    if (!(r.ok || r.status === 405)) return null;
  }
  const res = await t.fetch(`${t.server}${SHARES}?format=json`, {
    method: 'POST',
    headers: { ...t.headers, 'OCS-APIRequest': 'true', Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `path=${encodeURIComponent(`${t.folderPath}/${inboxPrefix(linkId).replace(/\/$/, '')}`)}&shareType=${PUBLIC_LINK}&permissions=${CREATE_ONLY}${expireDate ? `&expireDate=${expireDate}` : ''}${quiet ? `&label=${QUIET_DROP_LABEL}` : ''}`,
  });
  if (!res.ok) return null;
  const data = ((await res.json()) as { ocs?: { data?: Record<string, unknown> } }).ocs?.data;
  const token = data?.['token'];
  const id = data?.['id'];
  if (typeof token !== 'string' || !/^[A-Za-z0-9_.+-]{1,128}$/.test(token)) return null;
  return { kind: 'webdav', url: `${t.server}/public.php/dav/files/${token}/`, ...((typeof id === 'string' || typeof id === 'number') && { share: String(id) }) };
}

/** The S3 bucket URL the adapter uses (path style or virtual host). */
export function s3BucketUrl(c: Extract<StorageConfig, { kind: 's3' }>): string {
  const ep = new URL(c.endpoint);
  const base = ep.pathname.replace(/\/+$/, '');
  return c.pathStyle ? `${ep.protocol}//${ep.host}${base}/${c.bucket}/` : `${ep.protocol}//${c.bucket}.${ep.host}${base}/`;
}

/**
 * A drop for a new personal link, or null (the page then offers the suggestion link). Never
 * throws: a storage that refuses only means no drop. `ttlDays`: a drop that ends by itself (an
 * invitation's answers, a device transfer): the S3 policy and the Nextcloud share expire then.
 * `quiet`: what lands there is not for moderation (a device transfer), no notification.
 */
export async function makeDrop(c: StorageConfig | null, linkId: string, opts: { fetch?: FetchLike; now?: Date; ttlDays?: number; quiet?: boolean } = {}): Promise<DropRecord | null> {
  if (!c) return null;
  const now = opts.now ?? new Date();
  try {
    if (c.kind === 's3') {
      return signS3Drop({
        url: s3BucketUrl(c),
        bucket: c.bucket,
        key: c.prefix + inboxPrefix(linkId),
        region: c.region || 'us-east-1',
        accessKeyId: c.accessKeyId,
        secretAccessKey: c.secretAccessKey,
        now,
        ttlDays: opts.ttlDays ?? S3_DROP_DAYS,
        signingKey,
        hmacHex: (k, m) => hex(hmac(sha256, k, new TextEncoder().encode(m))),
      });
    }
    const t = nextcloudTarget(c, opts.fetch);
    const expireDate = opts.ttlDays ? new Date(now.getTime() + opts.ttlDays * 86_400_000).toISOString().slice(0, 10) : undefined;
    return t ? await nextcloudDrop(t, linkId, expireDate, opts.quiet === true) : null;
  } catch {
    return null;
  }
}

/** Removes a revoked link's drop (the Nextcloud share); an S3 policy cannot be withdrawn, its inbox is emptied instead. */
export async function removeDrop(c: StorageConfig | null, drop: DropRecord | undefined, opts: { fetch?: FetchLike } = {}): Promise<void> {
  if (!c || !drop || drop.kind !== 'webdav' || !drop.share) return;
  const t = nextcloudTarget(c, opts.fetch);
  if (!t) return;
  try {
    await t.fetch(`${t.server}${SHARES}/${encodeURIComponent(drop.share)}?format=json`, { method: 'DELETE', headers: { ...t.headers, 'OCS-APIRequest': 'true', Accept: 'application/json' } });
  } catch {
    // Unreachable now: the share stays, but its inbox is no longer read and the link no longer opens the list.
  }
}
