import { secureTransportFetch, type FetchLike } from '@triangulair/storage';
export { createNativeSecureFetch, selectPlatformFetch, secureInjectedFetch } from './secureFetchPolicy';

/** Base implementation for tests/non-platform builds; Metro selects .native or .web in the app. */
export const secureAppFetch: FetchLike = secureTransportFetch((input, init) => {
  if (typeof document === 'undefined') throw new Error('Platform-specific secure fetch must be selected; no request was sent');
  return globalThis.fetch(input, init);
});
