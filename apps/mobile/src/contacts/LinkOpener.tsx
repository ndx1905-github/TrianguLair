/**
 * Deep links `https://example.org/i#…` (invitation), `/r#…` (return link), `/l#…` (list) and
 * `/d#…` (adding a device), also `triangulair://i#…`. The fragment is read from the URL that opened
 * the app (web: the address bar, then removed from it and from the history entry), handed to the
 * screen in memory, never as a query parameter. The link is recognized by what it is, not only by
 * its route (links/classify.ts): an invitation opened as `/r#…` still opens as an invitation. Before
 * my identity exists (the app was installed from the link), an invitation waits in the secret store
 * and the first launch starts ("I received a link"). What cannot be opened right away goes to
 * "Open a link", which says why. In an iOS browser tab, an action link first shows how to paste it
 * into the app installed on the home screen (links/iosLinks.ts, links/IosLinkWarning.tsx).
 */
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import * as Linking from 'expo-linking';
import { useNavigation, useRouter } from 'expo-router';

import { useUiColors } from '../hooks/useUiColors';
import { useIdentity } from '../identity/IdentityProvider';
import { classifyLink } from '../links/classify';
import { currentBrowser, shouldWarnIosLink } from '../links/iosLinks';
import { IosLinkWarning } from '../links/IosLinkWarning';
import { linkOrigin } from '../links/origin';
import { useOpenLink } from '../links/useOpenLink';
import { useContacts } from './ContactsProvider';
import { setPendingLink } from './pending';

export type LinkRoute = 'i' | 'r' | 'l' | 'd' | 'c';

/**
 * The link that opened this route. On web the page may be served from another origin (test
 * builds), so the link is rebuilt from the route and the fragment.
 */
function currentUrl(route: LinkRoute, native: string | null): string | null {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const hash = window.location.hash.slice(1);
    clearAddressBarHash();
    return hash ? `${linkOrigin()}/${route}#${hash}` : null;
  }
  return native;
}

/** Keeps the secret out of the address bar and the history entry (web). */
function clearAddressBarHash(): void {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.location.hash) return;
  try {
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  } catch {
    // Not allowed: harmless.
  }
}

/**
 * `initialUrl`: a link handed over another way (an invitation carried into the iPhone's installed
 * app, install/handoff.ts), instead of the address bar's.
 */
export function LinkOpener({ route, initialUrl }: { route: LinkRoute; initialUrl?: string }) {
  const c = useUiColors();
  const router = useRouter();
  const identity = useIdentity();
  const svc = useContacts();
  const { open, loading } = useOpenLink();
  const native = Linking.useLinkingURL();
  const [url] = useState(() => initialUrl ?? currentUrl(route, native));
  const started = useRef(false);

  // The router keeps the fragment as a route parameter and writes it back to the address bar
  // (expo-router `#` param): once the link is in memory, drop it there too, so that it stays out
  // of the address bar while this screen shows (the iPhone card included).
  const navigation = useNavigation();
  useEffect(() => {
    if (Platform.OS !== 'web' || !url) return;
    try {
      // This screen's own parameters (not the root router, which may not be ready yet).
      navigation.setParams({ '#': '' } as never);
    } catch {
      // No navigator: the address bar is still cleared below.
    }
    clearAddressBarHash();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [warn, setWarn] = useState(() => {
    const b = Platform.OS === 'web' ? currentBrowser() : null;
    return !!b && shouldWarnIosLink(b, url);
  });

  // An invitation before any identity: no "paste it into the installed app" card; the first launch
  // says to install first, and carries the invitation there (app/welcome/invitation.tsx).
  const inviteFirst = warn && classifyLink(url ?? '')?.kind === 'invitation' && identity.state.kind === 'none';
  const warnNow = warn && !inviteFirst && identity.state.kind !== 'loading';
  useEffect(() => {
    if ((warn && !inviteFirst) || loading || started.current) return;
    const text = url ?? native ?? '';
    const found = classifyLink(text);
    const ready = identity.state.kind === 'ready' && identity.state.onboarding === 'done';
    // An answer is opened by the contacts service: wait until it is there.
    if (found?.kind === 'return' && ready && !svc) return;
    started.current = true;
    if (!found) {
      router.replace('/open');
      return;
    }
    void open(text, { replace: true }).then((notice) => {
      if (!notice) return;
      setPendingLink(text, false, notice);
      router.replace('/open');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [warn, inviteFirst, loading, identity.state.kind, svc]);

  if (warnNow && url) return <IosLinkWarning link={url} onContinue={() => setWarn(false)} />;
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.background }} testID="link-opener">
      <ActivityIndicator color={c.accent} />
    </View>
  );
}
