/**
 * Which TrianguLair link is this? (one "Open a link" for every kind, spec "Opening any link").
 *
 * People paste whole messages, links from another web app address, the app scheme, a QR code's
 * text, or a public lists file's plain address. This finds the first TrianguLair link in the text
 * and says what it is, so the app can open the right screen instead of answering "wrong kind":
 *
 * | kind             | looks like                                    | opens                          |
 * |------------------|-----------------------------------------------|--------------------------------|
 * | `invitation`     | `https://<app>/i#…` (bytes "I", version 5)    | Open an invitation             |
 * | `return`         | `https://<app>/r#…` (bytes "R")               | the answers to my invitation   |
 * | `list`           | `https://<app>/l#…`                           | Follow a list                  |
 * | `community`      | `https://<app>/c#…` (a map link or a join request) | the community map screen  |
 * | `device`         | `https://<app>/d#…` (first byte 1)            | the new device's "link + code" |
 * | `device-request` | `https://<app>/d#…` (first byte 2)            | Add a device, on the old one   |
 * | `device-offer`   | `TLDA1:…`, `TLDA2:…` (QR shown by a new device)| Add a device › QR              |
 * | `device-reply`   | `TLDB1:…`, `TLDC1:…` (QR shown by the old device)| the new device's QR screen     |
 * | `viewer`         | `https://<app>/v#…`                           | the public page                |
 * | `public-file`    | `https://…/….geojson` (a public lists file)   | the public page of that file   |
 *
 * The route in the link says the kind, except that an invitation or an answer is recognized by its
 * own first bytes ("I" / "R", docs/format/invitation-link.md, return-link.md): one pasted or opened
 * under another route (`/r#` holding an invitation) still goes where it belongs. Only the shape is
 * checked here; the crypto package checks the content later, as before. Nothing is fetched.
 *
 * Pure (no React Native, no crypto import): shared with plain Node tests.
 */
import { checkFileUrl, decodeViewerFragment } from '../viewer/link';

export type LinkKind = 'invitation' | 'return' | 'list' | 'community' | 'device' | 'device-request' | 'device-offer' | 'device-reply' | 'viewer' | 'public-file';

export type ClassifiedLink =
  /** `fragment` is the base64url part after `#`; the caller rebuilds the canonical link at its own address. */
  | { kind: 'invitation' | 'return' | 'list' | 'community'; fragment: string }
  /** `text` is the link as found (its own address: a phone adopts the web app's address from it). */
  | { kind: 'device' | 'device-request'; text: string }
  /** `text` is the QR code's text. */
  | { kind: 'device-offer' | 'device-reply'; text: string }
  /** The address of the public lists file to show. */
  | { kind: 'viewer' | 'public-file'; fileUrl: string };

/** Longest text searched (a whole message is fine; a return link is at most 12,800 characters). */
const MAX_TEXT = 40_000;

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64U_PREFIX = /^[A-Za-z0-9_-]+/;

// https://<host>[:port]/[<sub-path>/]<k>[/]#<fragment>, triangulair://<k>#…, triangulair:///<k>#…
// Any host: each build has its own link address (src/links/origin.ts), a friend's may differ.
const LINK_RE = /(?:https?:\/\/[A-Za-z0-9.-]+(?::\d+)?\/(?:[A-Za-z0-9._~-]+\/)*|triangulair:\/\/\/?)([irldvc])\/?#(\S+)/gi;
const DEVICE_CODE_RE = /\b(TLD([ABC])[12]:[A-Za-z0-9_-]+)/;
const URL_RE = /https?:\/\/[^\s<>"'`]+/gi;

/** The first byte of a base64url text (null when it is too short). */
function firstBytes(fragment: string): [number, number] | null {
  if (fragment.length < 3) return null;
  const n = [0, 1, 2].map((i) => B64.indexOf(fragment[i]!));
  if (n.some((x) => x < 0)) return null;
  return [((n[0]! << 2) | (n[1]! >> 4)) & 255, (((n[1]! & 15) << 4) | (n[2]! >> 2)) & 255];
}

/** What the bytes of a fragment say, when they say it: an invitation ("I", 5) or an answer ("R"). */
export function sniffFragment(fragment: string): 'invitation' | 'return' | null {
  const b = firstBytes(fragment);
  if (!b) return null;
  if (b[0] === 0x49 && b[1] === 5) return 'invitation';
  if (b[0] === 0x52) return 'return';
  return null;
}

/** Trailing punctuation of a sentence around a plain address ("…lists.geojson)."). */
function trimUrl(u: string): string {
  return u.replace(/[.,;:!?)\]}'"»”’]+$/, '');
}

function fromMatch(route: string, rawFragment: string, whole: string): ClassifiedLink | null {
  const r = route.toLowerCase();
  if (r === 'v') {
    const fileUrl = decodeViewerFragment(trimUrl(rawFragment));
    return fileUrl ? { kind: 'viewer', fileUrl } : null;
  }
  const fragment = B64U_PREFIX.exec(rawFragment)?.[0];
  if (!fragment) return null;
  const sniffed = sniffFragment(fragment);
  if (sniffed) return { kind: sniffed, fragment };
  if (r === 'i') return { kind: 'invitation', fragment };
  if (r === 'r') return { kind: 'return', fragment };
  if (r === 'l') return { kind: 'list', fragment };
  if (r === 'c') return { kind: 'community', fragment };
  // d: the first byte says whether it is the link to a new device (1) or its request back (2).
  const b = firstBytes(fragment);
  const text = whole.slice(0, whole.indexOf('#') + 1) + fragment;
  if (b?.[0] === 2) return { kind: 'device-request', text };
  return { kind: 'device', text };
}

/**
 * The first TrianguLair link in `text` and its kind, or null when the text holds none (then the
 * screen explains what a TrianguLair link looks like).
 */
export function classifyLink(text: string): ClassifiedLink | null {
  if (typeof text !== 'string' || text.length === 0) return null;
  const s = text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) : text;
  for (const m of s.matchAll(LINK_RE)) {
    const found = fromMatch(m[1]!, m[2]!, m[0]);
    if (found) return found;
  }
  const code = DEVICE_CODE_RE.exec(s);
  if (code) return { kind: code[2] === 'A' ? 'device-offer' : 'device-reply', text: code[1]! };
  // The plain address of a public lists file (`…/public/lists.geojson`, or any `.geojson` file).
  for (const m of s.matchAll(URL_RE)) {
    const raw = trimUrl(m[0]);
    let path: string;
    try {
      path = new URL(raw).pathname;
    } catch {
      continue;
    }
    if (!/\.geojson$/i.test(path)) continue;
    const fileUrl = checkFileUrl(raw);
    if (fileUrl) return { kind: 'public-file', fileUrl };
  }
  return null;
}

/** Whether the text holds any TrianguLair link (for the clipboard offer). */
export function hasTrianguLairLink(text: string | null | undefined): boolean {
  return !!text && classifyLink(text) !== null;
}
