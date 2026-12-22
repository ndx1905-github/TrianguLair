/**
 * "Keys kept in Nextcloud" on a device that has my identity (Nextcloud build only, rules.ts):
 *
 * - `NcKeysAgent` (mounted once): reads the state from the Nextcloud app, deposits or refreshes my
 *   key copy when it is on and this device holds the master key (an administrator's first use, a
 *   new key rotation, an identity move), and shows the explanation once (administrator: it is on,
 *   with the switch; another user: the offer to turn it on) as a dialog, never over the map's
 *   buttons, and only to a device whose first launch did not already say it.
 * - `useWelcomeKeys` (the Nextcloud welcome screen of the first launch): the same explanation as a
 *   note there, and the choice saved before the identity exists, so the dialog never follows.
 * - `NcKeysSection` (Settings): the explanation, the switch (off deletes the server copy), the
 *   12 words when this device has no master key, and replacing another identity's copy.
 * Never for a hosted guest, an invitation being accepted, or nobody logged in to Nextcloud.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Banner, Button, SectionTitle } from '../components/ui';
import { ToggleRow } from '../firstLaunch/ToggleRow';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { isHosted, isJoining } from '../hosted/pending';
import { useIdentity } from '../identity/IdentityProvider';
import { NEXTCLOUD_BUILD } from '../nextcloud/env';
import { sessionToken } from '../nextcloud/session';
import { useNextcloud } from '../nextcloud/state';
import { MasterKeyPrompt, Muted } from '../storage/components';
import { useStorage } from '../storage/StorageProvider';
import { isMemoryOnly } from '../session/memoryOnly';
import { keysClient, type KeysClient } from './api';
import { buildPayload, depositKeys, hasMasterAtHand } from './deposit';
import { keysChanged, onKeysChanged } from './events';
import { depositAction, keysNotice, keysRole, type KeysRole, type KeysStatus } from './rules';

// ------------------------------------------------------------------ shared state

let current: { status: KeysStatus | null; problem: string | null; needMaster: boolean } = { status: null, problem: null, needMaster: false };
const listeners = new Set<() => void>();
function set(next: Partial<typeof current>): void {
  current = { ...current, ...next };
  for (const l of listeners) l();
}
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
const snapshot = () => current;

/** The account and its client, when this device may use the key copy at all. */
function useKeysContext(): { role: KeysRole; client: KeysClient | null; uid: string | null } {
  const nc = useNextcloud();
  const storage = useStorage();
  const user = nc.config?.user ?? null;
  const hostedGuest = isHosted(storage.state.current) || isJoining();
  const role = keysRole({ loggedIn: !!user, admin: !!current.status?.admin, hostedGuest });
  const client = NEXTCLOUD_BUILD && nc.urls && user && !hostedGuest ? keysClient(nc.urls, async () => (await sessionToken()) || user.requestToken) : null;
  return { role, client, uid: user?.uid ?? null };
}

// ------------------------------------------------------------------ agent

