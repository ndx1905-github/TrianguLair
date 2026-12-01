/**
 * Settings › Sync status (spec "Error cases"): last successful sync of my storage and of each person
 * I follow ("Updated 12 days ago"; after 3 months without an answer, keep or remove their places),
 * pending changes, the space used by content type (with suggestions when the storage is full), the
 * current problem in plain words with its action, "Sync now", and the local technical log (no
 * content, no keys).
 */
import { useEffect, useState } from 'react';
import type { SpaceUsed } from '@triangulair/sync';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DataGate } from '../components/DataGate';
import { saveExportFile } from '../importExport/files';
import { ScreenHeader } from '../components/ScreenHeader';
import { Banner, Button, SectionTitle } from '../components/ui';
import { useLayout } from '../hooks/useLayout';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useStorage } from '../storage/StorageProvider';
import { Avatar } from '../sync/FriendsPicker';
import { agoText, friendNoteText, noteHelpKey, noteText } from '../sync/noteText';
import { formatBytes, friendNote, noteHref, ownNote, quotaTips, spaceRows } from '../sync/problems';
import { CorsHint } from '../pwa/CorsHint';
import { usePullToRefresh } from '../sync/usePullToRefresh';
import { useSync } from '../sync/SyncProvider';

function SyncScreen() {
  const c = useUiColors();
  const { t, locale } = useI18n();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { gutter } = useLayout();
  const sync = useSync();
  const storage = useStorage();
  const pull = usePullToRefresh();
  const [showLog, setShowLog] = useState(false);
  const [space, setSpace] = useState<SpaceUsed | null>(null);
  const [publicVerifyBusy, setPublicVerifyBusy] = useState(false);
  const [publicVerifyError, setPublicVerifyError] = useState<string | null>(null);
  const [publicExportBusy, setPublicExportBusy] = useState(false);
  const [originCheckBusy, setOriginCheckBusy] = useState<string | null>(null);
  const [, setOriginRevision] = useState(0);
  // "Sync now" waits for its pass (and the one queued after it, if any) before it can be pressed again.
  const [running, setRunning] = useState(false);
  const syncNow = () => {
    setRunning(true);
    void (status?.state === 'blocked' ? sync.resume() : sync.refresh()).finally(() => setRunning(false));
  };
  const snap = sync.snapshot;
  const now = Date.now();
  const status = snap?.status;
  const note = status && snap ? ownNote(status, snap.publishes) : null;
  const help = note ? noteHelpKey(note) : null;
  const cfg = storage.state.current;
  const lastOk = Math.max(status?.lastSuccess ?? 0, snap?.lastOwnSuccess ?? 0) || null;
  const ctl = sync.controller();
  const publicAction = ctl?.pendingPublicPublication() ?? null;
  const publicOrigins = ctl?.pendingPublicOrigins() ?? [];
  const publicWriterRisk = ctl?.publicWriterRisk() ?? null;
  // Space used: listed once the engine is ready, again after each successful pass of my storage.
  const spaceKey = `${snap?.publishes ? 1 : 0}:${lastOk ?? 0}:${note?.id ?? ''}`;
  useEffect(() => {
    let alive = true;
    if (!ctl || !snap?.publishes) return;
    void ctl.spaceUsed().then((s) => alive && setSpace(s));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctl, spaceKey]);

  return (
    <View style={[styles.root, { backgroundColor: c.background }]}>
      <ScreenHeader title={t('sync.title')} onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
      <ScrollView
        contentContainerStyle={{ padding: gutter, paddingBottom: insets.bottom + 32 }}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={c.accent} />}
        testID="sync-status"
      >
        <View style={styles.column}>
          <SectionTitle>{t('sync.mine')}</SectionTitle>
          {!cfg ? (
            <Text style={[styles.muted, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
              {t('sync.localOnly')}
            </Text>
          ) : (
            <View style={[styles.card, { borderColor: c.border, backgroundColor: c.surface }]}>
              {cfg.kind === 'https' && (
                <Text style={[styles.muted, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
                  {t('sync.httpsOnly')}
                </Text>
              )}
              <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }} maxFontSizeMultiplier={2} testID="sync-state">
                {status ? t(status.state === 'idle' && (status.pending > 0 || status.problem) ? 'sync.state.waiting' : `sync.state.${status.state}`) : t('sync.state.syncing')}
              </Text>
              <Text style={[styles.muted, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="sync-last">
                {lastOk ? t('sync.lastSuccess', { when: agoText(now - lastOk, t) }) : t('sync.never')}
              </Text>
              {status && status.pending > 0 && (
                <Text style={[styles.muted, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="sync-pending">
                  {t('sync.pending', { count: status.pending })}
                </Text>
              )}
              {publicAction && (
                <View style={{ gap: 8 }} testID="sync-public-action">
                  <Banner tone="warning">{t(publicAction.action === 'withdraw' ? 'sync.public.withdraw' : 'sync.public.publish')}</Banner>
                    <Text style={[styles.muted, { color: c.text }]} selectable maxFontSizeMultiplier={2} testID="sync-public-instructions">
                    {t('sync.public.instructions', { path: publicAction.path, url: publicAction.url ?? t('sync.public.noUrl') })}
                  </Text>
                  {!publicAction.url && <Banner tone="warning">{t('sync.public.noCertifiedUrl')}</Banner>}
                  {publicAction.state === 'origin-confirmed' && (
                    <Banner tone="warning">{t('sync.public.originConfirmed')}</Banner>
                  )}
                  {publicAction.url && publicAction.state !== 'uncertain' && publicAction.state !== 'origin-confirmed' && (
                    <Button
                      kind="primary"
                      label={publicVerifyBusy ? t('sync.public.verifying') : t('sync.public.verify')}
                      disabled={publicVerifyBusy}
                      testID="sync-public-verify"
                      onPress={() => {
                        if (!ctl) return;
                        setPublicVerifyBusy(true);
                        setPublicVerifyError(null);
                        void ctl.verifyPublicAction()
                          .catch((e: unknown) => setPublicVerifyError(e instanceof Error ? e.message : t('sync.public.verifyFailed')))
                          .finally(() => setPublicVerifyBusy(false));
                      }}
                    />
                  )}
                  {publicVerifyError && <Text style={{ color: c.danger }} testID="sync-public-verify-error">{publicVerifyError}</Text>}
                  {publicAction.action === 'publish' && publicAction.bytes.length > 0 && (
                    <Button
                      kind="secondary"
                      label={publicExportBusy ? t('sync.public.exporting') : t('sync.public.export')}
                      disabled={publicExportBusy}
                      testID="sync-public-export"
                      onPress={() => {
                        if (!ctl) return;
                        setPublicExportBusy(true);
                        void ctl.exportPendingPublicFile(publicAction.id)
                          .then((bytes) => saveExportFile('public-lists.geojson', bytes, 'application/geo+json', t('sync.public.exportTitle')))
                          .catch((e: unknown) => setPublicVerifyError(e instanceof Error ? e.message : t('sync.public.verifyFailed')))
                          .finally(() => setPublicExportBusy(false));
                      }}
                    />
                  )}
                  {publicAction.action === 'withdraw' && (
                    <Text style={[styles.muted, { color: c.text }]} selectable maxFontSizeMultiplier={2}>{t('sync.public.withdrawSteps')}</Text>
                  )}
                </View>
              )}
              {publicOrigins.map((origin) => (
                <View key={origin.id} style={{ gap: 6 }} testID={`sync-public-old-origin-${origin.id}`}>
                  <Banner tone="warning">{t(origin.state === 'origin-confirmed' ? 'sync.public.oldOriginConfirmed' : 'sync.public.oldOrigin', { url: origin.url ?? t('sync.public.noUrl') })}</Banner>
                  {origin.state !== 'origin-confirmed' && origin.url && (
                    <Button
                      kind="secondary"
                      label={originCheckBusy === origin.id ? t('sync.public.verifying') : t('sync.public.verify')}
                      disabled={originCheckBusy !== null}
                      testID={`sync-public-old-origin-verify-${origin.id}`}
                      onPress={() => {
                        if (!ctl) return;
                        setOriginCheckBusy(origin.id);
                        void ctl.verifyOldPublicOrigin(origin.id)
                          .catch((e: unknown) => setPublicVerifyError(e instanceof Error ? e.message : t('sync.public.verifyFailed')))
                          .finally(() => { setOriginCheckBusy(null); setOriginRevision((n) => n + 1); });
                      }}
                    />
                  )}
                </View>
              ))}
              {publicWriterRisk && (
                <Banner tone="warning" testID="sync-public-stale-writer">
                  {t('sync.public.staleWriter', { url: publicWriterRisk.url ?? t('sync.public.noUrl') })}
                </Banner>
              )}
              {note && status && (
                <View style={{ gap: 8 }} testID={`sync-problem-${note.id}`}>
                  <Banner tone={note.tone === 'info' ? 'info' : 'warning'}>{noteText(note, status, t, locale, now)}</Banner>
                  {help && (
                    <Text style={[styles.muted, { color: c.text }]} maxFontSizeMultiplier={2}>
                      {t(help)}
                    </Text>
                  )}
                  {status.problem?.kind === 'unreachable' && <CorsHint who="own" />}
                  {status.problem?.detail && note.tone !== 'info' && (
                    <Text style={[styles.muted, { color: c.textMuted, fontSize: 13 }]} maxFontSizeMultiplier={2} selectable testID="sync-problem-detail">
                      {t('sync.detail', { detail: status.problem.detail })}
                    </Text>
                  )}
                  {note.id === 'quota' &&
                    quotaTips(space).map((k) => (
                      <Text key={k} style={[styles.muted, { color: c.text }]} maxFontSizeMultiplier={2} testID="sync-quota-tip">
                        {`• ${t(k, space ? { size: formatBytes(k === 'sync.space.tipPhotos' ? space.photos : space.other, locale) } : {})}`}
                      </Text>
                    ))}
                </View>
              )}
              {space && space.total > 0 && (
                <View style={{ gap: 2 }} testID="sync-space">
                  <Text style={{ color: c.text, fontSize: 14, fontWeight: '600' }} maxFontSizeMultiplier={2}>
                    {t('sync.space.title', { size: formatBytes(space.total, locale) })}
                  </Text>
                  {spaceRows(space).map((r) => (
                    <Text key={r.kind} style={[styles.muted, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID={`sync-space-${r.kind}`}>
                      {t('sync.space.row', { what: t(`sync.space.${r.kind}`), size: formatBytes(r.bytes, locale) })}
                    </Text>
                  ))}
                </View>
              )}
            </View>
          )}
          <View style={styles.actions}>
            <Button label={running ? t('sync.state.syncing') : t('sync.now')} onPress={syncNow} disabled={running} testID="sync-now" />
            <Button
              kind={note?.action === 'storage' ? 'primary' : 'secondary'}
              label={note?.id === 'reconnect' ? t('sync.note.fix') : t('sync.openStorage')}
              onPress={() => router.push(note?.id === 'reconnect' ? noteHref(note) : '/storage')}
              testID="sync-storage"
            />
          </View>

          <SectionTitle>{t('sync.people')}</SectionTitle>
          {(snap?.friends.length ?? 0) === 0 ? (
            <Text style={[styles.muted, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="sync-no-people">
              {t('sync.noPeople')}
            </Text>
          ) : (
            snap!.friends.map((f) => {
              const n = friendNote(f.problem, f.lastSuccess, now, f.keptAt);
              const name = f.name || t('card.aFriend');
              return (
                <View key={f.owner} style={[styles.person, { borderColor: c.border, backgroundColor: c.surface }]} testID={`sync-person-${name}`}>
                  <Avatar name={name} uri={null} size={36} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }} maxFontSizeMultiplier={2}>
                      {name}
                    </Text>
                    <Text style={{ color: f.follow && n.tone === 'error' ? c.danger : f.follow && n.tone === 'warning' ? c.warning : c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2} testID="sync-person-note">
                      {f.follow ? friendNoteText(n, name, t) : t('sync.friend.notFollowed')}
                    </Text>
                    <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
                      {[f.follow ? t('friends.picker.places', { count: f.places }) : null, f.share ? t('sync.friend.shares') : t('sync.friend.noShare')].filter(Boolean).join(' · ')}
                    </Text>
                    {f.follow && f.problem?.kind === 'unreachable' && <CorsHint who="friend" testID="sync-person-cors" />}
                    {f.follow && n.action === 'keep-or-remove' && ctl && (
                      <View style={styles.actions} testID="sync-person-stale">
                        <Button kind="secondary" label={t('sync.friend.keep')} onPress={() => ctl.keepFriend(f.owner)} testID="sync-person-keep" />
                        <Button kind="secondary" label={t('sync.friend.remove')} onPress={() => void ctl.setPolicy(f.owner, { follow: false })} testID="sync-person-remove" />
                      </View>
                    )}
                  </View>
                </View>
              );
            })
          )}

          <SectionTitle>{t('sync.log')}</SectionTitle>
          <Text style={[styles.muted, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
            {t('sync.logHint')}
          </Text>
          <Button kind="secondary" label={showLog ? t('friends.hide') : t('sync.log')} onPress={() => setShowLog(!showLog)} testID="sync-log-toggle" />
          {showLog && (
            <Text style={[styles.log, { color: c.textMuted, borderColor: c.border }]} selectable maxFontSizeMultiplier={1.6} testID="sync-log">
              {sync.log().join('\n') || t('sync.logEmpty')}
            </Text>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

export default function SyncRoute() {
  return (
    <DataGate>
      <SyncScreen />
    </DataGate>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  column: { width: '100%', maxWidth: 640, alignSelf: 'center', gap: 12 },
  card: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 14, gap: 6 },
  muted: { fontSize: 14 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  log: { fontFamily: 'monospace', fontSize: 11, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, padding: 8 },
});
