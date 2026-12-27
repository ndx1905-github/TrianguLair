import { PreconditionFailed, ProtocolError, StorageError } from './errors.ts';
import type {
  Capabilities,
  DeleteOptions,
  FetchLike,
  GetOptions,
  GetResult,
  HeadResult,
  ListEntry,
  PutOptions,
  StorageAdapter,
} from './types.ts';
import { credentialsFetch } from './transport.ts';
import {
  checkMaxBytes,
  checkPath,
  checkPrefix,
  checkTimeout,
  copyBytes,
  doFetch,
  encodePath,
  httpError,
  normEtag,
  readBody,
  readOnceMore,
  readText,
  resolveFetch,
  sortEntries,
  timedFetch,
  withSlash,
} from './util.ts';
import { noCacheUrl } from './webdav.ts';

export interface HostedOptions {
  /**
   * The guest's files: `https://cloud.example/index.php/apps/triangulair/hosted/<guestId>/files/`.
   * The list address is derived from it (`…/hosted/<guestId>/list`).
   */
  baseUrl: string;
  /** The guest's secret token (sent as `X-TrianguLair-Token`, never `Authorization`). */
  token: string;
  /** The anonymous read address friends use (`…/hosted/<guestId>/pub/`). */
  publicBaseUrl?: string;
  fetch?: FetchLike;
  /** Time to wait for the response headers of each request, in ms (default 120 000; 0: no limit). */
  timeoutMs?: number;
}

/**
 * The hosted storage refuses this file: a photo or other media (HTTP 415) or a file above its size
 * cap. Photos stay on the device with such a storage (docs/nextcloud-app.md, "Hosted guests").
 */
export class MediaRefused extends StorageError {
  constructor(path: string, opts: { status?: number } = {}) {
    super('UNSUPPORTED', `The storage does not take photos or media: ${path}`, { path, ...opts });
  }
}

const TOKEN_HEADER = 'X-TrianguLair-Token';

/**
 * Writes to one hosted space go one at a time (per space, whatever the adapter instance): the
 * server writes a guest's files under one lock, and before TrianguLair for Nextcloud 0.9.0-beta.64
 * a write arriving while another held it failed at once with a bare HTTP 500 (a publication of 6
 * parallel uploads almost always did). Reads stay parallel.
 */
const writeQueues = new Map<string, Promise<unknown>>();

function queued<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = writeQueues.get(key) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  writeQueues.set(key, tail);
  void tail.then(() => {
    if (writeQueues.get(key) === tail) writeQueues.delete(key);
  });
  return run;
}

/** A write the server refused as `busy` (503: the guest's lock still held after its wait) is tried again after these delays. */
const BUSY_RETRY_MS = [1_000, 3_000];

/**
 * A guest's storage hosted by the TrianguLair app of someone's Nextcloud (nextcloud/lib/Controller/
 * HostedController.php): plain HTTP GET / HEAD / PUT / DELETE on `<base><path>` and a JSON listing,
 * authenticated with the guest's token. The server enforces `If-Match` / `If-None-Match: *` under a
 * lock (atomic), a quota (507 → `QuotaExceeded`), and refuses media (415 → `MediaRefused`).
 */
export class HostedAdapter implements StorageAdapter {
  readonly capabilities: Capabilities;
  private readonly base: string;
  private readonly listUrl: string;
  private readonly fetch: FetchLike;
  private readonly token: string;

  constructor(opts: HostedOptions) {
    this.base = withSlash(opts.baseUrl);
    if (!/\/files\/$/.test(this.base)) throw new ProtocolError('hosted storage: the address must end with /files/');
    this.listUrl = this.base.replace(/files\/$/, 'list');
    this.token = opts.token;
    this.fetch = timedFetch(credentialsFetch(resolveFetch(opts.fetch)), checkTimeout(opts.timeoutMs));
    const pub = opts.publicBaseUrl ? withSlash(opts.publicBaseUrl) : undefined;
    this.capabilities = {
      readOnly: false,
      conditionalWrites: true,
      list: true,
      publicUrl: (path) => (pub ? pub + encodePath(checkPath(path)) : null),
    };
  }

  private req(path: string, method: string, init: RequestInit = {}, extra: Record<string, string> = {}): Promise<Response> {
    const url = method === 'GET' || method === 'HEAD' ? noCacheUrl(this.base + encodePath(path)) : this.base + encodePath(path);
    // No cookies: a Nextcloud session of the same browser must not be sent along.
    return doFetch(this.fetch, url, { credentials: 'omit', ...init, method, headers: { [TOKEN_HEADER]: this.token, ...extra } }, path);
  }

  /** The server's reason (`{"error": "quota"}`…) goes into the message: `PUT x: HTTP 503 (busy)`. */
  private async error(res: Response, what: string, path: string): Promise<StorageError> {
    if (res.status === 415) return new MediaRefused(path, { status: 415 });
    let code = '';
    try {
      const body = (await res.json()) as { error?: unknown };
      if (typeof body?.error === 'string' && /^[A-Za-z]{1,40}$/.test(body.error)) code = body.error;
    } catch {
      // not the app's JSON (a proxy's page, an HTML error of Nextcloud)
    }
    const e = httpError(res, what, path);
    if (code) e.message = `${e.message} (${code})`;
    return e;
  }

