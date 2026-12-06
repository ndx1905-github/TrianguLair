/**
 * "Open the link from the clipboard", respecting the platform's clipboard privacy:
 *
 * - the clipboard is read silently only where the platform says it may be (web: the page already
 *   has the `clipboard-read` permission, so no prompt shows); the app then offers the link it found;
 * - everywhere else (a phone, a browser that would prompt) nothing is read until the user taps
 *   "Paste from the clipboard": the platform's own prompt or paste notice then shows, as expected.
 *   A phone only asks whether there is text at all (`hasStringAsync`, no notice, no content).
 *
 * Links this app copied itself (my own invitation, my own answer) are not offered back: opening
 * them is never what I want; nor those already opened or set aside. Nothing read is sent anywhere.
 */
import { Platform } from 'react-native';
import * as Clipboard from 'expo-clipboard';

import { classifyLink } from './classify';

/**
 * Links not to offer: the ones this app copied itself, opened from the clipboard already, or set
 * aside ("Not now"). Kept as short hashes (never the link: it may hold an invitation secret), in
 * memory, and on the web for this tab's session (a reload must not offer them again).
 */
const SESSION_KEY = 'tl-clipboard-known';
let known: Set<string> | null = null;

function hash(s: string): string {
  // FNV-1a, 32 bits: enough to recognize a link again, useless to recover it.
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(36);
}

function session(): Storage | null {
  try {
    return Platform.OS === 'web' && typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

function knownSet(): Set<string> {
  if (known) return known;
  known = new Set();
  try {
    const raw = session()?.getItem(SESSION_KEY);
    if (raw) for (const k of JSON.parse(raw) as unknown[]) if (typeof k === 'string') known.add(k);
  } catch {
    // Unreadable: start empty.
  }
  return known;
}

function keyOf(text: string): string | null {
  const c = classifyLink(text);
  if (!c) return null;
  return hash(`${c.kind}:${'fragment' in c ? c.fragment : 'fileUrl' in c ? c.fileUrl : c.text}`);
}

/** Marks the link in `text` as not to be offered from the clipboard again. */
export function rememberLink(text: string): void {
  const k = keyOf(text);
  if (!k) return;
  const set = knownSet();
  set.add(k);
  while (set.size > 50) set.delete(set.values().next().value!);
  try {
    session()?.setItem(SESSION_KEY, JSON.stringify([...set]));
  } catch {
    // Full or refused: memory only.
  }
}

function isKnown(text: string): boolean {
  const k = keyOf(text);
  return !!k && knownSet().has(k);
}

/** Copies a link (and remembers it: the app does not offer its own links back). */
export async function copyLink(text: string): Promise<void> {
  rememberLink(text);
  await Clipboard.setStringAsync(text);
}

/** Remembers text this app put in the clipboard by another way (the share sheet's copy fallback). */
export function rememberCopied(text: string): void {
  rememberLink(text);
}

/** Whether the clipboard can be read without any prompt or notice (web with the permission granted). */
export async function canReadSilently(): Promise<boolean> {
  if (Platform.OS !== 'web') return false;
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  if (!nav?.clipboard?.readText || !nav.permissions?.query) return false;
  try {
    const p = await nav.permissions.query({ name: 'clipboard-read' as PermissionName });
    return p.state === 'granted';
  } catch {
    return false;
  }
}

/** Whether "Paste from the clipboard" is worth showing (no content is read). */
export async function mayPaste(): Promise<boolean> {
  if (Platform.OS === 'web') return typeof navigator !== 'undefined' && !!navigator.clipboard?.readText;
  try {
    return await Clipboard.hasStringAsync();
  } catch {
    return false;
  }
}

/** Reads the clipboard (on a tap: the platform may prompt). Null when refused or empty. */
export async function readClipboard(): Promise<string | null> {
  try {
    const s = Platform.OS === 'web' ? await navigator.clipboard.readText() : await Clipboard.getStringAsync();
    return s && s.trim() ? s.slice(0, 40_000) : null;
  } catch {
    return null;
  }
}

/** The clipboard's TrianguLair link, read silently where allowed; null otherwise (or if it is mine). */
export async function silentClipboardLink(): Promise<string | null> {
  if (!(await canReadSilently())) return null;
  const s = await readClipboard();
  if (!s || !classifyLink(s) || isKnown(s)) return null;
  return s;
}
