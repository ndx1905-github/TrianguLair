/**
 * The bottom tab bar (Map, Places, Friends & lists, What's new, Settings): which tab a route is,
 * and how a tap moves there. The tabs are ordinary routes of the root stack (their addresses and
 * deep links are unchanged): the map stays at the bottom of the stack, another tab sits on top of
 * it, and moving between two other tabs replaces the top one. Pure, unit-tested.
 */
export type TabKey = 'map' | 'places' | 'friends' | 'whatsnew' | 'settings';

export interface TabDef {
  key: TabKey;
  href: '/' | '/list' | '/lists' | '/whatsnew' | '/settings';
  /** A text glyph (no icon font in the app): shown above the label. */
  icon: string;
  label: string;
}

export const TABS: readonly TabDef[] = [
  { key: 'map', href: '/', icon: '◉', label: 'tab.map' },
  { key: 'places', href: '/list', icon: '☰', label: 'tab.places' },
  { key: 'friends', href: '/lists', icon: '☺', label: 'tab.friends' },
  { key: 'whatsnew', href: '/whatsnew', icon: '✦', label: 'tab.whatsnew' },
  { key: 'settings', href: '/settings', icon: '⚙', label: 'tab.settings' },
];

/** The tab a route is (the bar shows on these routes only), from expo-router's pathname. */
export function tabForPath(pathname: string | null | undefined): TabKey | null {
  const p = (pathname ?? '').replace(/\/+$/, '') || '/';
  return TABS.find((tab) => tab.href === p)?.key ?? null;
}

export type TabMove = { kind: 'none' } | { kind: 'toMap' } | { kind: 'push'; href: TabDef['href'] } | { kind: 'replace'; href: TabDef['href'] };

/** What a tap on `target` does from the tab `current`. */
export function tabMove(current: TabKey | null, target: TabKey): TabMove {
  if (current === target) return { kind: 'none' };
  if (target === 'map') return { kind: 'toMap' };
  const href = TABS.find((tab) => tab.key === target)!.href;
  return current === 'map' || current === null ? { kind: 'push', href } : { kind: 'replace', href };
}

/** The What's new badge: hidden at 0, capped at 99+. */
export function badgeText(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  return count > 99 ? '99+' : String(Math.floor(count));
}
