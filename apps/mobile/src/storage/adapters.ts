/**
 * Storage config → `@triangulair/storage` adapter. The rest of the app (and the sync engine)
 * only sees `StorageAdapter`.
 */
import { HostedAdapter, HttpsReadOnlyAdapter, S3Adapter, WebDavAdapter, type FetchLike, type StorageAdapter } from '@triangulair/storage';

import { appPasswordFetch, isSameOrigin, refreshSessionToken, sessionFetch, sessionToken } from '../nextcloud/session';
import type { StorageConfig } from './config';

export interface AdapterOptions {
  fetch?: FetchLike;
  /** Override the probe result (the connection test asks the server to enforce conditions). */
  conditionalWrites?: boolean;
}

/** The owner's adapter: read and write with credentials (HTTPS mode: read-only). */
export function writeAdapter(c: StorageConfig, opts: AdapterOptions = {}): StorageAdapter {
  const f = opts.fetch;
  if (c.kind === 'webdav' && c.nextcloud?.session) {
    // The page inside the Nextcloud app: the browser's Nextcloud session, no credentials (src/nextcloud).
    return new WebDavAdapter({
      baseUrl: c.url,
      publicBaseUrl: c.readUrl,
      conditionalWrites: opts.conditionalWrites ?? c.conditionalWrites,
      fetch: sessionFetch(sessionToken, refreshSessionToken, f),
    });
  }
  if (c.kind === 'webdav') {
    // A Nextcloud on the server that serves this web app (a phone added from the Nextcloud app):
    // the app password only, without the cookies of a Nextcloud session of the same browser.
    const sameOriginNextcloud = c.flavor === 'nextcloud' && isSameOrigin(c.url);
    return new WebDavAdapter({
      baseUrl: c.url,
      auth: { username: c.username, password: c.password },
      publicBaseUrl: c.readUrl,
      conditionalWrites: opts.conditionalWrites ?? c.conditionalWrites,
      ...(sameOriginNextcloud ? { fetch: appPasswordFetch(f) } : f ? { fetch: f } : {}),
    });
  }
  if (c.kind === 'hosted') {
    // Storage hosted by someone's Nextcloud (src/hosted): the guest's token, never cookies.
    return new HostedAdapter({ baseUrl: c.url, token: c.token, publicBaseUrl: c.readUrl, ...(f ? { fetch: f } : {}) });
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
      ...(f ? { fetch: f } : {}),
    });
  }
  return readAdapter(c, opts);
}

/** What friends use: anonymous HTTPS GET/HEAD at the read address. */
export function readAdapter(c: StorageConfig, opts: AdapterOptions = {}): StorageAdapter {
  return new HttpsReadOnlyAdapter({ baseUrl: c.readUrl, ...(opts.fetch ? { fetch: opts.fetch } : {}) });
}
