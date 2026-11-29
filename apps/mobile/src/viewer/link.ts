/**
 * The public page of a public lists file: `https://<app>/v#<file>` (spec "Viewing without the
 * app"). The fragment is the address of the GeoJSON file (`public/lists.geojson` on the author's
 * storage), in base64url (UTF-8, no padding), so it is one opaque word in messages and QR codes.
 *
 * Why a fragment: the part after `#` is not part of the HTTP request (RFC 3986 §3.5), so the
 * server that hosts the web app never sees which file is viewed (nor its logs). The page then reads
 * the file itself, straight from the author's storage, anonymously.
 *
 * Pure, unit-tested (no React Native import: shared with plain Node tests).
 */

/** The route of the page (src/app/v.tsx). */
export const VIEWER_ROUTE = 'v';
/** Longest file address accepted (a Nextcloud share link is about 100 characters). */
export const MAX_FILE_URL = 2048;

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function toB64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]!;
    if (i + 1 < bytes.length) out += B64[(n >> 6) & 63]!;
    if (i + 2 < bytes.length) out += B64[n & 63]!;
  }
  return out;
}

function fromB64Url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) return null;
  const out: number[] = [];
  let buf = 0;
  let bits = 0;
  for (const ch of s) {
    buf = (buf << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buf >> bits) & 255);
    }
  }
  // Non-canonical (left-over bits set): refused, so one file has one link.
  if (bits > 0 && (buf & ((1 << bits) - 1)) !== 0) return null;
  return new Uint8Array(out);
}

/**
 * The file address, normalized, or null when it cannot be read by a stranger's browser: http(s)
 * only, no user name or password in it, at most MAX_FILE_URL characters. http is accepted (a test
 * server on the local network); a browser on an https page refuses it anyway (mixed content).
 */
export function checkFileUrl(input: string): string | null {
  if (typeof input !== 'string' || input.length > MAX_FILE_URL) return null;
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password || !u.hostname) return null;
  u.hash = '';
  return u.href.length > MAX_FILE_URL ? null : u.href;
}

/** The fragment of the page for a file address (base64url of its UTF-8). Throws on an unusable address. */
export function encodeViewerFragment(fileUrl: string): string {
  const url = checkFileUrl(fileUrl);
  if (!url) throw new Error('public page: the file must be an http(s) address without credentials');
  return toB64Url(new TextEncoder().encode(url));
}

/**
 * The file address in a page fragment (with or without its `#`), or null. Also accepts a plain or
 * percent-encoded address after the `#` (`/v#https%3A%2F%2F…`), as someone may type it.
 */
export function decodeViewerFragment(fragment: string | null | undefined): string | null {
  if (!fragment) return null;
  let f = fragment.startsWith('#') ? fragment.slice(1) : fragment;
  f = f.trim();
  if (!f || f.length > MAX_FILE_URL * 2) return null;
  if (/^https?(:|%3A)/i.test(f)) {
    let plain = f;
    if (/^https?%3A/i.test(f)) {
      try {
        plain = decodeURIComponent(f);
      } catch {
        return null;
      }
    }
    return checkFileUrl(plain);
  }
  const bytes = fromB64Url(f);
  if (!bytes) return null;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  return checkFileUrl(text);
}

/** `https://<app>/v#<file>`: the public page of a file, at the app's address (links/origin.ts). */
export function buildViewerLink(fileUrl: string, appOrigin: string): string {
  return `${appOrigin.replace(/\/+$/, '')}/${VIEWER_ROUTE}#${encodeViewerFragment(fileUrl)}`;
}

/**
 * Whether a page path (web: `location.pathname`) is the public page, under the build's base path
 * (`EXPO_BASE_URL`, e.g. "/triangulair"): `/v`, `/v/` or `/v/index.html` (a static host's copy).
 */
export function isViewerPath(pathname: string | null | undefined, base = ''): boolean {
  if (!pathname) return false;
  const b = base.replace(/\/+$/, '');
  if (b && !pathname.startsWith(`${b}/`)) return false;
  const rest = pathname.slice(b.length);
  return rest === `/${VIEWER_ROUTE}` || rest === `/${VIEWER_ROUTE}/` || rest === `/${VIEWER_ROUTE}/index.html`;
}
