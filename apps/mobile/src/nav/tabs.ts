/**
 * The floating dock (Map, Friends & lists, Settings): which tab a route is, how a tap moves there,
 * and where the dock sits. The tabs are ordinary routes of the root stack (their addresses and deep
 * links are unchanged): the map stays at the bottom of the stack, another tab sits on top of it, and
 * moving between two other tabs replaces the top one. The map is the only view of my places (/list
 * redirects to it); What's new (/whatsnew, a plain screen) opens from the map's bell while something
 * is unread, and always from its row at the top of Friends & lists.
 * Pure, unit-tested.
 */
export type TabKey = 'map' | 'friends' | 'settings';

export interface TabDef {
  key: TabKey;
  href: '/' | '/lists' | '/settings';
  label: string;
}

export const TABS: readonly TabDef[] = [
  { key: 'map', href: '/', label: 'tab.map' },
  { key: 'friends', href: '/lists', label: 'tab.friends' },
  { key: 'settings', href: '/settings', label: 'tab.settings' },
];

/** The tab a route is (the dock shows on these routes only), from expo-router's pathname. */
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

/** A count on a badge (the map's What's new bell): hidden at 0, capped at 99+. */
export function badgeText(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  return count > 99 ? '99+' : String(Math.floor(count));
}

/** Gap between the dock and the bottom of the screen (or the iPhone home indicator). */
export const DOCK_MARGIN = 12;
/** Space kept between the dock and what floats above it (map buttons, end of a list). */
export const DOCK_GAP = 8;
/** The dock's height before it is measured: icon over label on a phone, side by side when wide. */
export function dockHeightGuess(wide: boolean): number {
  return wide ? 54 : 58;
}

/** Space between the map's attribution line and the dock above it. */
export const ATTRIBUTION_GAP = 4;

/**
 * The map's attribution line ("OpenFreeMap © OpenMapTiles… · Report an error"): at the very bottom,
 * under the dock, just above the home indicator when there is one.
 */
export function attributionBottom(insetBottom: number): number {
  return insetBottom > 0 ? insetBottom : 4;
}

/**
 * Distance of the dock from the screen's bottom: above the home indicator when there is one; on
 * the map, above the attribution line (`attribution`: its measured height), never over it.
 */
export function dockBottom(insetBottom: number, attribution?: number | null): number {
  if (attribution != null && attribution > 0) return attributionBottom(insetBottom) + attribution + ATTRIBUTION_GAP;
  return insetBottom > 0 ? insetBottom + 6 : DOCK_MARGIN;
}

/**
 * Room the dock takes at the bottom of a tab screen (its height, its distance from the bottom and a
 * gap): what the screen keeps free below its content and its floating buttons. 0 while hidden.
 */
export function dockReserve(o: { insetBottom: number; height: number; hidden?: boolean; attribution?: number | null }): number {
  if (o.hidden) return 0;
  return dockBottom(o.insetBottom, o.attribution) + Math.max(0, o.height) + DOCK_GAP;
}

/** Phone: the label sits under the icon; wide windows: beside it. */
export function dockLayout(wide: boolean): 'stacked' | 'inline' {
  return wide ? 'inline' : 'stacked';
}

/**
 * The map's What's new bell: shown only with unread items, with their count (null: no bell). The
 * full history stays reachable from the What's new row of Friends & lists (`whatsNewRow`).
 */
export function bellBadge(unseen: number | null | undefined): string | null {
  return badgeText(unseen ?? 0);
}

/**
 * The What's new row at the top of Friends & lists: always there (the history, read items too),
 * with the unread count as a badge when there is something unread (null: no badge).
 */
export function whatsNewRow(unseen: number | null | undefined): { href: '/whatsnew'; badge: string | null } {
  return { href: '/whatsnew', badge: badgeText(unseen ?? 0) };
}
