/**
 * The memory-only session's bar (public or shared computer, src/session/memoryOnly.ts): always
 * visible, it says that nothing is kept in this browser and offers "Log out". The session ends
 * (memory dropped by leaving the page, and the Nextcloud session logged out on the Nextcloud app)
 * with "Log out", after `AUTO_LOCK_MS` without activity, and when the tab closes. Before leaving,
 * pending edits get one last sync pass (they go straight to the storage).
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '../components/ui';
import { clearSettings } from '../data/deviceSettings';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { openSecretStore } from '../identity/secretStore';
import { SECRET_KEYS } from '../identity/secretStore.types';
import { fetchNextcloudConfig } from '../nextcloud/config';
import { currentNextcloudUrls } from '../nextcloud/env';
import { nextcloudState } from '../nextcloud/state';
import { useMaybeSync } from '../sync/SyncProvider';
import { autoLockDelay, createAutoLock, endMemoryOnlyMark, isMemoryOnly, isReloadingIntoMemoryOnly, subscribeMemoryOnly } from './memoryOnly';

const ACTIVITY = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;

function logoutUrl(server: string, token: string): string {
  return `${server}/index.php/logout?requesttoken=${encodeURIComponent(token)}`;
}

/** Leaves the page (the memory goes with it): to the Nextcloud logout, else to the app's start. */
function leave(url: string): void {
  try {
    (globalThis.top ?? globalThis).location.replace(url);
  } catch {
    globalThis.location.replace(url);
  }
}

export function PublicSession() {
  const on = useSyncExternalStore(subscribeMemoryOnly, isMemoryOnly, isMemoryOnly);
  if (Platform.OS !== 'web' || !on) return null;
  return <PublicSessionBar />;
}

function PublicSessionBar() {
  const c = useUiColors();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const sync = useMaybeSync();
  const syncRef = useRef(sync);
  syncRef.current = sync;
  const [ending, setEnding] = useState<null | 'logout' | 'idle'>(null);
  const endingRef = useRef(false);

  const end = useCallback(async (why: 'logout' | 'idle') => {
    if (endingRef.current) return;
    endingRef.current = true;
    setEnding(why);
    // My last edits to the storage first (bounded: the session ends anyway).
    try {
      await Promise.race([syncRef.current?.refresh() ?? Promise.resolve(), new Promise((r) => setTimeout(r, 8000))]);
    } catch {
      // ends anyway
    }
    try {
      const store = await openSecretStore();
      for (const k of SECRET_KEYS) await store.remove(k);
    } catch {
      // memory only: gone with the page
    }
    clearSettings();
    endMemoryOnlyMark();
    const urls = currentNextcloudUrls();
    if (urls) {
      let token = nextcloudState().config?.user?.requestToken ?? '';
      try {
        token = (await fetchNextcloudConfig(urls)).user?.requestToken ?? token;
      } catch {
        // the one we have
      }
      leave(token ? logoutUrl(urls.server, token) : `${urls.web}/`);
    } else {
      leave(`${process.env.EXPO_BASE_URL ?? ''}/`);
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const lock = createAutoLock({ timeoutMs: autoLockDelay(), onLock: () => void end('idle') });
    const touch = () => lock.touch();
    for (const ev of ACTIVITY) window.addEventListener(ev, touch, { capture: true, passive: true });
    const timer = setInterval(() => lock.check(), Math.min(15_000, Math.max(500, autoLockDelay() / 4)));
    const visible = () => document.visibilityState === 'visible' && lock.check();
    document.addEventListener('visibilitychange', visible);
    // The tab closes (or leaves the app): log out of Nextcloud too, best effort.
    const hide = () => {
      if (isReloadingIntoMemoryOnly()) return;
      const urls = currentNextcloudUrls();
      const token = nextcloudState().config?.user?.requestToken;
      endMemoryOnlyMark();
      if (urls && token && !endingRef.current) {
        try {
          void fetch(logoutUrl(urls.server, token), { keepalive: true, credentials: 'same-origin' });
        } catch {
          // best effort
        }
      }
    };
    window.addEventListener('pagehide', hide);
    return () => {
      for (const ev of ACTIVITY) window.removeEventListener(ev, touch, { capture: true });
      clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('pagehide', hide);
    };
  }, [end]);

  if (ending) {
    return (
      <View style={[StyleSheet.absoluteFill, styles.ended, { backgroundColor: c.background }]} testID="public-ended" accessibilityRole="alert">
        <Text style={{ color: c.text, fontSize: 18, fontWeight: '700' }} maxFontSizeMultiplier={2}>
          {t(ending === 'idle' ? 'ncKeys.public.locked' : 'ncKeys.public.ending')}
        </Text>
      </View>
    );
  }
  // A band above the screens (in the layout's flow, so it never covers their controls).
  return (
    <View style={[styles.bar, { paddingTop: insets.top + 6, backgroundColor: c.warningBg, borderColor: c.warning }]} testID="public-session">
      <View style={{ flexShrink: 1, flexGrow: 1, gap: 2 }}>
        <Text style={{ color: c.text, fontSize: 14, fontWeight: '700' }} maxFontSizeMultiplier={2}>
          {t('ncKeys.public.bar')}
        </Text>
        <Text style={{ color: c.text, fontSize: 12 }} maxFontSizeMultiplier={2}>
          {t('ncKeys.public.barHelp', { minutes: Math.round(autoLockDelay() / 60_000) || 1 })}
        </Text>
      </View>
      <Button label={t('ncKeys.public.logout')} onPress={() => void end('logout')} testID="public-logout" />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    width: '100%',
    borderBottomWidth: 1,
    paddingBottom: 6,
    paddingHorizontal: 12,
    gap: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  ended: { position: 'absolute', alignItems: 'center', justifyContent: 'center', padding: 24, zIndex: 1000 },
});
