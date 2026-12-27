/**
 * The Nextcloud app's notification routes (nextcloud/lib/Controller/NotifyController.php), with
 * the browser's Nextcloud session and its CSRF token, same origin only.
 */
import type { FetchLike } from '@triangulair/storage';

import { nextcloudHeaders } from '../nextcloud/config';
import type { NextcloudUrls } from '../nextcloud/env';

export interface NotifyClient {
  /** The « To handle » screen was opened: the server's notification goes. */
  clear(): Promise<void>;
  /** The app was opened: « Du nouveau chez un ami » goes. */
  clearPing(): Promise<void>;
  /** The server's VAPID public key (base64url). */
  pushKey(): Promise<string>;
  subscribe(endpoint: string): Promise<void>;
  unsubscribe(endpoint: string): Promise<void>;
}

export function notifyClient(urls: NextcloudUrls, token: () => Promise<string>, o: { fetch?: FetchLike } = {}): NotifyClient {
  const f: FetchLike = o.fetch ?? ((i, init) => globalThis.fetch(i, init));
  const call = async (path: string, method: string, body?: unknown): Promise<unknown> => {
    const res = await f(`${urls.api}/notify${path}`, {
      method,
      headers: { ...nextcloudHeaders(undefined, await token()), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      credentials: 'same-origin',
      cache: 'no-store',
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) throw new Error(`notify: HTTP ${res.status}`);
    try {
      return await res.json();
    } catch {
      return null;
    }
  };
  return {
    clear: async () => void (await call('', 'DELETE')),
    clearPing: async () => void (await call('/ping', 'DELETE')),
    async pushKey() {
      const j = (await call('/push', 'GET')) as Record<string, unknown> | null;
      const key = j?.['key'];
      if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{80,100}$/.test(key)) throw new Error('notify: key');
      return key;
    },
    subscribe: async (endpoint) => void (await call('/push', 'PUT', { endpoint })),
    unsubscribe: async (endpoint) => void (await call('/push', 'DELETE', { endpoint })),
  };
}
