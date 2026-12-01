import { secureTransportFetch, type FetchLike } from '@triangulair/storage';

import { selectPlatformFetch, secureInjectedFetch } from './secureFetchPolicy';

export { selectPlatformFetch, secureInjectedFetch };
if (typeof globalThis.fetch !== 'function') throw new Error('Secure browser fetch is unavailable');
export const secureAppFetch: FetchLike = secureTransportFetch(globalThis.fetch.bind(globalThis), false, true);
