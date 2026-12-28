/**
 * Translating a friend's comment with that friend's own server ("Share my Ollama with my friends
 * to translate my comments", docs/nextcloud-app.md): the friend's Nextcloud calls the friend's
 * private Ollama for me. The friend's packs give me `{url, token}` (packages/sync,
 * translate-share.ts); I send the comment there, with the token, and nothing else (no cookie, no
 * referrer, no account).
 *
 * Only for a comment that friend WROTE (their own save): never a third party's comment, which would
 * spend the friend's quota on someone else's words and send that person's text to the friend's
 * server. The token belongs to the author it came from: `shareOf(author)` is read from the
 * author's own packs, so a comment by someone who shares no server with me gets no provider.
 *
 * Used by the reader auto-translation when nothing translates on this device (or first, when I
 * prefer it); the label says "Translated by <friend>'s server".
 */
import type { TranslateShare } from '@triangulair/sync';

import type { CommentToTranslate, TranslationProvider, TranslationResult } from './provider';

export const OWNER_SERVER_TIMEOUT_MS = 60_000;
/** The server refuses longer texts anyway (the owner's limit, 2000 characters by default). */
export const OWNER_SERVER_MAX_CHARS = 10_000;

export type OwnerServerProblem = 'unauthorized' | 'off' | 'tooLong' | 'limit' | 'unavailable' | 'timeout' | 'unreachable' | 'http' | 'empty';

/**
 * What the server said about a failure (TranslateController: `{error, message, url?, model?,
 * status?}`): its error code, its message (English), the Ollama address as that server sees it, the
 * model, the HTTP status Ollama answered.
 */
export interface OwnerServerDetail {
  code?: string;
  message?: string;
  url?: string;
  model?: string;
  status?: number;
  /** Why my Nextcloud's own translation failed (a failed task's message, no worker ran it). */
  nextcloudError?: string;
  /** The failure is this text's only (my Nextcloud's translation ran and failed on it, or took too long): the source itself works. */
  textOnly?: boolean;
  /** No answer could be read (myServer.ts): `cors` the server answers but does not let this site read it, `network` nothing gets through. */
  reach?: 'cors' | 'network';
}

/** The detail of a refusal's JSON body, or undefined. */
export async function detailOf(res: Response): Promise<OwnerServerDetail | undefined> {
  let j: unknown;
  try {
    j = await res.json();
  } catch {
    return undefined;
  }
  if (!j || typeof j !== 'object') return undefined;
  const o = j as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 300) : undefined);
  const d: OwnerServerDetail = {
    ...(str(o['error']) && { code: str(o['error']) }),
    ...(str(o['message']) && { message: str(o['message']) }),
    ...(str(o['url']) && { url: str(o['url']) }),
    ...(str(o['model']) && { model: str(o['model']) }),
    ...(str(o['nextcloudError']) && { nextcloudError: str(o['nextcloudError']) }),
    ...(typeof o['status'] === 'number' && Number.isInteger(o['status']) && { status: o['status'] as number }),
    ...(o['textOnly'] === true && { textOnly: true }),
  };
  return Object.keys(d).length ? d : undefined;
}

export class OwnerServerError extends Error {
  constructor(readonly problem: OwnerServerProblem, readonly status?: number, readonly detail?: OwnerServerDetail) {
    super(`owner server: ${problem}${status ? ` (${status})` : ''}`);
    this.name = 'OwnerServerError';
  }
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** The error code of a refusal by the friend's server. */
export function problemOf(status: number): OwnerServerProblem {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'off';
  if (status === 413) return 'tooLong';
  if (status === 429) return 'limit';
  if (status === 504) return 'timeout';
  if (status === 502 || status === 503) return 'unavailable';
  return 'http';
}

/** Asks `share`'s server for a translation of `text`. */
export async function ownerServerTranslate(
  share: TranslateShare,
  text: string,
  target: string,
  source?: string | null,
  opts: { signal?: AbortSignal; timeoutMs?: number; fetch?: Fetch } = {},
): Promise<string> {
  const f: Fetch = opts.fetch ?? ((u, i) => fetch(u, i));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? OWNER_SERVER_TIMEOUT_MS);
  const onAbort = () => ctrl.abort();
  opts.signal?.addEventListener('abort', onAbort);
  let res: Response;
  try {
    res = await f(share.url, {
      method: 'POST',
      // The token in its own header (Nextcloud would try an `Authorization: Bearer` as a login of its own).
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-TrianguLair-Token': share.token },
      body: JSON.stringify({ text, target, ...(source && { source }) }),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal: ctrl.signal,
    });
  } catch (e) {
    if (opts.signal?.aborted) throw e;
    throw new OwnerServerError(ctrl.signal.aborted ? 'timeout' : 'unreachable');
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
  if (!res.ok) throw new OwnerServerError(problemOf(res.status), res.status);
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new OwnerServerError('http', res.status);
  }
  const out = body && typeof body === 'object' && typeof (body as { text?: unknown }).text === 'string' ? (body as { text: string }).text.trim() : '';
  if (!out) throw new OwnerServerError('empty');
  return out.slice(0, 20_000);
}

export interface OwnerServerDeps {
  /** My own owner id: my comments are never sent to anyone's server. */
  me: string;
  /** The translation share in `owner`'s own packs, or null (SyncController.friendTranslate). */
  shareOf: (owner: string) => TranslateShare | null;
  fetch?: Fetch;
}

/** The provider: a friend's server, for the comments that friend wrote. */
export function ownerServerProvider(d: OwnerServerDeps): TranslationProvider {
  const shareFor = (c: CommentToTranslate): TranslateShare | null => {
    if (!c.author || c.author === d.me || !c.text.trim() || c.text.length > OWNER_SERVER_MAX_CHARS) return null;
    if (c.source && c.source.split('-')[0]!.toLowerCase() === c.target.split('-')[0]!.toLowerCase()) return null;
    return d.shareOf(c.author);
  };
  return {
    id: 'owner-server',
    canTranslate: (c) => shareFor(c) !== null,
    async translate(c, signal): Promise<TranslationResult> {
      const share = shareFor(c);
      if (!share) throw new OwnerServerError('unauthorized');
      const text = await ownerServerTranslate(share, c.text, c.target, c.source, { ...(signal && { signal }), ...(d.fetch && { fetch: d.fetch }) });
      return { text, via: { kind: 'owner-server', owner: c.author } };
    },
  };
}
