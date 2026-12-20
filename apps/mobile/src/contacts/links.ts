/**
 * The links that travel between people (spec "Invitation link and return link"):
 *
 * - invitation link: `https://example.org/i#<fragment>`, the crypto package's link version 5
 *   (docs/format/invitation-link.md), at most 200 characters for a read address up to 80;
 * - return link: `https://example.org/r#<b64url of the return-link bytes>` (response
 *   version 4, docs/format/return-link.md). The bytes are the frozen format; the `/r#` wrapper is
 *   this app's (the format leaves the transport open), so the deep link opens the right screen;
 * - list link: `https://example.org/l#…` is reserved for link-only lists (T-212).
 *
 * Everything after `#` is a URL fragment: never sent to a server, also when the link is opened in
 * a browser. People paste whole messages ("Marie invites you… https://…"), so `findLink` looks
 * for the link inside any text, and accepts the app scheme (`triangulair://i#…`) that some
 * messaging apps produce when a link is opened in the app.
 *
 * Name hint: an invitation or a return link may end with `~<first name>` (percent-encoded, at most
 * 24 characters) after the fragment, so that the other person's screen can say "Sam invites you"
 * without asking them to type a name. It is outside the base64url fragment, so the crypto package
 * never sees it, and versions that do not know it stop at `~` (every link pattern ends the fragment
 * at the first character that is not base64url): the link works unchanged for them. It is a
 * label chosen by the sender, never trusted for anything else (same as a name typed by hand).
 */
import { fromB64Url, toB64Url } from '@triangulair/crypto';

import { linkOrigin } from '../links/origin';
import { cleanName } from './local';

/** Link prefixes, read at call time: the address is a setting of this device (src/links/origin.ts). */
export const invitePrefix = (): string => `${linkOrigin()}/i#`;
export const returnPrefix = (): string => `${linkOrigin()}/r#`;
export const listPrefix = (): string => `${linkOrigin()}/l#`;
/** Community maps (a map link or a join request): `https://example.org/c#…`. */
export const communityPrefix = (): string => `${linkOrigin()}/c#`;

/** Spec: the invitation link stays under 200 characters for a read address up to 80 (QR version ≤ 10). */
export const MAX_INVITE_LINK_CHARS = 200;
/** Same bound as the crypto package (MAX_RESPONSE_BYTES = 9,600 bytes), in base64url characters. */
export const MAX_RETURN_FRAGMENT_CHARS = 12_800;

export type LinkKind = 'invitation' | 'return' | 'list';

export interface FoundLink {
  kind: LinkKind;
  /** Canonical `https://example.org/<k>#<fragment>` form. */
  link: string;
  fragment: string;
  /** The sender's name hint (`~<name>` after the fragment), when there is one. */
  name?: string;
}

const KIND_OF: Record<string, LinkKind> = { i: 'invitation', r: 'return', l: 'list' };
const PREFIX_OF: Record<LinkKind, () => string> = { invitation: invitePrefix, return: returnPrefix, list: listPrefix };
const B64U = /^[A-Za-z0-9_-]+$/;
// https://<any host>[/<sub-path>]/i#… (the web app links to its own address), triangulair://i#…, triangulair:///i#…. Any host: each build sets its own
// link address (src/links/origin.ts), and a friend's link may come from another one. The
// fragment is then checked by the crypto package, so a look-alike link from elsewhere goes nowhere.
const LINK_RE = /(?:https?:\/\/[A-Za-z0-9.-]+(?::\d+)?\/(?:[A-Za-z0-9._~-]+\/)*|triangulair:\/\/\/?)([irl])\/?#([A-Za-z0-9_-]+)/i;

export function buildInvitationLink(fragment: string): string {
  if (!B64U.test(fragment)) throw new Error('invitation fragment: base64url expected');
  return invitePrefix() + fragment;
}

export function buildReturnLink(bytes: Uint8Array): string {
  return returnPrefix() + toB64Url(bytes);
}

/**
 * The first TrianguLair link in `text` (a pasted message, a scanned QR code, a deep link), or
 * null. The fragment is cut at the first character outside base64url (a message may go on right
 * after the link).
 */
export function findLink(text: string): FoundLink | null {
  if (typeof text !== 'string' || text.length === 0) return null;
  const m = LINK_RE.exec(text.length > 40_000 ? text.slice(0, 40_000) : text);
  if (!m) return null;
  const kind = KIND_OF[m[1]!.toLowerCase()]!;
  const fragment = m[2]!;
  const name = linkName(text);
  return { kind, fragment, link: PREFIX_OF[kind]() + fragment, ...(name && { name }) };
}

/** Longest name hint, percent-encoded (keeps the invitation's QR code at version 10 or lower). */
export const MAX_NAME_HINT_CHARS = 24;
const NAME_HINT_RE = /\/[ir]\/?#[A-Za-z0-9_-]+~([A-Za-z0-9%._!*'()-]+)/i;

/** `link` with the sender's name hint after the fragment (unchanged when the name is empty). */
export function withName(link: string, name: string): string {
  let n = cleanName(name);
  if (!n) return link;
  let enc = encodeURIComponent(n);
  while (enc.length > MAX_NAME_HINT_CHARS && n.length > 0) {
    n = [...n].slice(0, -1).join('').trim();
    enc = encodeURIComponent(n);
  }
  return n ? `${link}~${enc}` : link;
}

/** The name hint of the first invitation or return link in `text` ('' when there is none). */
export function linkName(text: string): string {
  if (typeof text !== 'string') return '';
  const m = NAME_HINT_RE.exec(text.length > 40_000 ? text.slice(0, 40_000) : text);
  if (!m) return '';
  try {
    return cleanName(decodeURIComponent(m[1]!.slice(0, MAX_NAME_HINT_CHARS)));
  } catch {
    return '';
  }
}

/** The bytes of a return link (any text holding one); throws on another kind or an oversized one. */
export function returnLinkBytes(text: string): Uint8Array {
  const f = findLink(text);
  if (!f || f.kind !== 'return') throw new LinkKindError(f?.kind ?? null, 'return');
  if (f.fragment.length > MAX_RETURN_FRAGMENT_CHARS) throw new LinkKindError('return', 'return', 'too-long');
  return fromB64Url(f.fragment, 'return link');
}

/** A link of another kind than the screen expects (an invitation pasted where an answer goes…). */
export class LinkKindError extends Error {
  constructor(
    readonly found: LinkKind | null,
    readonly expected: LinkKind,
    readonly reason: 'kind' | 'too-long' = 'kind',
  ) {
    super(`expected a ${expected} link, found ${found ?? 'none'}`);
    this.name = 'LinkKindError';
  }
}

/** The text proposed in the share sheet: a sentence, then the link alone on its line (easy to copy). */
export function shareMessage(sentence: string, link: string): string {
  return `${sentence}\n${link}`;
}
