/**
 * Credentials never travel in clear over the internet: a request that carries them (WebDAV with a
 * password or token, S3 signed with access keys) to an `http:` address is refused before anything
 * is sent, unless the host is on this machine or the local network (a NAS at home, a test server),
 * where plain http keeps working as before. Anonymous reads (`HttpsReadOnlyAdapter`) are not
 * concerned.
 */
import { AuthError } from './errors.ts';
import type { FetchLike } from './types.ts';

function ipv4(h: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((n) => n <= 255) ? parts : null;
}

/**
 * Loopback, private and link-local addresses (IPv4 and IPv6), carrier-grade NAT (Tailscale and other
 * overlay networks), single-label host names and the local-only domains (`.local`, `.lan`, `.home`,
 * `.internal`, `.localhost`, `.home.arpa`).
 */
export function isLocalNetworkHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h) return false;
  const v4 = ipv4(h);
  if (v4) {
    const [a, b] = v4 as [number, number, number, number];
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || a === 0;
  }
  if (h.includes(':')) {
    // IPv6: loopback, unique local (fc00::/7), link-local (fe80::/10), IPv4-mapped private addresses.
    if (h === '::1' || h === '::') return true;
    if (/^f[cd][0-9a-f]{0,2}:/.test(h) || /^fe[89ab][0-9a-f]?:/.test(h)) return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h);
    return mapped ? isLocalNetworkHost(mapped[1]!) : false;
  }
  if (!h.includes('.')) return true;
  return /\.(local|lan|home|internal|localhost|home\.arpa)$/.test(h);
}

/** The error for credentials that would travel in clear; null when the address is fine. */
export function insecureCredentialsError(url: string | URL): AuthError | null {
  let u: URL;
  try {
    u = typeof url === 'string' ? new URL(url) : url;
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' || isLocalNetworkHost(u.hostname)) return null;
  return new AuthError(`Refused to send credentials in clear (http) to ${u.host}: use an https address (plain http only works on the local network)`);
}

/** Wraps a fetch that carries credentials: refuses, before sending, a request in clear outside the local network. */
export function credentialsFetch(fetchFn: FetchLike): FetchLike {
  return (input, init) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const refused = insecureCredentialsError(raw);
    return refused ? Promise.reject(refused) : fetchFn(input, init);
  };
}
