/**
 * Storage config → `@triangulair/storage` adapter. The rest of the app (and the sync engine)
 * only sees `StorageAdapter`.
 */
import { HostedAdapter, HttpsReadOnlyAdapter, S3Adapter, WebDavAdapter, type FetchLike, type StorageAdapter } from '@triangulair/storage';

import { appPasswordFetch, isSameOrigin, refreshSessionToken, sessionFetch, sessionToken } from '../nextcloud/session';
import type { StorageConfig } from './config';
import { beforeCreateRoot } from './nextcloudFolder';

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
    // A WebDAV server on the origin that serves this web app (the Nextcloud app's web app, or a
    // folder set up as plain WebDAV on that same Nextcloud): the app password only, never the
    // cookies of a Nextcloud (or YunoHost SSO) session of the same browser. With its session
    // cookie Nextcloud ignores the Authorization header, takes the session, and refuses every
    // PROPFIND/PUT/DELETE without the session's CSRF token: "HTTP 401" with a correct password.
    const sameOriginNextcloud = isSameOrigin(c.url);
    const davFetch = sameOriginNextcloud ? appPasswordFetch(f) : f;
    return new WebDavAdapter({
      baseUrl: c.url,
      auth: { username: c.username, password: c.password },
      publicBaseUrl: c.readUrl,
      conditionalWrites: opts.conditionalWrites ?? c.conditionalWrites,
      ...(davFetch ? { fetch: davFetch } : {}),
      // A Nextcloud folder moved or renamed in Files: followed by its file id, not recreated empty (storage/nextcloudFolder.ts).
      ...(c.nextcloud?.fileId && { beforeCreateRoot: () => beforeCreateRoot(c, davFetch) }),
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
