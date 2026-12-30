import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import { Redirect, useRouter } from 'expo-router';

import { LinkOpener } from '../contacts/LinkOpener';
import { useUiColors } from '../hooks/useUiColors';
import { handoffParams, takeHandoff, type Handoff } from '../install/handoff';
import { installAdvice, platformOf } from '../install/platform';
import { currentBrowser } from '../links/iosLinks';
import { useNextcloud } from '../nextcloud/state';

/**
 * Deep link https://example.org/i#… (an invitation; any other kind of link goes where it belongs).
 *
 * `…/i?h=<id>&k=<key>`: the start address of the web app installed on an iPhone's Home Screen from
 * an invitation opened in Safari (install/handoff.ts). The installed app takes the invitation once
 * from the server and goes on with it, as if the link had been opened here. Still in a Safari tab
 * (a reload of the install screen): back to that screen, nothing taken.
 */
export default function InvitationLinkRoute() {
  const [h] = useState<Handoff | null>(() => (Platform.OS === 'web' && typeof window !== 'undefined' ? handoffParams(window.location.search) : null));
  if (!h) return <LinkOpener route="i" />;
  if (installAdvice(platformOf(currentBrowser())) === 'install-first') return <Redirect href="/welcome/invitation" />;
  return <HandoffOpener h={h} />;
}

function HandoffOpener({ h }: { h: Handoff }) {
  const c = useUiColors();
  const nc = useNextcloud();
  const router = useRouter();
  const [link, setLink] = useState<string | null | undefined>(undefined);
  // Single use: taken once, whatever re-renders (the Nextcloud config arriving).
  const taking = useRef(false);
  useEffect(() => {
    if (!nc.urls) {
      if (nc.status !== 'loading') setLink(null);
      return;
    }
    if (taking.current) return;
    taking.current = true;
    void takeHandoff(nc.urls.api, h).then((l) => {
      // The handoff stays out of the address bar and the history.
      try {
        window.history.replaceState(window.history.state, '', window.location.pathname);
      } catch {
        // fine
      }
      setLink(l);
    });
  }, [nc.urls, nc.status, h]);
  useEffect(() => {
    // Taken already or expired: the first launch, with « Coller mon invitation ».
    if (link === null) router.replace('/welcome');
  }, [link, router]);
  if (link) return <LinkOpener route="i" initialUrl={link} />;
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.background }} testID="handoff-opener">
      <ActivityIndicator color={c.accent} />
    </View>
  );
}
