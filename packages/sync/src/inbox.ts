// SPDX-License-Identifier: MPL-2.0
/**
 * The inboxes of my personal links (personal-links.ts), on my own storage: `inbox/<link id>/`.
 * Suggestions arrive there through the link's drop (a Nextcloud upload-only share of that folder,
 * an S3 POST policy for that prefix), or from a suggestion link I opened on one of my devices
 * (`storeSuggestion` writes it there, so that all my devices see it). Nothing here touches my list:
 * the app shows what `readSuggestions` returns, and the owner adds or refuses each one
 * (`dropSuggestion` then deletes its file).
 */
import { NotFound, TooLarge, type StorageAdapter } from '@triangulair/storage';
import type { ContactBook, PersonalLinkInfo } from './contacts.ts';
import {
  MAX_INBOX_FILES,
  MAX_SEALED_BYTES,
  SuggestionError,
  inboxKeyPair,
  inboxPrefix,
  isInboxFile,
  newInboxFile,
  openSuggestion,
  type Suggestion,
} from './personal-links.ts';

export interface ReceivedSuggestion {
  /** The personal link it came through, its list and the name I gave the link. */
  link: string;
  list: string;
  linkName: string;
  /** Its file in the link's inbox (`inbox/<link>/<file>`). */
  file: string;
  /** When it was sent (ms), from its file name (written by the sender: a hint only), or null. */
  received: number | null;
  suggestion: Suggestion;
}

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** Reads the inboxes of my live personal links (of `listId`, or all). Junk files (not sealed to the link's inbox key, too big, malformed) are deleted. */
export async function readSuggestions(book: ContactBook, storage: StorageAdapter, listId?: string): Promise<ReceivedSuggestion[]> {
  if (!storage.capabilities.list) return [];
  const out: ReceivedSuggestion[] = [];
  for (const l of book.personalLinks(listId)) {
    let entries;
    try {
      entries = await storage.list(inboxPrefix(l.id));
    } catch (e) {
      if (e instanceof NotFound) continue;
      throw e;
    }
    const files = entries
      .map((e) => ({ ...e, name: nameOf(e.path) }))
      .filter((e) => isInboxFile(e.name))
      .sort((a, b) => (a.name < b.name ? -1 : 1))
      .slice(0, MAX_INBOX_FILES);
    const keys = inboxKeyPair(l.inbox);
    for (const f of files) {
      const path = inboxPrefix(l.id) + f.name;
      if (f.size > MAX_SEALED_BYTES) {
        await storage.delete(path).catch(() => undefined);
        continue;
      }
      let got;
      try {
        got = await storage.get(path, { maxBytes: MAX_SEALED_BYTES });
      } catch (e) {
        if (e instanceof TooLarge) {
          await storage.delete(path).catch(() => undefined);
          continue;
        }
        throw e;
      }
      if (!got) continue;
      let suggestion: Suggestion;
      try {
        suggestion = openSuggestion(got.data, keys);
      } catch (e) {
        if (e instanceof SuggestionError) {
          await storage.delete(path).catch(() => undefined);
          continue;
        }
        throw e;
      }
      const ms = parseInt(f.name.split('-')[0]!, 36);
      out.push({ link: l.id, list: l.list, linkName: l.name, file: f.name, received: Number.isSafeInteger(ms) && ms > 1.5e12 && ms < Date.now() + 86400_000 ? ms : null, suggestion });
    }
  }
  return out;
}

/** Deletes a processed suggestion (added or refused). */
export async function dropSuggestion(storage: StorageAdapter, linkId: string, file: string): Promise<void> {
  if (!isInboxFile(file)) throw new Error('inbox: bad file name');
  await storage.delete(inboxPrefix(linkId) + file).catch((e) => {
    if (!(e instanceof NotFound)) throw e;
  });
}

/**
 * A suggestion link opened on my device: finds the personal link whose inbox key opens it and
 * writes it to that inbox. Throws SuggestionError('notForMe') when none of my live links opens it
 * (a revoked link, someone else's list).
 */
export async function storeSuggestion(book: ContactBook, storage: StorageAdapter, sealed: Uint8Array, now = Date.now()): Promise<{ link: PersonalLinkInfo; file: string; suggestion: Suggestion }> {
  for (const l of book.personalLinks()) {
    let suggestion: Suggestion;
    try {
      suggestion = openSuggestion(sealed, inboxKeyPair(l.inbox));
    } catch (e) {
      if (e instanceof SuggestionError && e.problem === 'notForMe') continue;
      throw e;
    }
    const files = storage.capabilities.list ? await storage.list(inboxPrefix(l.id)).catch(() => []) : [];
    if (files.length >= MAX_INBOX_FILES) throw new SuggestionError('tooLarge');
    const file = newInboxFile(now);
    await storage.put(inboxPrefix(l.id) + file, sealed);
    return { link: l, file, suggestion };
  }
  throw new SuggestionError('notForMe');
}

/** Removes a revoked link's inbox files (its key is gone: they can no longer be opened). */
export async function clearInbox(storage: StorageAdapter, linkId: string): Promise<void> {
  if (!storage.capabilities.list) return;
  const entries = await storage.list(inboxPrefix(linkId)).catch(() => []);
  for (const e of entries) await storage.delete(e.path).catch(() => undefined);
}
