/**
 * Which failures of the background queue (background.ts, agent.tsx) are the translation source's
 * (the whole queue waits; the item is not held responsible) and which belong to the item (its
 * length, its language, a failure on this text only: counted against it, or given up at once).
 */
import { ItemError } from './background';
import { OllamaError } from './ollama';
import { OwnerServerError } from './ownerServer';

/**
 * A failure of the translation source as a whole (offline, unreachable, its limit, not set up…):
 * the whole queue waits, and it does not count against the item (background.ts).
 */
export function sourceFailure(e: unknown): boolean {
  if (e instanceof ItemError) return false;
  if (e instanceof OwnerServerError) {
    if (e.detail?.textOnly) return false;
    return e.problem === 'unreachable' || e.problem === 'timeout' || e.problem === 'unavailable' || e.problem === 'limit' || e.problem === 'unauthorized' || e.problem === 'off';
  }
  if (e instanceof OllamaError) return e.problem !== 'empty' && e.problem !== 'unknownLang' && !(e.problem === 'http' && e.status !== undefined && e.status < 500);
  if (e instanceof Error && (e.name === 'AbortError' || e.name === 'TypeError' || e.message === 'no translator')) return true;
  return false;
}

/**
 * A refusal that belongs to this text (its length, its language): given up or counted against it.
 * Asked to detect the language (no source), the source saying it cannot tell is final: « non
 * traduisible : langue inconnue ».
 */
export function itemErrorOf(e: unknown, source: string): ItemError | null {
  if (e instanceof OllamaError && e.problem === 'unknownLang') return new ItemError('unknownLang', true);
  if (!(e instanceof OwnerServerError)) return null;
  if (e.problem === 'tooLong' || e.status === 413) return new ItemError('tooLong', true);
  if (e.detail?.code === 'languageNotOffered' || e.status === 422) return new ItemError(source ? 'unsupportedLang' : 'unknownLang', true);
  if (e.status === 400) return new ItemError(source ? 'unsupportedLang' : 'unknownLang', false, true);
  if (e.detail?.textOnly || e.problem === 'empty') return new ItemError('error', false, false, e.message);
  return null;
}

/** Codes a source gives when it cannot tell a text's language. */
export const undeterminedLang = (code: string): boolean => ['und', 'zxx', 'mul', 'xx'].includes(code.split('-')[0]!.toLowerCase());

/**
 * What the queue does with a text of unknown language (no source language: an unlisted language,
 * or mixed): `detect` (my server, an Ollama server: they detect it and tell its code); `wait` (no
 * working source: not translated now, nothing given up); or, for the browser's translator, which
 * needs the language to start with, an ItemError: « non traduisible : langue inconnue ».
 */
export function unknownLanguageRoute(active: 'my-server' | 'on-device' | 'ollama' | null, usable: boolean): 'detect' | 'wait' | ItemError {
  if (!active || !usable) return 'wait';
  if (active === 'on-device') return new ItemError('unknownLang', true);
  return 'detect';
}