export function NcKeysAgent() {
  const identity = useIdentity();
  const storage = useStorage();
  const { role, client, uid } = useKeysContext();
  const state = useSyncExternalStore(subscribe, snapshot, snapshot);
  const running = useRef(false);
  const ready = identity.state.kind === 'ready' ? identity.state : null;
  const clientKey = client && uid ? uid : null;

  const run = useCallback(async () => {
    if (!client || !uid || !ready || running.current || !storage.loaded) return;
    running.current = true;
    try {
      let status = await client.status();
      const r = keysRole({ loggedIn: true, admin: status.admin, hostedGuest: false });
      const cert = await identity.currentSharingCert().catch(() => null);
      const hasMaster = await hasMasterAtHand(identity);
      const action = depositAction({
        role: r,
        status,
        me: { owner: ready.record.owner, rotation: cert?.rotation ?? 0, movedFrom: ready.record.move?.from ?? null },
        hasMaster,
      });
      if (action === 'deposit' || action === 'refresh') status = await depositKeys(client, uid, await buildPayload(identity));
      set({ status, problem: action === 'conflict' ? 'conflict' : null, needMaster: action === 'need-master' });
    } catch (e) {
      console.warn('Keys kept in Nextcloud: not updated', e);
      set({ problem: 'failed' });
    } finally {
      running.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientKey, ready?.record.owner, ready?.record.move?.from, storage.loaded]);

  useEffect(() => {
    void run();
    return onKeysChanged(() => void run());
  }, [run]);

  // A memory-only session explains nothing more (its own bar says what matters there); nor does
  // the first launch (its welcome screen says it).
  const notice = isMemoryOnly() || ready?.onboarding !== 'done' ? null : keysNotice(role, state.status);
  if (!client || !notice) return null;
  return <NcKeysNotice kind={notice} client={client} uid={uid!} />;
}

function NcKeysNotice({ kind, client, uid }: { kind: 'admin-on' | 'user-offer'; client: KeysClient; uid: string }) {
  const c = useUiColors();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const identity = useIdentity();
  const [busy, setBusy] = useState(false);
  const decide = async (enabled: boolean | null) => {
    setBusy(true);
    try {
      set({ status: await client.settings({ ...(enabled === null ? {} : { enabled }), noticeSeen: true }) });
      // Turned on: deposit now (the agent runs on the next change too).
      if (enabled) await turnedOn(identity, client, uid);
    } catch (e) {
      console.warn('Keys kept in Nextcloud: choice not saved', e);
      set({ problem: 'failed' });
    } finally {
      setBusy(false);
    }
  };
  // A dialog (UX audit, journey C1): a card over the map hid its top buttons (Settings).
  return (
    <Modal transparent animationType="fade" visible onRequestClose={() => void decide(kind === 'admin-on' ? null : false)}>
    <View style={[styles.wrap, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12 }]}>
      <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border, shadowColor: c.shadow }]} testID={`nc-keys-notice-${kind}`} accessibilityRole="alert" accessibilityViewIsModal>
        <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }} accessibilityRole="header" maxFontSizeMultiplier={2}>
          {t('ncKeys.title')}
        </Text>
        <Text style={{ color: c.text, fontSize: 14 }} maxFontSizeMultiplier={2}>
          {t(kind === 'admin-on' ? 'ncKeys.explain.admin' : 'ncKeys.explain.user')}
        </Text>
        <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
          {t(kind === 'admin-on' ? 'ncKeys.notice.adminHelp' : 'ncKeys.notice.userHelp')}
        </Text>
        <View style={styles.row}>
          {kind === 'admin-on' ? (
            <>
              <Button label={t('ncKeys.notice.keep')} onPress={() => void decide(null)} disabled={busy} testID="nc-keys-notice-keep" />
              <Button kind="secondary" label={t('ncKeys.notice.turnOff')} onPress={() => void decide(false)} disabled={busy} testID="nc-keys-notice-off" />
            </>
          ) : (
            <>
              <Button label={t('ncKeys.notice.turnOn')} onPress={() => void decide(true)} disabled={busy} testID="nc-keys-notice-on" />
              <Button kind="secondary" label={t('ncKeys.notice.notNow')} onPress={() => void decide(false)} disabled={busy} testID="nc-keys-notice-no" />
            </>
          )}
        </View>
      </View>
    </View>
    </Modal>
  );
}

/**
 * The keys notice inside the Nextcloud welcome screen: what applies to this account (null:
 * nothing to say), and `save`, which records the choice (a user's "keep a copy": `enabled`) and
 * that the explanation was seen. Called before the identity is created; the agent then deposits.
 */
