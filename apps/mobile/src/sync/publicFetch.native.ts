import { fetch as expoFetch } from 'expo/fetch';

/** Expo's platform fetch honors manual redirects and exposes a streaming body on native. */
export const publicFetch: typeof fetch = (input, init) =>
  expoFetch(input, { ...init, credentials: 'omit', redirect: 'manual' } as Parameters<typeof expoFetch>[1]) as Promise<Response>;
