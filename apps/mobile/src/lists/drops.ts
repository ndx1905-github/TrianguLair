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
 * - Anything else (WebDAV that is not a Nextcloud's, SFTP, hosted, HTTPS only), or a failure: no drop; the page
 *   offers the suggestion link instead.
 */
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { hex, signingKey, type FetchLike } from '@triangulair/storage';
import { inboxPrefix, signS3Drop, type DropRecord } from '@triangulair/sync';

import { b64, dropPutHeaders } from '../contacts/dropUpload';
import { refreshSessionToken, sessionFetch, sessionToken } from '../nextcloud/session';
import type { StorageConfig } from '../storage/config';
import { nextcloudShape, notNextcloudReason, type NotNextcloud } from '../storage/nextcloudDetect';

export const S3_DROP_DAYS = 365;
const SHARES = '/ocs/v2.php/apps/files_sharing/api/v1/shares';
const PUBLIC_LINK = 3;
const CREATE_ONLY = 4;

interface NcTarget {
  server: string;
  /** WebDAV URL of my TrianguLair folder, ending with "/". */
  folderUrl: string;
  /** Its path in my files ("/TrianguLair"). */
  folderPath: string;
  fetch: FetchLike;
  headers: Record<string, string>;
}

/**
 * My Nextcloud folder for drops: settings of the Nextcloud flavor, or any WebDAV settings whose
 * address is a Nextcloud's (`remote.php/dav/files/<user>/…` or the legacy `remote.php/webdav/…`,
 * storage/nextcloudDetect.ts): settings made before the Nextcloud form, or as « WebDAV ».
 */
function nextcloudTarget(c: StorageConfig, base?: FetchLike): NcTarget | null {
  if (c.kind !== 'webdav' || notNextcloudReason(c)) return null;
  const shape = nextcloudShape(c.url)!;
  const f: FetchLike = base ?? ((i, init) => globalThis.fetch(i, init));
  const session = c.nextcloud?.session === true;
  return {
    server: (c.flavor === 'nextcloud' && c.nextcloud?.server ? c.nextcloud.server : shape.server).replace(/\/+$/, ''),
    folderUrl: c.url.endsWith('/') ? c.url : `${c.url}/`,
    folderPath: shape.folderPath,
    fetch: session ? sessionFetch(sessionToken, refreshSessionToken, f) : (i, init) => f(i, { ...init, credentials: 'omit' }),
    headers: session ? {} : { Authorization: `Basic ${b64(`${c.username}:${c.password}`)}` },
  };
}

/**
 * The share label of a drop that must not notify its owner (a transfer to my own new device): the
 * Nextcloud app skips « New content to moderate » for it (FriendsCorsPlugin::dropped).
 */
export const QUIET_DROP_LABEL = 'triangulair-quiet';

/**
 * Why no drop could be made (or a made one does not take uploads), shown to the owner
 * (community/GuestSuggestions.tsx) and kept with its HTTP status and the server's message:
 * - `unsupported`: this storage has no drops (WebDAV that is not a Nextcloud, SFTP, hosted, HTTPS
 *   only), `detail` saying why (storage/nextcloudDetect.ts `NotNextcloud`);
 * - `uploadDisabled`: the Nextcloud administrator turned off public uploads (Settings › Sharing ›
 *   "Allow public uploads"): nothing the app can do;
 * - `linksDisabled`: public links are off (Settings › Sharing › "Allow users to share via link");
 * - `noPublicDav`: Nextcloud 28, which has no public WebDAV address (`public.php/dav`);
 * - `refused`: the server answered with an error (`status`, and the OCS `message` when there is one);
 * - `unreachable`: no answer (offline, or the web app on another origin, where OCS has no CORS).
 */
export type DropProblem = { code: 'unsupported' | 'uploadDisabled' | 'linksDisabled' | 'noPublicDav' | 'refused' | 'unreachable'; status?: number; message?: string; detail?: NotNextcloud };

/** A made drop and what the server imposed on it, or why there is none. */
export type DropResult = { ok: true; drop: DropRecord; passwordEnforced?: boolean; expires?: string } | { ok: false; problem: DropProblem };

/** What the server's capabilities say about public links (`/ocs/v2.php/cloud/capabilities`), when it answered. */
interface NcPolicy {
  major?: number;
  links?: boolean;
  upload?: boolean;
  password?: boolean;
  /** An enforced expiry: links may not last more than this many days. */
  maxDays?: number;
}

const OCS_HEADERS = { 'OCS-APIRequest': 'true', Accept: 'application/json' };

async function ncPolicy(t: NcTarget): Promise<NcPolicy> {
  try {
    const r = await t.fetch(`${t.server}/ocs/v2.php/cloud/capabilities?format=json`, { headers: { ...t.headers, ...OCS_HEADERS } });
    if (!r.ok) return {};
    const data = ((await r.json()) as { ocs?: { data?: { version?: { major?: unknown }; capabilities?: { files_sharing?: Record<string, unknown> } } } }).ocs?.data;
    const fs = data?.capabilities?.files_sharing;
    const pub = (fs?.['public'] ?? {}) as Record<string, unknown>;
    const exp = (pub['expire_date'] ?? {}) as Record<string, unknown>;
    const pw = (pub['password'] ?? {}) as Record<string, unknown>;
    const major = data?.version?.major;
    return {
      ...(typeof major === 'number' && { major }),
      ...(fs && { links: fs['api_enabled'] !== false && pub['enabled'] !== false }),
      ...(fs && pub['enabled'] !== false && { upload: pub['upload'] !== false }),
      ...(pw['enforced'] === true && { password: true }),
      ...(exp['enabled'] === true && exp['enforced'] === true && typeof exp['days'] === 'number' && exp['days'] > 0 && { maxDays: Math.floor(exp['days']) }),
    };
  } catch {
    return {};
  }
}

/**
 * A random password for a link the server wants protected: 24 characters with upper and lower
 * case letters, digits and symbols (Nextcloud's password policy app may require each), unguessable.
 */
export function dropPassword(): string {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '-_.!*+=@%'];
  const all = sets.join('');
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  const out = sets.map((set, i) => set[bytes[i]! % set.length]!);
  for (let i = sets.length; i < 24; i++) out.push(all[bytes[i]! % all.length]!);
  // Shuffle so the classes are not always first (Fisher-Yates with the remaining bytes).
  for (let i = out.length - 1; i > 0; i--) {
    const j = bytes[24 + (i % 8)]! % (i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out.join('');
}

/** "YYYY-MM-DD", `days` after `now` (UTC). */
const dayAfter = (now: Date, days: number): string => new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);

/**
 * The expiry date to ask for: the wanted one (a drop that ends by itself), capped by an enforced
 * maximum (one day short of it: the server counts from its own "today", which may be behind UTC).
 */
function expiryFor(now: Date, policy: NcPolicy, ttlDays?: number): string | undefined {
  const max = policy.maxDays !== undefined ? Math.max(1, policy.maxDays - 1) : undefined;
  const days = ttlDays !== undefined ? (max !== undefined ? Math.min(ttlDays, max) : ttlDays) : max;
  return days !== undefined ? dayAfter(now, days) : undefined;
}

/** The OCS error of a refused request: HTTP status, and the server's message (short, one line). */
async function ocsError(res: Response): Promise<DropProblem> {
  let message: string | undefined;
  let code: number | undefined;
  try {
    const meta = ((await res.json()) as { ocs?: { meta?: { message?: unknown; statuscode?: unknown } } }).ocs?.meta;
    if (typeof meta?.message === 'string') message = meta.message.replace(/\s+/g, ' ').trim().slice(0, 200) || undefined;
    if (typeof meta?.statuscode === 'number') code = meta.statuscode;
  } catch {
    // Not OCS JSON (a proxy's page): the status says enough.
  }
  const status = res.status >= 400 ? res.status : (code ?? res.status);
  if (message && /public upload/i.test(message)) return { code: 'uploadDisabled', status, message };
  if (message && /(sharing|share) via link|public link.*(not allowed|disabled)/i.test(message)) return { code: 'linksDisabled', status, message };
  return { code: 'refused', status, ...(message && { message }) };
}

const SHARE_TOKEN_RE = /^[A-Za-z0-9_.+-]{1,128}$/;

async function nextcloudDrop(t: NcTarget, linkId: string, now: Date, ttlDays: number | undefined, label: string | undefined): Promise<DropResult> {
  const policy = await ncPolicy(t);
  if (policy.major !== undefined && policy.major < 29) return { ok: false, problem: { code: 'noPublicDav' } };
  if (policy.links === false) return { ok: false, problem: { code: 'linksDisabled' } };
  if (policy.upload === false) return { ok: false, problem: { code: 'uploadDisabled' } };
  for (const dir of ['inbox/', inboxPrefix(linkId)]) {
    const r = await t.fetch(t.folderUrl + dir, { method: 'MKCOL', headers: t.headers });
    if (!(r.ok || r.status === 405)) return { ok: false, problem: { code: 'refused', status: r.status } };
  }
  const path = `${t.folderPath}/${inboxPrefix(linkId).replace(/\/$/, '')}`;
  let password = policy.password ? dropPassword() : undefined;
  let expireDate = expiryFor(now, policy, ttlDays);
  let problem: DropProblem | null = null;
  // One more try when the capabilities did not say what the server then wants (a password, an expiry).
  for (let attempt = 0; attempt < 2; attempt++) {
    const body = new URLSearchParams({ path, shareType: String(PUBLIC_LINK), permissions: String(CREATE_ONLY) });
    if (expireDate) body.set('expireDate', expireDate);
    if (password) body.set('password', password);
    if (label) body.set('label', label);
    const res = await t.fetch(`${t.server}${SHARES}?format=json`, {
      method: 'POST',
      headers: { ...t.headers, ...OCS_HEADERS, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (res.ok) {
      const data = ((await res.json()) as { ocs?: { data?: Record<string, unknown> } }).ocs?.data;
      const token = data?.['token'];
      const id = data?.['id'];
      if (typeof token !== 'string' || !SHARE_TOKEN_RE.test(token)) return { ok: false, problem: { code: 'refused', status: res.status, message: 'no share token in the answer' } };
      const exp = typeof data?.['expiration'] === 'string' ? (data['expiration'] as string).slice(0, 10) : undefined;
      const drop: DropRecord = { kind: 'webdav', url: `${t.server}/public.php/dav/files/${token}/`, ...(password && { password }), ...((typeof id === 'string' || typeof id === 'number') && { share: String(id) }) };
      return { ok: true, drop, ...(password && { passwordEnforced: true }), ...(exp && /^\d{4}-\d\d-\d\d$/.test(exp) && { expires: exp }) };
    }
    problem = await ocsError(res);
    if (problem.code !== 'refused' || attempt > 0) break;
    const m = problem.message ?? '';
    const wantsPassword = !password && /password/i.test(m);
    const wantsExpiry = !expireDate && /expir/i.test(m);
    if (!wantsPassword && !wantsExpiry) break;
    if (wantsPassword) password = dropPassword();
    if (wantsExpiry) {
      const days = /(\d+)\s*day/i.exec(m);
      expireDate = dayAfter(now, Math.max(1, Math.min(ttlDays ?? 7, days ? Number(days[1]) - 1 : 7)));
    }
  }
  return { ok: false, problem: problem ?? { code: 'refused' } };
}

/** The share token of a Nextcloud drop's address, or null. */
export function dropToken(url: string): string | null {
  const m = /\/public\.php\/dav\/files\/([^/]+)\/$/.exec(url);
  return m && SHARE_TOKEN_RE.test(m[1]!) ? m[1]! : null;
}

/** The S3 bucket URL the adapter uses (path style or virtual host). */
export function s3BucketUrl(c: Extract<StorageConfig, { kind: 's3' }>): string {
  const ep = new URL(c.endpoint);
  const base = ep.pathname.replace(/\/+$/, '');
  return c.pathStyle ? `${ep.protocol}//${ep.host}${base}/${c.bucket}/` : `${ep.protocol}//${c.bucket}.${ep.host}${base}/`;
}

/**
 * A drop for a new personal link (or a guest inbox, an invitation, a device transfer), or why there
 * is none. Never throws. `ttlDays`: a drop that ends by itself (an invitation's answers, a device
 * transfer): the S3 policy and the Nextcloud share expire then. A Nextcloud whose administrator
 * enforces an expiry gets one within it (the owner's app renews it: `checkDropHealth`), one that enforces
 * link passwords gets a random one, published with the drop (sent as Basic auth by the page).
 * `quiet`: what lands there is not for moderation (a device transfer), no notification. `label`:
 * another share label the Nextcloud app knows (`triangulair-ping`: a friend's ping drop, notify/friendNotify.ts).
 */
export async function makeDropResult(c: StorageConfig | null, linkId: string, opts: { fetch?: FetchLike; now?: Date; ttlDays?: number; quiet?: boolean; label?: string } = {}): Promise<DropResult> {
  if (!c) return { ok: false, problem: { code: 'unsupported', detail: 'noStorage' } };
  const now = opts.now ?? new Date();
  try {
    if (c.kind === 's3') {
      const drop = signS3Drop({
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
      return { ok: true, drop, expires: drop.expiration.slice(0, 10) };
    }
    const t = nextcloudTarget(c, opts.fetch);
    if (!t) return { ok: false, problem: { code: 'unsupported', detail: notNextcloudReason(c) ?? 'notNextcloud' } };
    return await nextcloudDrop(t, linkId, now, opts.ttlDays, opts.quiet === true ? QUIET_DROP_LABEL : opts.label);
  } catch (e) {
    return { ok: false, problem: { code: 'unreachable', ...(e instanceof Error && e.message && { message: e.message.slice(0, 200) }) } };
  }
}

/** A drop, or null (the page then offers the suggestion link): `makeDropResult` without the reason. */
export async function makeDrop(c: StorageConfig | null, linkId: string, opts: { fetch?: FetchLike; now?: Date; ttlDays?: number; quiet?: boolean } = {}): Promise<DropRecord | null> {
  const r = await makeDropResult(c, linkId, opts);
  return r.ok ? r.drop : null;
}

/** How a published drop is doing (`checkDropHealth`). */
export type DropHealth =
  | { state: 'ok'; expires?: string }
  /** Its share was deleted or changed, it expired, or it no longer takes uploads: make a new one. */
  | { state: 'gone'; problem?: DropProblem }
  /** It exists, but the upload test was refused (`problem.status`) or not answered: a new one would fare no better. */
  | { state: 'refused'; problem: DropProblem }
  /** Renewed (an enforced expiry pushed back). */
  | { state: 'renewed'; expires: string }
  /** No answer, or a storage whose drops cannot be checked: nothing to do now. */
  | { state: 'unknown'; problem?: DropProblem };

/** Renew when fewer days than this are left (or a third of an enforced maximum, if less). */
const RENEW_DAYS = 3;
const S3_RENEW_DAYS = 30;

/**
 * Checks that a published drop still takes uploads, and keeps it alive:
 * - Nextcloud: its share still exists (looked up among the inbox folder's shares by token: an
 *   owner who deleted it in Files, or an expired one, is "gone"), is still upload-only, and its
 *   expiry (an enforced one) is pushed back before it comes; then an upload test (`probe`): a
 *   small file put through the drop as the page does (no credentials but the drop's password),
 *   with an `If-Match` that makes Nextcloud stop just before writing it (412: see probeDrop). The
 *   Nextcloud app does not notify me of it (FriendsCorsPlugin, the `tlprobe-` name).
 * - S3: its policy is re-signed when it ends within S3_RENEW_DAYS ("gone": make a new one).
 */
export async function checkDropHealth(c: StorageConfig | null, linkId: string, drop: DropRecord, opts: { fetch?: FetchLike; now?: Date; probe?: boolean } = {}): Promise<DropHealth> {
  const now = opts.now ?? new Date();
  if (!c) return { state: 'unknown' };
  try {
    if (drop.kind === 's3') {
      const left = (Date.parse(drop.expiration) - now.getTime()) / 86_400_000;
      return left < S3_RENEW_DAYS ? { state: 'gone' } : { state: 'ok', expires: drop.expiration.slice(0, 10) };
    }
    const t = nextcloudTarget(c, opts.fetch);
    const token = dropToken(drop.url);
    if (!t || !token || !drop.url.startsWith(`${t.server}/`)) return { state: 'unknown' };
    const path = `${t.folderPath}/${inboxPrefix(linkId).replace(/\/$/, '')}`;
    const res = await t.fetch(`${t.server}${SHARES}?format=json&path=${encodeURIComponent(path)}&reshares=false`, { headers: { ...t.headers, ...OCS_HEADERS } });
    if (res.status === 404) return { state: 'gone' }; // the folder itself is gone
    if (!res.ok) return { state: 'unknown', problem: await ocsError(res) };
    const list = ((await res.json()) as { ocs?: { data?: unknown } }).ocs?.data;
    const share = Array.isArray(list) ? (list as Record<string, unknown>[]).find((x) => x?.['token'] === token) : undefined;
    if (!share || Number(share['permissions']) !== CREATE_ONLY) return { state: 'gone' };
    let expires = typeof share['expiration'] === 'string' ? (share['expiration'] as string).slice(0, 10) : undefined;
    if (expires && !/^\d{4}-\d\d-\d\d$/.test(expires)) expires = undefined;
    if (expires) {
      const left = (Date.parse(`${expires}T00:00:00Z`) - now.getTime()) / 86_400_000;
      if (left <= 0) return { state: 'gone' };
      const policy = await ncPolicy(t);
      const renewAt = Math.min(RENEW_DAYS, policy.maxDays ? Math.max(1, Math.floor(policy.maxDays / 3)) : RENEW_DAYS);
      if (left < renewAt && policy.maxDays) {
        const next = expiryFor(now, policy);
        const id = String(share['id'] ?? drop.share ?? '');
        if (next && next > expires && /^[0-9]{1,20}$/.test(id)) {
          const r = await t.fetch(`${t.server}${SHARES}/${encodeURIComponent(id)}?format=json`, {
            method: 'PUT',
            headers: { ...t.headers, ...OCS_HEADERS, 'Content-Type': 'application/x-www-form-urlencoded' },
            body: `expireDate=${next}`,
          });
          if (r.ok) expires = next;
          else return { state: 'gone', problem: await ocsError(r) };
          if (!opts.probe) return { state: 'renewed', expires };
        }
      }
    }
    if (opts.probe) {
      const p = await probeDrop(t, linkId, drop, opts.fetch);
      if (!p.ok) return { state: p.unknown ? 'unknown' : 'refused', problem: p.problem };
    }
    return { state: 'ok', ...(expires && { expires }) };
  } catch (e) {
    return { state: 'unknown', problem: { code: 'unreachable', ...(e instanceof Error && e.message && { message: e.message.slice(0, 200) }) } };
  }
}

/** The name of an upload test's file (a suggestion's file name: the drop takes it; the Nextcloud app does not notify it). */
export const PROBE_PREFIX = 'tlprobe-';

/**
 * The upload test, without leaving a file: the probe's PUT carries `If-Match` with an entity tag no
 * file has, so Nextcloud goes through everything a suggestion goes through (the drop's password,
 * public WebDAV's own checks, the TrianguLair app's drop checks) and then answers 412 Precondition
 * Failed instead of writing (an empty body: nothing is left unread on a kept-alive connection). A
 * real upload to a file drop makes some Nextcloud versions log an error (« Cannot set extra headers
 * for non-existing file »: the uploader may not read what it just wrote), which a test repeated on
 * every opening turned into log spam. A server that wrote the file
 * anyway (2xx) passed too: the file is then deleted with my own access. A server whose TrianguLair
 * app predates this test refuses `If-Match` in a browser's preflight: the probe is then not run
 * (`unknown`, the share's own checks stand).
 */
export const PROBE_IF_MATCH = '"tlprobe-none"';

async function probeDrop(t: NcTarget, linkId: string, drop: Extract<DropRecord, { kind: 'webdav' }>, base?: FetchLike): Promise<{ ok: true } | { ok: false; unknown?: true; problem: DropProblem }> {
  const rnd = new Uint8Array(9);
  globalThis.crypto.getRandomValues(rnd);
  const name = `${PROBE_PREFIX}${Array.from(rnd, (b) => b.toString(16).padStart(2, '0')).join('')}.tls`;
  const f: FetchLike = base ?? ((i, init) => globalThis.fetch(i, init));
  let status: number;
  try {
    const res = await f(drop.url + name, {
      method: 'PUT',
      // No body: nothing left unread on the connection when Nextcloud answers 412 before reading it.
      body: new Blob([], { type: 'application/octet-stream' }),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: { ...dropPutHeaders(drop), 'If-Match': PROBE_IF_MATCH },
    });
    status = res.status;
  } catch {
    return { ok: false, unknown: true, problem: { code: 'unreachable' } };
  }
  if (status === 412) return { ok: true };
  if (status >= 200 && status < 300) {
    await t.fetch(t.folderUrl + inboxPrefix(linkId) + name, { method: 'DELETE', headers: t.headers }).catch(() => undefined);
    return { ok: true };
  }
  return { ok: false, problem: { code: 'refused', status } };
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
