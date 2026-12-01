/**
 * Storage config → `@triangulair/storage` adapter. The rest of the app (and the sync engine)
 * only sees `StorageAdapter`.
 */
import { HttpsReadOnlyAdapter, S3Adapter, WebDavAdapter, type FetchLike, type StorageAdapter } from '@triangulair/storage';

import type { StorageConfig } from './config';
import { configTransportProblem, parseUrl } from './config';
import { secureAppFetch, secureInjectedFetch } from './secureFetch';

function assertRequestable(c: StorageConfig): void {
  const problem = configTransportProblem(c);
  if (problem === 'read') throw new Error('Saved public read URL is not secure; reconnect using HTTPS');
  if (problem === 'write') throw new Error('Saved storage endpoint is not secure; reconnect using HTTPS');
  const writeUrl = c.kind === 'webdav' ? c.url : c.kind === 's3' ? c.endpoint : null;
  if (writeUrl && (parseUrl(writeUrl)?.protocol !== 'https:' || parseUrl(writeUrl)?.username || parseUrl(writeUrl)?.password)) {
    throw new Error('Saved storage endpoint is not secure; reconnect using HTTPS');
  }
}

export interface AdapterOptions {
  fetch?: FetchLike;
  /** Override the probe result (the connection test asks the server to enforce conditions). */
  conditionalWrites?: boolean;
}

/** The owner's adapter: read and write with credentials (HTTPS mode: read-only). */
export function writeAdapter(c: StorageConfig, opts: AdapterOptions = {}): StorageAdapter {
  assertRequestable(c);
  const f = opts.fetch ? secureInjectedFetch(opts.fetch) : secureAppFetch;
  if (c.kind === 'webdav') {
    return new WebDavAdapter({
      baseUrl: c.url,
      auth: { username: c.username, password: c.password },
      publicBaseUrl: c.readUrl,
      conditionalWrites: opts.conditionalWrites ?? c.conditionalWrites,
      fetch: f,
    });
  }
  if (c.kind === 's3') {
    return new S3Adapter({
      endpoint: c.endpoint,
      bucket: c.bucket,
      region: c.region,
      accessKeyId: c.accessKeyId,
      secretAccessKey: c.secretAccessKey,
      prefix: c.prefix,
      pathStyle: c.pathStyle,
      publicBaseUrl: c.readUrl,
      conditionalWrites: opts.conditionalWrites ?? c.conditionalWrites,
      fetch: f,
    });
  }
  return readAdapter(c, opts);
}

/** What friends use: anonymous HTTPS GET/HEAD at the read address. */
export function readAdapter(c: StorageConfig, opts: AdapterOptions = {}): StorageAdapter {
  assertRequestable(c);
  const f = opts.fetch ? secureInjectedFetch(opts.fetch) : secureAppFetch;
  return new HttpsReadOnlyAdapter({ baseUrl: c.readUrl, fetch: f });
}
