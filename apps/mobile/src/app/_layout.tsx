import '../polyfills';
import { Platform, Text, View } from 'react-native';
import { useEffect, useState } from 'react';
import { Stack, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ContactsProvider } from '../contacts/ContactsProvider';
import { PendingInvitation } from '../contacts/PendingInvitation';
import { DataProvider } from '../data/DataProvider';
import { beginBrowserWriterGeneration, drainBrowserWriters, type BrowserWriterGeneration } from '../data/browserWriterDrain';
import { ThemeProvider, useIsDark, useUiColors } from '../hooks/useUiColors';
import { I18nProvider } from '../i18n';
import { IdentityProvider } from '../identity/IdentityProvider';
import { LockProvider } from '../identity/LockGate';
import { StatusBarBand } from '../pwa/StatusBarBand';
import { PwaUpdatePrompt } from '../pwa/UpdatePrompt';
import { AppStateProvider } from '../state/AppState';
import { StorageProvider } from '../storage/StorageProvider';
import { SyncProvider } from '../sync/SyncProvider';
import { isViewerPath } from '../viewer/link';
import { useI18n } from '../i18n';

/**
 * The public page (`/v#…`, app/v.tsx) opened in a browser: read-only, for anyone. It gets the
 * language, theme and service worker only: no identity, storage, local database or sync is
 * mounted, so opening it creates no key and touches no data of this browser. Decided once, from
 * the page's first address; "Get TrianguLair" leaves it with a full page load.
 */
const PUBLIC_PAGE = Platform.OS === 'web' && isViewerPath(globalThis.location?.pathname, process.env.EXPO_BASE_URL ?? '');

function ThemedStack() {
  const c = useUiColors();
  const dark = useIsDark();
  return (
    <>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: c.background },
        }}
      />
      <StatusBarBand />
    </>
  );
}

/**
 * A browser tab must own the origin's write lease before mounting IdentityProvider:
 * identity initialization can create wrapping keys, so locking only the database is too late.
 * Web Locks are deliberately required; a browser without them gets no writable session.
 */
function BrowserWriterGate({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const [owned, setOwned] = useState(Platform.OS !== 'web');
  const [unsupported, setUnsupported] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    if (!locks) {
      setUnsupported(true);
      return;
    }
    let release!: () => void;
    let generation: BrowserWriterGeneration | null = null;
    let active = true;
    const held = new Promise<void>((resolve) => { release = resolve; });
    void locks.request('triangulair:origin-writer', { mode: 'exclusive' }, async () => {
      if (!active) return;
      generation = beginBrowserWriterGeneration();
      setOwned(true);
      await held;
    }).catch((error: unknown) => {
      console.error('Could not acquire the browser write lease', error);
      if (active) setUnsupported(true);
    });
    return () => {
      active = false;
      setOwned(false);
      if (!generation) {
        release();
        return;
      }
      void drainBrowserWriters(generation).then(release, (error: unknown) => {
        console.error('Could not drain browser writers; retaining the origin lease', error);
      });
    };
  }, []);
  if (Platform.OS === 'web' && !owned) {
    return <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 }}>
      <Text>{t(unsupported ? 'data.writerUnsupported' : 'data.writerWaiting')}</Text>
    </View>;
  }
  return <>{children}</>;
}

export default function RootLayout() {
  const pathname = usePathname();
  const NATIVE_BENCHMARK =
    Platform.OS !== 'web' &&
    process.env.EXPO_PUBLIC_TL_MAP_BENCHMARK === '1' &&
    pathname === '/benchmark/map';
  if (PUBLIC_PAGE) {
    return (
      <SafeAreaProvider>
        <I18nProvider>
          <ThemeProvider>
            <ThemedStack />
            <PwaUpdatePrompt />
          </ThemeProvider>
        </I18nProvider>
      </SafeAreaProvider>
    );
  }
  if (NATIVE_BENCHMARK) {
    // The opt-in benchmark owns an in-memory database. Do not mount identity,
    // persistent data, storage, or sync providers beside it.
    return (
      <SafeAreaProvider>
        <I18nProvider>
          <ThemeProvider>
            <ThemedStack />
          </ThemeProvider>
        </I18nProvider>
      </SafeAreaProvider>
    );
  }
  return (
    <SafeAreaProvider>
      <I18nProvider>
        <ThemeProvider>
          <BrowserWriterGate>
          <IdentityProvider>
            <StorageProvider>
            <DataProvider>
              <SyncProvider>
              <AppStateProvider>
                <ContactsProvider>
                  <LockProvider>
                    <ThemedStack />
                    <PendingInvitation />
                    <PwaUpdatePrompt />
                  </LockProvider>
                </ContactsProvider>
              </AppStateProvider>
              </SyncProvider>
            </DataProvider>
            </StorageProvider>
          </IdentityProvider>
          </BrowserWriterGate>
        </ThemeProvider>
      </I18nProvider>
    </SafeAreaProvider>
  );
}
