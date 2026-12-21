/**
 * The web page of a personal link (`https://<app>/v#p.…`; spec "Personal links and suggestions";
 * @triangulair/sync personal-links.ts): the visitor has no account. The page reads the author's
 * index and the list's packs anonymously at the author's read address, opens them with the link's
 * key, and shows them like a public file (the same defensive parser, viewer/publicFile.ts). From
 * there the visitor can suggest a place or a comment: sealed to the author's inbox key, uploaded to
 * the link's drop when it has one, else handed back as a suggestion link (`/s#…`) to send to the
 * author.
 *
 * Pure apart from `fetch` (injected), unit-tested.
 */
import { ready } from '@triangulair/crypto';
import { HttpsReadOnlyAdapter, type FetchLike } from '@triangulair/storage';
import {
  ListGoneError,
  ListLinkError,
  SuggestionError,
  listsReady,
  newInboxFile,
  parsePersonalLinkFragment,
  previewPersonalLink,
  s3DropFields,
  sealSuggestion,
  suggestionLinkFragment,
  type ListPreview,
  type PersonalLink,
  type Suggestion,
} from '@triangulair/sync';

import { parseViewerFile, type ViewerFile } from './publicFile';

export type PersonalLoad =
  | { kind: 'ok'; link: PersonalLink; file: ViewerFile; listId: string }
  | { kind: 'gone'; gone: 'deleted' | 'link-dead' }
  | { kind: 'badLink' }
  | { kind: 'unreachable' };

/** The preview as a public lists file, read by the public page's own parser (bounded, cleaned). */
export function previewAsFile(p: ListPreview): ViewerFile {
  const doc = {
    type: 'FeatureCollection',
    triangulair: {
      kind: 'public-lists',
      ...(p.author && { author: p.author }),
      lists: [{ id: p.listId, name: p.name, ...(p.description && { description: p.description }), ...(p.updated && { updated: p.updated }) }],
    },
    features: p.features.map((f) => {
      const { comment_lang, comment_tr, ...props } = f.properties;
      return {
        type: 'Feature',
        id: `${p.listId}/${f.id}`,
        geometry: f.geometry,
        properties: { ...props, list: p.listId },
        ...((comment_lang || comment_tr) && { triangulair: { ...(comment_lang && { comment_lang }), ...(comment_tr && { comment_tr }) } }),
      };
    }),
  };
  return parseViewerFile(JSON.stringify(doc));
}

export async function loadPersonal(fragment: string, opts: { fetch?: FetchLike } = {}): Promise<PersonalLoad> {
  // This page mounts nothing of the app: libsodium is readied here.
  await ready();
  await listsReady();
  try {
    parsePersonalLinkFragment(fragment);
  } catch {
    return { kind: 'badLink' };
  }
  try {
    const { link, preview } = await previewPersonalLink(fragment, {
      readAdapter: (location) => new HttpsReadOnlyAdapter({ baseUrl: location, ...(opts.fetch && { fetch: opts.fetch }) }),
    });
    return { kind: 'ok', link, file: previewAsFile(preview), listId: preview.listId };
  } catch (e) {
    if (e instanceof ListGoneError) return { kind: 'gone', gone: e.gone };
    if (e instanceof ListLinkError) return { kind: 'badLink' };
    return { kind: 'unreachable' };
  }
}

export type SendResult = { kind: 'sent' } | { kind: 'link'; url: string } | { kind: 'tooLarge' } | { kind: 'invalid' };

/** `https://<app>/s#<sealed>`: the suggestion link the visitor sends to the author. */
export function suggestionLink(sealed: Uint8Array, appOrigin: string): string {
  return `${appOrigin.replace(/\/+$/, '')}/s#${suggestionLinkFragment(sealed)}`;
}

/**
 * Seals a suggestion to the author and sends it: to the link's drop (Nextcloud file drop: PUT;
 * S3: POST form), or, without a drop or when the upload fails, as a suggestion link.
 */
export async function sendSuggestion(link: PersonalLink, s: Suggestion, appOrigin: string, opts: { fetch?: FetchLike; now?: number } = {}): Promise<SendResult> {
  let sealed: Uint8Array;
  try {
    sealed = sealSuggestion(s, link.inbox);
  } catch (e) {
    if (e instanceof SuggestionError) return { kind: e.problem === 'tooLarge' ? 'tooLarge' : 'invalid' };
    throw e;
  }
  const f: FetchLike = opts.fetch ?? ((i, init) => globalThis.fetch(i, init));
  const d = link.drop;
  if (d) {
    const file = newInboxFile(opts.now);
    try {
      let res: Response;
      const body = new Blob([sealed as BlobPart], { type: 'application/octet-stream' });
      if (d.kind === 'webdav') {
        res = await f(d.url + file, { method: 'PUT', body, credentials: 'omit', referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/octet-stream' } });
      } else {
        const form = new FormData();
        for (const [k, v] of s3DropFields(d, file)) form.append(k, v);
        form.append('file', body, file);
        res = await f(d.url, { method: 'POST', body: form, credentials: 'omit', referrerPolicy: 'no-referrer' });
      }
      if (res.ok) return { kind: 'sent' };
    } catch {
      // No answer (CORS, offline): the suggestion link instead.
    }
  }
  return { kind: 'link', url: suggestionLink(sealed, appOrigin) };
}