  /** A write, one at a time for this space, tried again while the server says `busy`. */
  private write(path: string, method: 'PUT' | 'DELETE', init: RequestInit, extra: Record<string, string>): Promise<Response> {
    return queued(this.base, async () => {
      for (let i = 0; ; i++) {
        const res = await this.req(path, method, init, extra);
        if (res.status !== 503 || i >= BUSY_RETRY_MS.length) return res;
        await new Promise((r) => setTimeout(r, BUSY_RETRY_MS[i]));
      }
    });
  }

  async get(path: string, opts: GetOptions = {}): Promise<GetResult | null> {
    const max = checkMaxBytes(opts.maxBytes);
    checkPath(path);
    return readOnceMore(async () => {
      const res = await this.req(path, 'GET', { cache: 'no-store' });
      if (res.status === 404) return null;
      if (!res.ok) throw await this.error(res, `GET ${path}`, path);
      const data = await readBody(res, path, max);
      const etag = res.headers.get('etag');
      if (!etag) throw new ProtocolError(`GET ${path}: no ETag`, { path });
      return { data, etag: normEtag(etag) };
    });
  }

  async head(path: string): Promise<HeadResult | null> {
    checkPath(path);
    return readOnceMore(async () => {
      const res = await this.req(path, 'HEAD', { cache: 'no-store' });
      if (res.status === 404) return null;
      if (!res.ok) throw await this.error(res, `HEAD ${path}`, path);
      const etag = res.headers.get('etag');
      const size = Number(res.headers.get('x-triangulair-size') ?? res.headers.get('content-length') ?? NaN);
      if (!etag || Number.isNaN(size)) throw new ProtocolError(`HEAD ${path}: no ETag or size`, { path });
      return { etag: normEtag(etag), size };
    });
  }

  async put(path: string, data: Uint8Array, opts: PutOptions = {}): Promise<{ etag: string }> {
    checkPath(path);
    // Always application/octet-stream: the files are encrypted, and Nextcloud would parse a JSON body.
    const h: Record<string, string> = { 'Content-Type': 'application/octet-stream' };
    if (opts.ifMatch !== undefined) h['If-Match'] = opts.ifMatch;
    if (opts.ifNoneMatch === '*') h['If-None-Match'] = '*';
    const body = copyBytes(data);
    const res = await this.write(path, 'PUT', { body }, h);
    if (res.status === 412) throw new PreconditionFailed(path, { status: 412 });
    if (!res.ok) throw await this.error(res, `PUT ${path}`, path);
    const etag = res.headers.get('etag');
    if (!etag) throw new ProtocolError(`PUT ${path}: no ETag`, { path });
    return { etag: normEtag(etag) };
  }

  async delete(path: string, opts: DeleteOptions = {}): Promise<void> {
    checkPath(path);
    const h: Record<string, string> = {};
    if (opts.ifMatch !== undefined) h['If-Match'] = opts.ifMatch;
    const res = await this.write(path, 'DELETE', {}, h);
    if (res.status === 412) throw new PreconditionFailed(path, { status: 412 });
    if (res.status === 404) {
      if (opts.ifMatch !== undefined) throw new PreconditionFailed(path, { status: 404, detail: 'missing' });
      return;
    }
    if (!res.ok) throw await this.error(res, `DELETE ${path}`, path);
  }

  async list(prefix: string): Promise<ListEntry[]> {
    checkPrefix(prefix);
    return readOnceMore(async () => {
      const url = noCacheUrl(`${this.listUrl}?prefix=${encodeURIComponent(prefix)}`);
      const res = await doFetch(this.fetch, url, { method: 'GET', credentials: 'omit', cache: 'no-store', headers: { [TOKEN_HEADER]: this.token, Accept: 'application/json' } }, prefix);
      if (!res.ok) throw await this.error(res, `LIST ${prefix || '/'}`, prefix);
      let body: unknown;
      try {
        body = JSON.parse(await readText(res, prefix));
      } catch (e) {
        throw new ProtocolError(`LIST ${prefix || '/'}: not JSON`, { path: prefix, cause: e });
      }
      const files = (body as { files?: unknown })?.files;
      if (!Array.isArray(files)) throw new ProtocolError(`LIST ${prefix || '/'}: no files`, { path: prefix });
      const out: ListEntry[] = [];
      for (const f of files as Record<string, unknown>[]) {
        if (typeof f?.['path'] !== 'string' || typeof f['etag'] !== 'string' || typeof f['size'] !== 'number') throw new ProtocolError('LIST: bad entry', { path: prefix });
        if (!f['path'].startsWith(prefix)) continue;
        out.push({ path: checkPath(f['path']), etag: normEtag(f['etag']), size: f['size'] });
      }
      return sortEntries(out);
    });
  }
}