export function useWelcomeKeys(): { kind: 'admin-on' | 'user-offer' | null; save: (enabled: boolean) => Promise<void> } {
  const nc = useNextcloud();
  const user = nc.config?.user ?? null;
  const urls = nc.urls;
  const [status, setStatus] = useState<KeysStatus | null>(null);
  const client = NEXTCLOUD_BUILD && urls && user ? keysClient(urls, async () => (await sessionToken()) || user.requestToken) : null;
  useEffect(() => {
    if (!client) return;
    let live = true;
    client.status().then(
      (s) => {
        if (!live) return;
        setStatus(s);
        set({ status: s });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid, urls?.api]);
  const kind = isMemoryOnly() || isJoining() ? null : keysNotice(keysRole({ loggedIn: !!user, admin: !!status?.admin, hostedGuest: false }), status);
  return {
    kind,
    async save(enabled) {
      if (!client || !kind) return;
      try {
        set({ status: await client.settings({ ...(kind === 'user-offer' ? { enabled } : {}), noticeSeen: true }) });
        keysChanged();
      } catch (e) {
        console.warn('Keys kept in Nextcloud: choice not saved', e);
      }
    },
  };
}

/** Just turned on: deposit when the master key is at hand (else Settings asks for the 12 words). */
async function turnedOn(identity: ReturnType<typeof useIdentity>, client: KeysClient, uid: string): Promise<void> {
  if (identity.state.kind !== 'ready') return;
  if (!(await hasMasterAtHand(identity))) {
    set({ needMaster: true });
    return;
  }
  set({ status: await depositKeys(client, uid, await buildPayload(identity)), needMaster: false });
}

// ------------------------------------------------------------------ settings

export function NcKeysSection() {
  const { t, locale } = useI18n();
  const identity = useIdentity();
  const { role, client, uid } = useKeysContext();
  const state = useSyncExternalStore(subscribe, snapshot, snapshot);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!client) return;
    client.status().then((status) => set({ status }), () => set({ problem: 'failed' }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid]);
  if (role === 'guest') {
    return (
      <View style={{ gap: 10 }} testID="nc-keys-section-guest">
        <SectionTitle>{t('ncKeys.title')}</SectionTitle>
        <Muted>{t('ncKeys.guest')}</Muted>
      </View>
    );
  }
  if (!client || !uid) return null;
  const s = state.status;
  const deposit = async (typedPhrase?: string) => {
    const payload = await buildPayload(identity, typedPhrase);
    set({ status: await depositKeys(client, uid, payload), needMaster: false, problem: null });
  };
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error && e.message === 'phrase-mismatch' ? 'phrase' : 'failed');
    } finally {
      setBusy(false);
    }
  };
  const toggle = (on: boolean) =>
    act(async () => {
      set({ status: await client.settings({ enabled: on, noticeSeen: true }) });
      if (on) {
        if (await hasMasterAtHand(identity)) await deposit();
        else set({ needMaster: true });
      } else set({ needMaster: false, problem: null });
    });
  const date = (sec: number) => new Date(sec * 1000).toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric' });
  const mine = s?.stored && identity.state.kind === 'ready' && s.owner === identity.state.record.owner;
  return (
    <View style={{ gap: 10 }} testID="nc-keys-section">
      <SectionTitle>{t('ncKeys.title')}</SectionTitle>
      <Muted>{t('ncKeys.lead')}</Muted>
      <Banner tone="warning" testID="nc-keys-explain">{t(s?.admin ? 'ncKeys.explain.admin' : 'ncKeys.explain.user')}</Banner>
      <ToggleRow label={t('ncKeys.switch')} help={t(s?.admin ? 'ncKeys.switchHelpAdmin' : 'ncKeys.switchHelpUser')} value={!!s?.enabled} onChange={(on) => void toggle(on)} disabled={busy || !s} testID="nc-keys-switch" />
      {s?.enabled && mine && s.updatedAt ? <Muted testID="nc-keys-stored">{t('ncKeys.stored', { date: date(s.updatedAt) })}</Muted> : null}
      {s?.enabled && !s.stored && !state.needMaster ? <Muted>{t('ncKeys.notStored')}</Muted> : null}
      {s?.enabled && state.needMaster && (
        <View style={{ gap: 8 }} testID="nc-keys-need-master">
          <Muted>{t('ncKeys.needMaster')}</Muted>
          <MasterKeyPrompt onReady={(m) => void act(() => deposit(m.kind === 'phrase' ? m.phrase : undefined))} busy={busy} actionLabel={t('ncKeys.depositNow')} testID="nc-keys-master" />
        </View>
      )}
      {s?.enabled && state.problem === 'conflict' && (
        <View style={{ gap: 8 }}>
          <Banner tone="warning" testID="nc-keys-conflict">{t('ncKeys.conflict')}</Banner>
          <MasterKeyPrompt onReady={(m) => void act(() => deposit(m.kind === 'phrase' ? m.phrase : undefined))} busy={busy} actionLabel={t('ncKeys.replace')} testID="nc-keys-replace" />
        </View>
      )}
      {error && <Banner tone="warning" testID="nc-keys-error">{t(error === 'phrase' ? 'settings.primaryMismatch' : 'ncKeys.error')}</Banner>}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' },
  card: {
    width: '100%',
    maxWidth: 520,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    padding: 14,
    gap: 8,
    shadowOpacity: 0.2,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 2 },
    elevation: 6,
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
