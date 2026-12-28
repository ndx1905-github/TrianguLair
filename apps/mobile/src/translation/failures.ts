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
  if (e instanceof OllamaError) return e.problem !== 'empty' && !(e.problem === 'http' && e.status !== undefined && e.status < 500);
  if (e instanceof Error && (e.name === 'AbortError' || e.name === 'TypeError' || e.message === 'no translator')) return true;
  return false;
}

/** A refusal by my server that belongs to this text (its length, its language): given up or counted against it. */
export function itemErrorOf(e: unknown, source: string): ItemError | null {
  if (!(e instanceof OwnerServerError)) return null;
  if (e.problem === 'tooLong' || e.status === 413) return new ItemError('tooLong', true);
  if (e.detail?.code === 'languageNotOffered' || e.status === 422) return new ItemError(source ? 'unsupportedLang' : 'unknownLang', true);
  if (e.status === 400) return new ItemError(source ? 'unsupportedLang' : 'unknownLang', false, true);
  if (e.detail?.textOnly || e.problem === 'empty') return new ItemError('error', false, false, e.message);
  return null;
}
