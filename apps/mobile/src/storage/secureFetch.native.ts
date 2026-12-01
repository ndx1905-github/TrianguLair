import { fetch as expoFetch } from 'expo/fetch';
import type { FetchLike } from '@triangulair/storage';

import { createNativeSecureFetch, selectPlatformFetch, secureInjectedFetch } from './secureFetchPolicy';

/** Export selector for tests and module boundary verification. */
export { selectPlatformFetch, secureInjectedFetch };
export const secureAppFetch: FetchLike = createNativeSecureFetch(expoFetch as FetchLike);
