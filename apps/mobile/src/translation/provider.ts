/**
 * A source of translations for a comment I read (reader auto-translation).
 *
 * The small interface of the friend's-server provider (ownerServer.ts). The reader auto-translation
 * uses providers.ts, which plugs such a provider in with `commentAuthorProvider` (scope
 * `'comment-author'`: only for the comments that friend wrote, after my own translators).
 */

/** One comment to translate, and who wrote it. */
export interface CommentToTranslate {
  text: string;
  /** Language of the comment (BCP-47), when known. */
  source?: string | null;
  /** The reader's language (BCP-47). */
  target: string;
  /**
   * The owner id of who WROTE the comment (a friend's own save: that friend), never who merely
   * shared or forwarded it. A provider tied to a person serves only that person's comments.
   */
  author: string;
}

export interface TranslationResult {
  text: string;
  /** What translated it, for the label under the translation. */
  via: { kind: 'on-device' } | { kind: 'ollama' } | { kind: 'owner-server'; owner: string };
}

export interface TranslationProvider {
  readonly id: string;
  /** Whether this provider can translate this comment now (cheap, no network). */
  canTranslate(c: CommentToTranslate): boolean;
  translate(c: CommentToTranslate, signal?: AbortSignal): Promise<TranslationResult>;
}

/** The first provider, in order of preference, that can translate this comment (or null). */
export function pickProvider(providers: readonly TranslationProvider[], c: CommentToTranslate): TranslationProvider | null {
  return providers.find((p) => p.canTranslate(c)) ?? null;
}
