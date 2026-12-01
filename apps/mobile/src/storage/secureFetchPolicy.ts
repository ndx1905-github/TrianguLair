import { secureTransportFetch, type FetchLike } from '@triangulair/storage';

/** Explicit platform selection; native must never fall back to React Native global fetch. */
export function selectPlatformFetch(
  platform: string,
  browserFetch: FetchLike,
  nativeFetch: FetchLike,
): FetchLike {
  return platform === 'web' ? browserFetch : nativeFetch;
}

/** Expo native fetch implements Fetch manual redirects using platform no-follow controls. */
export function createNativeSecureFetch(expoFetch: FetchLike): FetchLike {
  return secureTransportFetch(expoFetch, false, true);
}

/** A narrowly injectable request spy seam used by unit tests. */
export function secureInjectedFetch(fetch: FetchLike): FetchLike {
  if (typeof process === 'undefined' || process.env.NODE_ENV !== 'test') {
    throw new Error('Injected fetch is test-only; no request was sent');
  }
  return secureTransportFetch(fetch);
}
