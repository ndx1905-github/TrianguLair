/** Browser fetch supports manual redirect responses and streaming bodies. */
export const publicFetch: typeof fetch = (input, init) =>
  globalThis.fetch(input, { ...init, credentials: 'omit', cache: 'no-store', redirect: 'manual' });
