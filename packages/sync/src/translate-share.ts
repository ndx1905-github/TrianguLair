// SPDX-License-Identifier: MPL-2.0
/**
 * "Share my Ollama with my friends to translate my comments" (docs/nextcloud-app.md): the owner's
 * Nextcloud (the TrianguLair app) translates the owner's comments for the owner's friends with the
 * owner's private Ollama server, at `url` (`POST`, `Authorization: Bearer <token>`).
 *
 * - The owner's devices keep `{url, token}` in the vault (contacts.ts, `tshare`), so all of them
 *   publish the same thing; turning the share off keeps only `{at, removed}`.
 * - It is published in one extra places pack with no place (`features: []`), sealed to the
 *   owner's full-friends audience (contacts who see everything I share with friends, open
 *   invitations, my own key), with `triangulair.translate` (places minor 6). Never in lists packs,
 *   link-only lists or the public file. Older readers read it leniently (minor 6) and find no place.
 * - A friend uses it only for comments that owner wrote (apps/mobile/src/translation/ownerServer.ts).
 */

export interface TranslateShare {
  /** The owner's translate endpoint, `https://cloud.example.org/index.php/apps/triangulair/translate`. */
  url: string;
  /** The bearer token the endpoint accepts (random; stored hashed by the server). */
  token: string;
}

export const TRANSLATE_TOKEN_RE = /^[A-Za-z0-9_-]{20,128}$/;
const MAX_URL = 512;

/** A well-formed share (http only for a loopback host), or null. Extra fields are dropped. */
export function checkTranslateShare(v: unknown): TranslateShare | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.url !== 'string' || typeof o.token !== 'string' || o.url.length > MAX_URL || !TRANSLATE_TOKEN_RE.test(o.token)) return null;
  let u: URL;
  try {
    u = new URL(o.url);
  } catch {
    return null;
  }
  const loopback = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && loopback)) || u.username || u.password || u.search || u.hash) return null;
  return { url: u.href, token: o.token };
}
