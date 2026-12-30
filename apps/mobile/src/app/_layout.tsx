import '../polyfills';
import { useMemo } from 'react';
import { Platform, View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaInsetsContext, SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

import { ContactsProvider } from '../contacts/ContactsProvider';
import { PendingInvitation } from '../contacts/PendingInvitation';
import { ClipboardLinkPrompt } from '../links/ClipboardLinkPrompt';
import { DataProvider } from '../data/DataProvider';
import { ThemeProvider, useIsDark, useUiColors } from '../hooks/useUiColors';
import { I18nProvider } from '../i18n';
import { IdentityProvider } from '../identity/IdentityProvider';
import { LockProvider } from '../identity/LockGate';
import { HostedAutoStorage } from '../hosted/HostedStorage';
import { HostOffersRunner } from '../hosted/HostOffers';
import { GuestCarryOver } from '../community/GuestCarryOver';
import { NextcloudAutoStorage } from '../nextcloud/NextcloudStorage';
import { NcKeysAgent } from '../ncKeys/NcKeys';
import { AppBadgeAgent } from '../notify/Notify';
import { NcKeysGate } from '../ncKeys/NcKeysGate';
import { PublicSession } from '../session/PublicSession';
import { NEXTCLOUD_BUILD } from '../nextcloud/env';
import { catchInstallPrompt } from '../nextcloud/install';
import { StatusBarBand } from '../pwa/StatusBarBand';
import { PwaUpdatePrompt } from '../pwa/UpdatePrompt';
import { SaveFailedPrompt } from '../data/SaveFailedPrompt';
import { AppStateProvider } from '../state/AppState';
import { StorageProvider } from '../storage/StorageProvider';
import { SyncProvider } from '../sync/SyncProvider';
import { TranslationAgent } from '../translation/agent';
import { isViewerPath } from '../viewer/link';
import { Dock, DockProvider, useDockReserve, useShownTab } from '../nav/Dock';
import { opensOnMapAtLaunch } from '../nav/launch';
import { LandOnMap } from '../nav/LandOnMap';
// Keeps the browser's install prompt from the start (install/prompt.ts).
import '../install/prompt';

/**
 * The public page (`/v#…`, app/v.tsx) opened in a browser: read-only, for anyone. It gets the
 * language, theme and service worker only: no identity, storage, local database or sync is
 * mounted, so opening it creates no key and touches no data of this browser. Decided once, from
 * the page's first address; "Get TrianguLair" leaves it with a full page load.
 */
// Opening the app (relaunch, reload, restored tab) lands on the map: decided from the first address.
const OPEN_ON_MAP = Platform.OS === 'web' && opensOnMapAtLaunch(process.env.EXPO_BASE_URL ?? '');
// The browser's install prompt fires once, soon after the page loads (app/computer.tsx offers it).
if (NEXTCLOUD_BUILD) catchInstallPrompt();

const TAB_ROUTES = ['index', 'list', 'lists/index', 'settings/index'] as const;

/**
 * The screens and, on the tab routes, the floating dock over them (nav/Dock.tsx). The tab screens
 * other than the map see the dock's room in their bottom safe area, so their content ends above it;
 * the map screen places its own buttons above it (same tree either way: switching to or from a tab
 * never remounts the stack).
 */
function ScreensWithDock() {
  const insets = useSafeAreaInsets();
  const tab = useShownTab();
  const reserve = useDockReserve();
  const inner = useMemo(() => (tab && tab !== 'map' && reserve > 0 ? { ...insets, bottom: reserve } : insets), [tab, reserve, insets]);
  return (
    <>
      <SafeAreaInsetsContext.Provider value={inner}>
        <View style={{ flex: 1 }}>
          <ThemedStack />
        </View>
      </SafeAreaInsetsContext.Provider>
      {tab && <Dock current={tab} />}
    </>
  );
}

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
      >
        {/* The dock's tabs (nav/tabs.ts) switch without a slide. */}
        {TAB_ROUTES.map((name) => (
          <Stack.Screen key={name} name={name} options={{ animation: 'none' }} />
        ))}
      </Stack>
      <StatusBarBand />
    </>
  );
}

export default function RootLayout() {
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
  return (
    <SafeAreaProvider>
      <I18nProvider>
        <ThemeProvider>
          {/* "Keys kept in Nextcloud": a browser without my identity opens with the copy kept there. */}
          <NcKeysGate>
          <IdentityProvider>
            <StorageProvider>
            <DataProvider>
              <SyncProvider>
              <AppStateProvider>
                <ContactsProvider>
                  <LockProvider>
                    {/* A public computer's session band sits above the screens (session/PublicSession.tsx). */}
                    <View style={{ flex: 1 }}>
                      <PublicSession />
                      <DockProvider>
                        <ScreensWithDock />
                        {OPEN_ON_MAP && <LandOnMap />}
                      </DockProvider>
                    </View>
                    <PendingInvitation />
                    <ClipboardLinkPrompt />
                    <PwaUpdatePrompt />
                    <SaveFailedPrompt />
                    <TranslationAgent />
                    {NEXTCLOUD_BUILD && <NextcloudAutoStorage />}
                    {NEXTCLOUD_BUILD && <NcKeysAgent />}
                    <AppBadgeAgent />
                    <HostedAutoStorage />
                    <HostOffersRunner />
                    <GuestCarryOver />
                  </LockProvider>
                </ContactsProvider>
              </AppStateProvider>
              </SyncProvider>
            </DataProvider>
            </StorageProvider>
          </IdentityProvider>
          </NcKeysGate>
        </ThemeProvider>
      </I18nProvider>
    </SafeAreaProvider>
  );
}
