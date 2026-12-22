/**
 * Hash of a comment (`commentHash`): what an automatic version, a cached translation and a proposed
 * translation are tied to. 22 URL-safe characters (128 bits of SHA-256): the same on every device
 * and app version, so a proposal or an automatic version is known to be stale when the comment changes.
 */
import { sha256 } from '@noble/hashes/sha2.js';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function commentHash(text: string): string {
  const bytes = sha256(new TextEncoder().encode(text.normalize('NFC').trim())).subarray(0, 16);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + (i + 1 < bytes.length ? B64[(n >> 6) & 63]! : '') + (i + 2 < bytes.length ? B64[n & 63]! : '');
  }
  return out;
}
