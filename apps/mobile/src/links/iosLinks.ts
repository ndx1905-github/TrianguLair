/**
 * Links on an iPhone or iPad (spec "Opening any link"): iOS opens every link in Safari (or the
 * browser tab it came from), never in the web app installed on the home screen, and the two keep
 * separate storage. An invitation, a device link or a list link continued in Safari would start a
 * second, empty TrianguLair there. So:
 *
 * - a TrianguLair action link opened in an iOS browser tab (not the installed app) first says how
 *   to paste it into the installed app (contacts/LinkOpener.tsx, links/IosLinkWarning.tsx);
 * - in the installed app on iOS, the map offers to paste a copied link (links/ClipboardLinkPrompt.tsx);
 * - a shared action link carries a short note for iPhone recipients (contacts/ui.tsx LinkActions).
 *
 * Pure (no React Native): shared with plain Node tests.
 */
import { classifyLink, type LinkKind } from './classify';

/** What the page knows about its browser (from `navigator` and `matchMedia`). */
export interface BrowserInfo {
  userAgent: string;
  /** `navigator.maxTouchPoints`: iPadOS presents itself as a Mac, with touch. */
  maxTouchPoints?: number;
  /** `matchMedia('(display-mode: standalone)').matches` (or fullscreen). */
  displayModeStandalone?: boolean;
  /** `navigator.standalone`: Safari's own flag for a home-screen web app. */
  navigatorStandalone?: boolean;
}

/** iPhone, iPod or iPad (also iPadOS, which reports a Mac user agent but has a touch screen). */
export function isIos(b: BrowserInfo): boolean {
  if (/\b(iPhone|iPad|iPod)\b/.test(b.userAgent)) return true;
  return /\bMacintosh\b/.test(b.userAgent) && (b.maxTouchPoints ?? 0) > 1;
}

/** Running as the installed home-screen web app (not a browser tab). */
export function isStandalone(b: BrowserInfo): boolean {
  return b.displayModeStandalone === true || b.navigatorStandalone === true;
}

/** A browser tab on iOS (Safari or another browser): its storage is not the installed app's. */
export function isIosBrowserTab(b: BrowserInfo): boolean {
  return isIos(b) && !isStandalone(b);
}

/** The installed home-screen web app on iOS (where links from other apps never arrive by themselves). */
export function isIosInstalledApp(b: BrowserInfo): boolean {
  return isIos(b) && isStandalone(b);
}

/**
 * Links that act on my data (an invitation, a friend's answer, a list to follow, a community map,
 * adding a device): opened in the wrong storage they create or change the wrong TrianguLair.
 * Public pages and public files are only read: they are fine in any browser tab.
 */
const ACTION_KINDS: ReadonlySet<LinkKind> = new Set<LinkKind>(['invitation', 'return', 'list', 'community', 'device', 'device-request']);

export function isActionKind(kind: LinkKind): boolean {
  return ACTION_KINDS.has(kind);
}

/** Whether `text` holds a TrianguLair action link. */
export function isActionLink(text: string | null | undefined): boolean {
  if (!text) return false;
  const c = classifyLink(text);
  return !!c && isActionKind(c.kind);
}

/** Show the "paste it into the installed app" card before opening this link here? */
export function shouldWarnIosLink(b: BrowserInfo, link: string | null | undefined): boolean {
  return isIosBrowserTab(b) && isActionLink(link);
}

/** A shared message, with the note for iPhone recipients when it carries an action link. */
export function withIphoneNote(message: string, link: string, note: string): string {
  if (!note || !isActionLink(link) || message.includes(note)) return message;
  return `${message}\n\n${note}`;
}

/** This page's browser (web); null elsewhere (a native app opens its own links). */
export function currentBrowser(): BrowserInfo | null {
  if (typeof navigator === 'undefined' || typeof navigator.userAgent !== 'string') return null;
  let displayModeStandalone = false;
  try {
    displayModeStandalone =
      typeof window !== 'undefined' &&
      !!window.matchMedia &&
      (window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: fullscreen)').matches);
  } catch {
    // No matchMedia: not standalone.
  }
  return {
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    displayModeStandalone,
    navigatorStandalone: (navigator as { standalone?: boolean }).standalone === true,
  };
}
