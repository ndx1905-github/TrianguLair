import { ProtocolError, Unsupported } from './errors.ts';
import type { FetchLike } from './types.ts';

const REDIRECT_STATUSES = new Set([300, 301, 302, 303, 305, 307, 308]);
const redirectSafeFetches = new WeakSet<FetchLike>();
const isTestRuntime = () => typeof process !== 'undefined' && process.env.NODE_ENV === 'test';

function isNativeRuntime(): boolean {
  const nav = (globalThis as { navigator?: { product?: string } }).navigator;
  const node = typeof process !== 'undefined' && !!process.versions?.node;
  return nav?.product === 'ReactNative' || (!node && typeof document === 'undefined');
}

function isLoopback(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '::1' || /^127(?:\.\d{1,3}){3}$/.test(h);
}

/**
 * Validate a storage transport URL before any request (including credential signing).
 * Insecure loopback is reserved for synthetic Node test fixtures, never application use.
 */
export function assertSecureTransportUrl(input: string, allowInsecureLocalhostForTests = false): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new ProtocolError('Storage endpoint must be an absolute HTTPS URL');
  }
  const testLoopback = allowInsecureLocalhostForTests &&
    typeof process !== 'undefined' && process.env.NODE_ENV === 'test' &&
    url.protocol === 'http:' && isLoopback(url.hostname);
  if ((!testLoopback && url.protocol !== 'https:') || url.username || url.password || !url.hostname) {
    throw new ProtocolError('Storage endpoint must use HTTPS and contain no embedded credentials');
  }
  return url;
}

export function isRedirectResponse(response: Response): boolean {
  return response.type === 'opaqueredirect' || response.redirected || REDIRECT_STATUSES.has(response.status);
}

export function assertExplicitNativeFetch(fetchImpl: FetchLike | undefined): void {
  if (isNativeRuntime() && (!fetchImpl || !redirectSafeFetches.has(fetchImpl))) {
    throw new Unsupported('A redirect-safe native fetch implementation must be provided; no request was sent');
  }
}

/** Custom fetch implementations are a test seam unless explicitly branded by the platform app. */
export function assertAllowedFetchOverride(fetchImpl: FetchLike | undefined): void {
  if (fetchImpl && !redirectSafeFetches.has(fetchImpl) && !isTestRuntime()) {
    throw new Unsupported('Custom fetch overrides are restricted to tests; use the approved secure transport');
  }
}

/**
 * Request wrapper shared by the standalone storage adapters and the app.
 * The supplied fetch must implement the Fetch `redirect: manual` contract;
 * native callers use Expo's fetch, whose platform implementations disable both
 * HTTP and SSL redirects. A bare React Native global fetch is not trusted.
 */
export function secureTransportFetch(
  fetchImpl: FetchLike,
  allowInsecureLocalhostForTests = false,
  nativeRedirectSafe = false,
): FetchLike {
  const wrapped: FetchLike = async (input, init = {}) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const requestUrl = assertSecureTransportUrl(raw, allowInsecureLocalhostForTests);
    let response: Response;
    try {
      response = await fetchImpl(input, { ...init, redirect: 'manual' });
    } catch (e) {
      throw e;
    }
    if (isRedirectResponse(response)) {
      await response.body?.cancel().catch(() => undefined);
      throw new ProtocolError('Storage redirect refused; configure the final HTTPS endpoint');
    }
    if (response.url) {
      const finalUrl = new URL(response.url);
      const localTestOrigin = allowInsecureLocalhostForTests &&
        typeof process !== 'undefined' && process.env.NODE_ENV === 'test' &&
        requestUrl.protocol === 'http:' && isLoopback(requestUrl.hostname);
      if ((!localTestOrigin && finalUrl.protocol !== 'https:') || finalUrl.origin !== requestUrl.origin) {
        await response.body?.cancel().catch(() => undefined);
        throw new ProtocolError('Storage response origin changed; request refused');
      }
    }
    return response;
  };
  if (nativeRedirectSafe) redirectSafeFetches.add(wrapped);
  return wrapped;
}
