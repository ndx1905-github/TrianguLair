/**
 * The floating dock (Map, Friends & lists, Settings) on the tab routes (nav/tabs.ts): a rounded
 * pill centered at the bottom, as wide as its tabs, floating over the map (above the iPhone home
 * indicator). The active tab is tinted with the accent. Phone: label under the icon; wide windows:
 * beside it. Settings shows a dot while the recovery kit is due (identity/protect.ts). Same code on
 * the web and in the native apps.
 *
 * Screens learn the room it takes from `useDockReserve()`; a screen that needs the bottom of the
 * screen for a while (a place sheet) hides it with `useHideDock()`. On the map, the attribution
 * line sits under the dock: the map screen gives its height with `useDockAttribution()` and the
 * dock (and the reserve) rise above it.
 */
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useMaybeData } from '../data/DataProvider';
import { getSetting } from '../data/deviceSettings';
import { useLayout } from '../hooks/useLayout';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useIdentity } from '../identity/IdentityProvider';
import { protectState } from '../identity/protect';
import { NavIcon } from './icons';
import { TABS, dockBottom, dockHeightGuess, dockLayout, dockReserve, tabForPath, tabMove, type TabKey } from './tabs';

interface DockCtx {
  /** Screens asking for the dock to step aside (a place sheet). */
  hiders: ReadonlySet<string>;
  setHider: (id: string, on: boolean) => void;
  height: number | null;
  setHeight: (h: number) => void;
  /** Height of the map's attribution line, under the dock on the map tab (null: none). */
  attribution: number | null;
  setAttribution: (h: number | null) => void;
}

const Ctx = createContext<DockCtx | null>(null);

export function DockProvider({ children }: { children: ReactNode }) {
  const [hiders, setHiders] = useState<ReadonlySet<string>>(new Set());
  const [height, setHeight] = useState<number | null>(null);
  const [attribution, setAttribution] = useState<number | null>(null);
  const setHider = useCallback((id: string, on: boolean) => {
    setHiders((prev) => {
      if (prev.has(id) === on) return prev;
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const value = useMemo(() => ({ hiders, setHider, height, setHeight, attribution, setAttribution }), [hiders, setHider, height, attribution]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Hides the dock while `on` (and while the calling screen is mounted). */
export function useHideDock(on: boolean): void {
  const ctx = useContext(Ctx);
  const id = useId();
  const setHider = ctx?.setHider;
  useEffect(() => {
    if (!setHider) return;
    setHider(id, on);
    return () => setHider(id, false);
  }, [setHider, id, on]);
}

/** The map screen: the height of its attribution line, which the dock leaves room for under it. */
export function useDockAttribution(height: number | null): void {
  const set = useContext(Ctx)?.setAttribution;
  useEffect(() => {
    if (!set) return;
    set(height);
    return () => set(null);
  }, [set, height]);
}

/** The tab of the current route when the dock is shown, else null (onboarding, other screens). */
export function useShownTab(): TabKey | null {
  const pathname = usePathname();
  const identity = useIdentity().state;
  const tab = tabForPath(pathname);
  if (identity.kind !== 'ready' || identity.onboarding !== 'done') return null;
  return tab;
}

/**
 * Room the dock takes at the bottom of the screen (0 when it is not shown), counted from the very
 * bottom: the home indicator included.
 */
export function useDockReserve(): number {
  const ctx = useContext(Ctx);
  const insets = useSafeAreaInsets();
  const { wide } = useLayout();
  const tab = useShownTab();
  return dockReserve({
    insetBottom: insets.bottom,
    height: ctx?.height ?? dockHeightGuess(wide),
    hidden: !tab || (ctx?.hiders.size ?? 0) > 0,
    attribution: tab === 'map' ? ctx?.attribution : null,
  });
}

export function Dock({ current }: { current: TabKey }) {
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { wide } = useLayout();
  const ctx = useContext(Ctx);
  const data = useMaybeData();
  const identity = useIdentity().state;
  const layout = dockLayout(wide);

  const myPlaces = useMemo(() => (data ? data.repo.queryPlaces({ source: 'mine', limit: 5000 }).length : 0), [data, data?.version]);
  const reminder =
    identity.kind === 'ready' &&
    protectState({
      kitSaved: !identity.kitPending,
      myPlaces,
      createdAt: identity.record.createdAt,
      now: Date.now(),
      snoozedAt: Number(getSetting('protect-snoozed')) || null,
    }) !== 'none';

  if ((ctx?.hiders.size ?? 0) > 0) return null;

  const go = (target: TabKey) => {
    const move = tabMove(current, target);
    if (move.kind === 'none') return;
    if (move.kind === 'toMap') {
      if (router.canDismiss()) router.dismissAll();
      else router.replace('/');
    } else if (move.kind === 'push') router.push(move.href);
    else router.replace(move.href);
  };

  return (
    <View style={[styles.wrap, { bottom: dockBottom(insets.bottom, current === 'map' ? ctx?.attribution : null), left: insets.left, right: insets.right }]} pointerEvents="box-none">
      <View
        style={[styles.dock, { backgroundColor: c.surface, borderColor: c.border, shadowColor: c.shadow }]}
        onLayout={(e) => ctx?.setHeight(Math.round(e.nativeEvent.layout.height))}
        accessibilityRole="tablist"
        accessibilityLabel={t('tab.a11y')}
        testID="dock"
      >
        {TABS.map((tab) => {
          const selected = tab.key === current;
          const label = t(tab.label);
          const dot = tab.key === 'settings' && reminder;
          const color = selected ? c.accent : c.textMuted;
          return (
            <Pressable
              key={tab.key}
              onPress={() => go(tab.key)}
              style={({ pressed }) => [
                styles.tab,
                layout === 'inline' ? styles.tabInline : styles.tabStacked,
                { backgroundColor: selected ? c.selectedBg : pressed ? c.surfaceAlt : 'transparent' },
              ]}
              accessibilityRole="tab"
              aria-selected={selected}
              accessibilityLabel={dot ? t('tab.settingsReminderA11y') : label}
              testID={`tab-${tab.key}`}
            >
              <View>
                <NavIcon name={tab.key} color={color} size={layout === 'inline' ? 20 : 22} />
                {dot && <View style={[styles.dot, { backgroundColor: c.warning, borderColor: c.surface }]} testID="settings-badge" />}
              </View>
              <Text
                style={[layout === 'inline' ? styles.labelInline : styles.labelStacked, { color, fontWeight: selected ? '700' : '500' }]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.3}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', alignItems: 'center' },
  dock: {
    flexDirection: 'row',
    gap: 2,
    padding: 4,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    shadowOpacity: 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  tab: { alignItems: 'center', justifyContent: 'center', borderRadius: 18 },
  tabStacked: { minWidth: 68, minHeight: 50, paddingHorizontal: 10, paddingTop: 5, paddingBottom: 4, gap: 2 },
  tabInline: { flexDirection: 'row', minHeight: 44, paddingHorizontal: 16, gap: 8 },
  labelStacked: { fontSize: 11, textAlign: 'center' },
  labelInline: { fontSize: 14 },
  dot: { position: 'absolute', top: -2, right: -6, width: 11, height: 11, borderRadius: 6, borderWidth: 2 },
});
