/**
 * Carrying an invitation from a Safari tab into the web app installed on the Home Screen (iPhone,
 * iPad; Firefox for Android: install/platform.ts). The two do not share storage, and a link
 * opened later always lands in Safari again, so the installed app must START on the invitation:
 *
 * - The tab seals the invitation link with a random key K (XChaCha20-Poly1305 secretbox) and
 *   leaves the sealed bytes with the Nextcloud that serves the app (`POST …/api/v1/handoff`: an
 *   opaque id, single use, one hour, only its SHA-256 and the sealed bytes stored).
 * - It then points both places iOS may take the Home Screen app's start address from at
 *   `<web>/i?h=<id>&k=<K>`: the page's own address (`history.replaceState`; older iOS saves the
 *   current address) and the manifest (`<link rel="manifest">` → `<web>/invite.webmanifest?h=…&k=…`,
 *   whose `start_url` is that address; recent iOS uses the manifest's `start_url`).
 * - The installed app, opened from the Home Screen at that address, takes the sealed bytes once
 *   (`POST …/api/v1/handoff/take`), opens them with K and goes on with the invitation: there,
 *   everything connects (pre-accepted links: one screen, then the map).
 * - Without a Nextcloud (another host), or if the start address was not kept, the invitation was
 *   also copied on the install screen's tap: the installed app's first screen has « Coller mon
 *   invitation » (one tap; iOS shows its Paste button).
 *
 * K travels in the start address, so the server that serves the app can read the invitation
 * during that hour (its id and key are in the manifest's request); a backup or a dump of its
 * database alone cannot (sealed bytes, hashed id). That server is the inviter's own Nextcloud for
 * a hosted invitation. Pure apart from `fetch`; tested in handoff.test.ts.
 */
import _sodium from 'libsodium-wrappers-sumo';
import { fromB64Url, ready, toB64Url } from '@triangulair/crypto';
import type { FetchLike } from '@triangulair/storage';

import { findLink } from '../contacts/links';

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });
/** Longest sealed invitation accepted by the server (a link with its name hint fits easily). */
export const MAX_HANDOFF_BYTES = 2048;
const ID = /^[A-Za-z0-9]{32,64}$/;
const KEY = /^[A-Za-z0-9_-]{43}$/;

export interface Handoff {
  id: string;
  key: string;
}

/** Seals an invitation link (any text holding one) with a new key: the bytes for the server, and the key. */
export async function sealHandoff(text: string): Promise<{ key: string; sealed: string }> {
  const f = findLink(text);
  if (!f || f.kind !== 'invitation') throw new Error('handoff: not an invitation');
  await ready();
  const s = _sodium;
  const key = s.randombytes_buf(s.crypto_secretbox_KEYBYTES);
  const nonce = s.randombytes_buf(s.crypto_secretbox_NONCEBYTES);
  const box = s.crypto_secretbox_easy(enc.encode(text.trim().slice(0, 1000)), nonce, key);
  const sealed = new Uint8Array(nonce.length + box.length);
  sealed.set(nonce);
  sealed.set(box, nonce.length);
  return { key: toB64Url(key), sealed: toB64Url(sealed) };
}

/** The invitation link back, or null (wrong key, tampered, not an invitation). */
export async function openHandoff(sealed: string, key: string): Promise<string | null> {
  if (!KEY.test(key) || typeof sealed !== 'string' || sealed.length > MAX_HANDOFF_BYTES * 2) return null;
  try {
    await ready();
    const s = _sodium;
    const bytes = fromB64Url(sealed, 'handoff');
    const n = s.crypto_secretbox_NONCEBYTES;
    const text = dec.decode(s.crypto_secretbox_open_easy(bytes.subarray(n), bytes.subarray(0, n), fromB64Url(key, 'handoff key', 32)));
    return findLink(text)?.kind === 'invitation' ? text : null;
  } catch {
    return null;
  }
}

/** `?h=<id>&k=<key>` of the installed app's start address, or null. */
export function handoffParams(search: string | null | undefined): Handoff | null {
  const q = new URLSearchParams((search ?? '').replace(/^\?/, ''));
  const id = q.get('h') ?? '';
  const key = q.get('k') ?? '';
  return ID.test(id) && KEY.test(key) ? { id, key } : null;
}

/** Where the installed app starts: `<web>/i?h=…&k=…`. */
export function handoffStartUrl(web: string, h: Handoff): string {
  return `${web.replace(/\/+$/, '')}/i?h=${h.id}&k=${h.key}`;
}

/** The manifest whose `start_url` is that address (served by the Nextcloud app). */
export function handoffManifestUrl(web: string, h: Handoff): string {
  return `${web.replace(/\/+$/, '')}/invite.webmanifest?h=${h.id}&k=${h.key}`;
}

const fetchOf = (f?: FetchLike): FetchLike => f ?? ((i, init) => globalThis.fetch(i, init));
const HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' };

async function post(f: FetchLike, url: string, body: unknown): Promise<Record<string, unknown> | null> {
  try {
    const r = await f(url, { method: 'POST', headers: HEADERS, credentials: 'omit', cache: 'no-store', body: JSON.stringify(body) });
    if (!r.ok) return null;
    return (await r.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Leaves the sealed invitation with the server: its handoff, or null (an older server, offline). */
export async function createHandoff(api: string, text: string, base?: FetchLike): Promise<Handoff | null> {
  const { key, sealed } = await sealHandoff(text);
  const j = await post(fetchOf(base), `${api.replace(/\/+$/, '')}/handoff`, { blob: sealed });
  const id = j?.['id'];
  return typeof id === 'string' && ID.test(id) ? { id, key } : null;
}

/** Takes the invitation (single use): the link, or null (taken already, expired, unknown). */
export async function takeHandoff(api: string, h: Handoff, base?: FetchLike): Promise<string | null> {
  const j = await post(fetchOf(base), `${api.replace(/\/+$/, '')}/handoff/take`, { id: h.id });
  const blob = j?.['blob'];
  return typeof blob === 'string' ? openHandoff(blob, h.key) : null;
}

/**
 * Points the Home Screen app's start address at the handoff: the page's address and its
 * manifest (web only; best effort).
 */
export function pointInstallAt(web: string, h: Handoff): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  try {
    const start = new URL(handoffStartUrl(web, h), window.location.href);
    window.history.replaceState(window.history.state, '', start.pathname + start.search);
  } catch {
    // Not allowed: the manifest alone.
  }
  const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  if (link) link.href = handoffManifestUrl(web, h);
}
