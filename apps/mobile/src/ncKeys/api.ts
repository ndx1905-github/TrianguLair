/**
 * The Nextcloud app's key routes (nextcloud/lib/Controller/KeysController.php), with the browser's
 * Nextcloud session and its CSRF token (`requesttoken`), same origin only. Answers are parsed
 * defensively. Never called for a hosted guest (rules.ts). The blob's format is sent as `blobFormat`:
 * Nextcloud reserves the request parameter `format` (the response's renderer).
 */
import type { FetchLike } from '@triangulair/storage';

import { nextcloudHeaders } from '../nextcloud/config';
import type { NextcloudUrls } from '../nextcloud/env';
import type { WrappedKeys } from './blob';
import type { KeysStatus } from './rules';

export class KeysApiError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(`nc-keys: HTTP ${status} ${code}`);
  }
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function parseStatus(v: unknown): KeysStatus {
  const o = (v && typeof v === 'object' ? (v as Record<string, unknown>)['keys'] : null) as Record<string, unknown> | null;
  if (!o || typeof o !== 'object') throw new Error('nc-keys: status');
  const mode = o['mode'];
  return {
    admin: o['admin'] === true,
    mode: mode === true ? true : mode === false ? false : null,
    enabled: o['enabled'] === true,
    noticeSeen: o['noticeSeen'] === true,
    stored: o['stored'] === true,
    owner: typeof o['owner'] === 'string' ? o['owner'] : null,
    format: num(o['format']),
    rotation: num(o['rotation']),
    updatedAt: num(o['updatedAt']),
  };
}

export interface ServedKeys {
  blob: string;
  key: string;
  owner: string;
  format: number;
  rotation: number;
}

export function parseServed(v: unknown): ServedKeys {
  const o = (v && typeof v === 'object' ? (v as Record<string, unknown>)['blob'] : null) as Record<string, unknown> | null;
  if (!o || typeof o !== 'object') throw new Error('nc-keys: blob');
  const { blob, key, owner } = o;
  if (typeof blob !== 'string' || typeof key !== 'string' || typeof owner !== 'string') throw new Error('nc-keys: blob');
  return { blob, key, owner, format: num(o['format']) ?? 0, rotation: num(o['rotation']) ?? 0 };
}

export interface KeysClient {
  status(): Promise<KeysStatus>;
  fetch(): Promise<ServedKeys | null>;
  store(w: WrappedKeys): Promise<KeysStatus>;
  remove(): Promise<KeysStatus>;
  settings(s: { enabled?: boolean; noticeSeen?: boolean }): Promise<KeysStatus>;
}

export function keysClient(urls: NextcloudUrls, token: () => Promise<string>, o: { fetch?: FetchLike } = {}): KeysClient {
  const f: FetchLike = o.fetch ?? ((i, init) => globalThis.fetch(i, init));
  const call = async (path: string, method: string, body?: unknown): Promise<{ status: number; json: unknown }> => {
    const res = await f(`${urls.api}/keys${path}`, {
      method,
      headers: { ...nextcloudHeaders(undefined, await token()), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      credentials: 'same-origin',
      cache: 'no-store',
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { status: res.status, json };
  };
  const ok = (r: { status: number; json: unknown }) => {
    if (r.status >= 200 && r.status < 300) return r.json;
    const code = r.json && typeof r.json === 'object' ? String((r.json as Record<string, unknown>)['error'] ?? '') : '';
    throw new KeysApiError(r.status, code);
  };
  return {
    status: async () => parseStatus(ok(await call('', 'GET'))),
    async fetch() {
      const r = await call('/blob', 'GET');
      if (r.status === 404) return null;
      return parseServed(ok(r));
    },
    store: async (w) => parseStatus(ok(await call('', 'PUT', { blob: w.blob, key: w.key, owner: w.owner, blobFormat: w.format, rotation: w.rotation }))),
    remove: async () => parseStatus(ok(await call('', 'DELETE'))),
    settings: async (s) => parseStatus(ok(await call('/settings', 'PUT', s))),
  };
}
