/**
 * Who translates a comment for the reader, automatically: a small provider abstraction, so that
 * another way to translate can be added (for example a friend's own server, offered by the
 * TrianguLair Nextcloud app) without touching the screens.
 *
 * Built in, in this order of preference:
 * 1. `on-device`: the browser's Translator API, when the language pair is ready on this device
 *    (a model download needs a tap: then the reader gets the "Translate" action instead);
 * 2. `my-server`: my own Nextcloud, which calls the Ollama server I set in Nextcloud › Settings ›
 *    TrianguLair (myServer.ts, registered by agent.tsx with priority 15);
 * 3. `ollama`: an Ollama server my browser calls directly (Settings › Translation › Advanced);
 * 4. `owner-server`: for a friend's comment only, that friend's own server when they share it
 *    with me (Nextcloud app, ownerServer.ts, registered by agent.tsx with `commentAuthorProvider`).
 *
 * Privacy rule (spec "Privacy: what runs where"): a comment is sent to an Ollama server only if
 * that server is the reader's own (this device's setting, scope `'mine'`), or, through a provider
 * added later (`registerTranslationProvider`), the comment author's own server for that author's
 * comments only (scope `{ author }`). Every request carries its `author` (null: one of my own
 * comments; a friend's owner id; `public` for a comment on a public page); `chooseProvider` applies
 * the scope rule before asking a provider, and tries the reader's own providers first (on-device,
 * then my server, then my browser's Ollama), then an author's own server for their comments.
 */
import type { TranslationProvider as CommentAuthorProvider } from './provider';
import { onDeviceAvailability, translateOnDevice } from './onDevice';
import { ollamaConfig, ollamaTranslate } from './ollama';
import { sameLanguage } from './languages';

export interface TranslationRequest {
  text: string;
  source: string;
  target: string;
  /** Whose comment: null for mine, a friend's owner id, or 'public' (a public page). */
  author: string | null;
  signal?: AbortSignal;
  /** The translation so far, as it streams in (providers that stream). */
  onPartial?: (text: string) => void;
}

/**
 * `'mine'`: the reader's own device or server (any comment the reader can read). `{ author }`: that
 * person's own server, for their comments only. `'comment-author'`: a provider that serves, for each
 * comment, only the server of the friend who WROTE it (ownerServer.ts: the share in that friend's
 * own packs); never my own comments, never a public page's.
 */
export type ProviderScope = 'mine' | { author: string } | 'comment-author';

export interface TranslationProvider {
  /** Stable id (`on-device`, `ollama`, …): also the key of its label (`translation.by.<id>`). */
  id: string;
  /** Who it belongs to (see the module comment). */
  scope: ProviderScope;
  /** Whether it can translate this request now, automatically (no tap needed). */
  canTranslate(req: TranslationRequest): Promise<boolean>;
  translate(req: TranslationRequest): Promise<string>;
}

/** The scope rule: may this provider see this comment? */
export function allowedFor(p: Pick<TranslationProvider, 'scope'>, req: Pick<TranslationRequest, 'author'>): boolean {
  if (p.scope === 'mine') return true;
  if (req.author === null || req.author === 'public') return false;
  return p.scope === 'comment-author' || p.scope.author === req.author;
}

export const onDeviceProvider: TranslationProvider = {
  id: 'on-device',
  scope: 'mine',
  async canTranslate(req) {
    return (await onDeviceAvailability(req.source, req.target)) === 'available';
  },
  translate: (req) => translateOnDevice(req.text, req.source, req.target, { ...(req.signal && { signal: req.signal }) }),
};

export const ollamaProvider: TranslationProvider = {
  id: 'ollama',
  scope: 'mine',
  async canTranslate() {
    return ollamaConfig() !== null;
  },
  translate(req) {
    const c = ollamaConfig();
    if (!c) return Promise.reject(new Error('no Ollama server'));
    return ollamaTranslate(c, req.text, req.source, req.target, { ...(req.signal && { signal: req.signal }), ...(req.onPartial && { onPartial: req.onPartial }) });
  },
};

/**
 * A provider of provider.ts's small interface (the friend's-server provider, ownerServer.ts),
 * plugged in here with scope `'comment-author'`: it is asked only for a friend's comment, with that
 * friend as `author`, and checks itself that it has that friend's share.
 */
export function commentAuthorProvider(p: CommentAuthorProvider): TranslationProvider {
  const of = (req: TranslationRequest) => ({ text: req.text, source: req.source, target: req.target, author: req.author ?? '' });
  return {
    id: p.id,
    scope: 'comment-author',
    canTranslate: async (req) => !!req.author && req.author !== 'public' && p.canTranslate(of(req)),
    translate: async (req) => (await p.translate(of(req), req.signal)).text,
  };
}

const extra: { p: TranslationProvider; priority: number }[] = [];

/**
 * Adds a provider (lower `priority` first among the same scope; the built-in ones are 10 and 20;
 * my own providers always come before other people's). Returns a function that removes it. For
 * example a friend's own server (the Nextcloud app's proxy) with `scope: { author: <their owner id> }`.
 */
export function registerTranslationProvider(p: TranslationProvider, priority = 30): () => void {
  const e = { p, priority };
  extra.push(e);
  return () => {
    const i = extra.indexOf(e);
    if (i >= 0) extra.splice(i, 1);
  };
}

/** Every provider, in order of preference. */
export function translationProviders(): TranslationProvider[] {
  return orderProviders([{ p: onDeviceProvider, priority: 10 }, { p: ollamaProvider, priority: 20 }, ...extra]);
}

/** My own providers first (by priority), then other people's (by priority). */
export function orderProviders(list: readonly { p: TranslationProvider; priority: number }[]): TranslationProvider[] {
  const rank = (e: { p: TranslationProvider; priority: number }) => (e.p.scope === 'mine' ? 0 : 1);
  return [...list].sort((a, b) => rank(a) - rank(b) || a.priority - b.priority).map((e) => e.p);
}

/** The first provider that may (scope) and can (now, automatically) translate this request, or null. */
export async function chooseProvider(req: TranslationRequest, providers: readonly TranslationProvider[] = translationProviders()): Promise<TranslationProvider | null> {
  if (!req.text.trim() || sameLanguage(req.source, req.target)) return null;
  const ordered = [...providers.filter((p) => p.scope === 'mine'), ...providers.filter((p) => p.scope !== 'mine')];
  for (const p of ordered) {
    if (!allowedFor(p, req)) continue;
    try {
      if (await p.canTranslate(req)) return p;
    } catch {
      // A provider that fails to answer is skipped.
    }
  }
  return null;
}

/** Whether some provider could translate comments automatically here (the setting's default). */
export function anyAutomaticTranslator(): boolean {
  return ollamaConfig() !== null || extra.length > 0 || typeof (globalThis as { Translator?: unknown }).Translator !== 'undefined';
}
