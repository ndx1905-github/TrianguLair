/** Test/runtime fallback; Metro selects the native or web platform implementation in the app. */
export const publicFetch: typeof fetch = (input, init) =>
  globalThis.fetch(input, { ...init, credentials: 'omit', cache: 'no-store', redirect: 'manual' });
