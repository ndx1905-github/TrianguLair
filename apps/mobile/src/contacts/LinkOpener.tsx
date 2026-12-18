/**
 * Deep links `https://example.org/i#…` (invitation), `/r#…` (return link), `/l#…` (list) and
 * `/d#…` (adding a device), also `triangulair://i#…`. The fragment is read from the URL that opened
 * the app (web: the address bar, then removed from it and from the history entry), handed to the
 * screen in memory, never as a query parameter. The link is recognized by what it is, not only by
 * its route (links/classify.ts): an invitation opened as `/r#…` still opens as an invitation. Before
 * my identity exists (the app was installed from the link), an invitation waits in the secret store
 * and the first launch starts ("I received a link"). What cannot be opened right away goes to
 * "Open a link", which says why.
 */
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';

import { useUiColors } from '../hooks/useUiColors';
import { useIdentity } from '../identity/IdentityProvider';
import { classifyLink } from '../links/classify';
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
    try {
      // Keep the secret out of the address bar and the history.
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    } catch {
      // Not allowed: harmless.
    }
    return hash ? `${linkOrigin()}/${route}#${hash}` : null;
  }
  return native;
}

export function LinkOpener({ route }: { route: LinkRoute }) {
  const c = useUiColors();
  const router = useRouter();
  const identity = useIdentity();
  const svc = useContacts();
  const { open, loading } = useOpenLink();
  const native = Linking.useLinkingURL();
  const [url] = useState(() => currentUrl(route, native));
  const started = useRef(false);

  useEffect(() => {
    if (loading || started.current) return;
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
  }, [loading, identity.state.kind, svc]);

  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.background }} testID="link-opener">
      <ActivityIndicator color={c.accent} />
    </View>
  );
}
