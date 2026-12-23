/**
 * Links in comments: the http(s) addresses in a text (and bare "www." ones, opened as https), cut
 * out as parts to draw as links (LinkifiedText.tsx). Only http and https are ever made links:
 * `javascript:`, `data:` and other schemes stay plain text. Punctuation that ends a sentence after
 * an address (".", ",", "!", a closing bracket with no opening one in the address…) is not part of
 * it. A very long address is shown shortened; its link keeps all of it. Pure, unit-tested.
 */
export type TextPart = { kind: 'text'; text: string } | { kind: 'link'; text: string; href: string; display: string };

/** Longer addresses are shown cut, with "…" in the middle. */
export const MAX_LINK_CHARS = 48;

const CANDIDATE = /(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;
const TRAILING = new Set(['.', ',', ';', ':', '!', '?', '…', '\u201D', '\u2019', '\u00BB']);
const PAIRS: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

const count = (s: string, ch: string) => s.split(ch).length - 1;

/** The address without the punctuation that follows it in the sentence. */
function trimTrailing(s: string): string {
  for (;;) {
    const last = s[s.length - 1];
    if (last === undefined) return s;
    if (TRAILING.has(last)) {
      s = s.slice(0, -1);
      continue;
    }
    const open = PAIRS[last];
    if (open && count(s, last) > count(s, open)) {
      s = s.slice(0, -1);
      continue;
    }
    return s;
  }
}

/** The safe link for an address found in a text, or null. */
export function safeHref(raw: string): string | null {
  const href = /^www\./i.test(raw) ? `https://${raw}` : raw;
  try {
    const u = new URL(href);
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) return null;
    // A host must look like one (a dot, or localhost): "www." alone is not a link.
    if (!u.hostname.includes('.') && u.hostname !== 'localhost') return null;
    if (u.hostname.startsWith('.') || u.hostname.endsWith('.')) return null;
    return href;
  } catch {
    return null;
  }
}

/** How a link is shown: the address as written, cut in the middle when very long. */
export function shortLink(s: string, max = MAX_LINK_CHARS): string {
  if (s.length <= max) return s;
  const tail = Math.floor(max / 3);
  return `${s.slice(0, max - tail - 1)}…${s.slice(s.length - tail)}`;
}

/** The text cut into plain parts and links (a text with no link: one plain part, or none if empty). */
export function linkify(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let plainFrom = 0;
  const push = (to: number) => {
    if (to > plainFrom) parts.push({ kind: 'text', text: text.slice(plainFrom, to) });
  };
  for (const m of text.matchAll(CANDIDATE)) {
    const start = m.index ?? 0;
    // Part of a longer word ("xhttp://…", "a.www.b", "user@www.…"), or the address of a scheme
    // that is not http(s) ("javascript:https://…" is not a link either).
    const before = text[start - 1];
    if (before !== undefined && /[\p{L}\p{N}_@.\/:\-+]/u.test(before)) continue;
    const raw = trimTrailing(m[0]);
    const href = safeHref(raw);
    if (!href) continue;
    push(start);
    parts.push({ kind: 'link', text: raw, href, display: shortLink(raw) });
    plainFrom = start + raw.length;
  }
  push(text.length);
  return parts;
}

/** Whether a text has a link at all. */
export function hasLink(text: string): boolean {
  return linkify(text).some((p) => p.kind === 'link');
}
