/**
 * A suggestion link `https://<app>/s#…` (spec "Personal links and suggestions"): the sealed
 * suggestion someone sent through one of my personal links, when the link had no drop. The fragment
 * is read from the address bar (and removed from it), stored in its link's inbox on my storage
 * (so all my devices see it), then the suggestions screen opens. Nothing enters a list here. On a
 * phone the link can be pasted in the suggestions screen.
 */
import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';

import { DataGate } from '../components/DataGate';
import { Banner, Button } from '../components/ui';
import { useI18n } from '../i18n';
import { Muted, StorageScreen } from '../storage/components';
import { useSync } from '../sync/SyncProvider';

function takeFragment(native: string | null): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const hash = window.location.hash.slice(1);
    try {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    } catch {
      // Not allowed: harmless.
    }
    return hash;
  }
  const i = native ? native.indexOf('#') : -1;
  return i >= 0 ? native!.slice(i + 1) : '';
}

function SuggestionLinkScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const sync = useSync();
  const ctl = sync.controller();
  const native = Linking.useLinkingURL();
  const [fragment] = useState(() => takeFragment(native));
  const [problem, setProblem] = useState(false);
  const started = useRef(false);
  const ready = !!sync.snapshot?.ready && !!ctl;
  useEffect(() => {
    if (!ready || started.current) return;
    started.current = true;
    // A personal link's suggestion, else one for a community map's guest inbox (suggestions without an account).
    void ctl!.importSuggestion(fragment).then(
      (r) => router.replace({ pathname: '/lists/suggestions', params: { id: r.list } }),
      () =>
        ctl!.importGuestSuggestion(fragment).then(
          (map) => router.replace({ pathname: '/community/[id]', params: { id: map, guests: '1' } }),
          () => setProblem(true),
        ),
    );
  }, [ready, ctl, fragment, router]);
  return (
    <StorageScreen title={t('plinks.inbox.title')} testID="suggestion-link-screen">
      {problem ? (
        <>
          <Banner tone="warning" testID="suggestion-link-problem">
            {t('plinks.inbox.notMine')}
          </Banner>
          <Button kind="secondary" label={t('plinks.inbox.title')} onPress={() => router.replace('/lists/suggestions')} testID="suggestion-link-open-list" />
        </>
      ) : (
        <Muted testID="suggestion-link-loading">{t('viewer.loading')}</Muted>
      )}
    </StorageScreen>
  );
}

export default function SuggestionLinkRoute() {
  return (
    <DataGate>
      <SuggestionLinkScreen />
    </DataGate>
  );
}
