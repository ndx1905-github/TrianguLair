/**
 * Settings › Passkeys (web only; identity/passkey.ts): create a passkey that unlocks my keys on a
 * new browser, list mine (on every device: the list is in my storage), rename, remove, and
 * confirm again those made before my identity changed. Hidden on the phones; where the browser
 * cannot use passkeys to hold keys, says why.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Platform, Text, View } from 'react-native';

import { Banner, Button, SectionTitle } from '../components/ui';
import { WordsField } from '../devices/ui';
import { cleanWordText, wordsFromText } from '../devices/words';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import type { MasterKeySource } from '../storage/certify';
import { Field } from '../storage/components';
import { useStorage } from '../storage/StorageProvider';
import { useIdentity, useReadyIdentity } from './IdentityProvider';
import {
  PasskeyError,
  createPasskey,
  currentRpId,
  listPasskeys,
  masterForPasskey,
  passkeySupport,
  reconfirmPasskey,
  removePasskey,
  renamePasskey,
  retireStalePasskeys,
  type PasskeyErrorCode,
  type PasskeyInfo,
  type PasskeySupport,
} from './passkey';

function useMuted() {
  const c = useUiColors();
  return { color: c.textMuted, fontSize: 14 } as const;
}

/** The master key for sealing: one tap on the primary device, else the 12 words (checked first). */
function MasterAsk({ label, busy, onReady, testID }: { label: string; busy: boolean; onReady: (m: MasterKeySource) => void; testID: string }) {
  const { t } = useI18n();
  const muted = useMuted();
  const identity = useReadyIdentity();
  const { checkPhrase } = useIdentity();
  const [phrase, setPhrase] = useState('');
  const [wrong, setWrong] = useState(false);
  if (identity.record.primary) {
    return (
      <View style={{ gap: 8 }}>
        <Text style={muted} maxFontSizeMultiplier={2}>
          {t('passkey.masterPrimary')}
        </Text>
        <Button label={label} onPress={() => onReady({ kind: 'primary' })} disabled={busy} testID={testID} />
      </View>
    );
  }
  return (
    <View style={{ gap: 8 }}>
      <Text style={muted} maxFontSizeMultiplier={2}>
        {t('passkey.masterPhrase')}
      </Text>
      <WordsField label={t('passkey.words')} value={phrase} onChange={(v) => (setPhrase(v), setWrong(false))} testID={`${testID}-words`} words error={wrong} />
      {wrong && <Banner tone="warning">{t('passkey.wrongWords')}</Banner>}
      <Button
        label={label}
        disabled={busy || wordsFromText(phrase).length !== 12}
        onPress={() => {
          const clean = cleanWordText(phrase);
          void checkPhrase(clean).then((ok) => (ok ? onReady({ kind: 'phrase', phrase: clean }) : setWrong(true)));
        }}
        testID={testID}
      />
    </View>
  );
}

export function PasskeySettings() {
  const { t, locale } = useI18n();
  const c = useUiColors();
  const muted = useMuted();
  const identity = useReadyIdentity();
  const { secrets, currentSharingKey } = useIdentity();
  const storage = useStorage();
  const [support, setSupport] = useState<PasskeySupport | null>(null);
  const [list, setList] = useState<PasskeyInfo[] | null>(null);
  const [error, setError] = useState<PasskeyErrorCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const current = storage.state.current;
  const access = storage.access;
  const adapter = useMemo(() => (current ? access.writeAdapter() : null), [current, access]);
  const owner = identity.record.owner;

  useEffect(() => {
    if (Platform.OS === 'web') void passkeySupport().then(setSupport);
  }, []);

  const load = useCallback(async () => {
    if (!adapter) return;
    try {
      const { vaultDataKey } = await currentSharingKey();
      const l = await listPasskeys(adapter, { vaultDataKey, owner });
      setList(l);
      // Blobs still holding a retired identity: replaced by a tombstone (best effort).
      if (l.some((p) => p.needsReconfirm)) await retireStalePasskeys(adapter, owner).catch(() => 0);
    } catch (e) {
      setError(e instanceof PasskeyError ? e.code : 'storage');
    }
  }, [adapter, currentSharingKey, owner]);
  useEffect(() => {
    if (support?.ok) void load();
  }, [support, load]);

  if (Platform.OS !== 'web' || !support) return null;

  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await f();
      await load();
    } catch (e) {
      setError(e instanceof PasskeyError ? e.code : 'failed');
    } finally {
      setBusy(false);
    }
  };
  const withMaster = async (master: MasterKeySource, f: (ctx: { adapter: NonNullable<typeof adapter>; vaultDataKey: Uint8Array }, id: Awaited<ReturnType<typeof masterForPasskey>>) => Promise<unknown>) => {
    if (!adapter || !secrets) throw new PasskeyError('storage');
    const { vaultDataKey } = await currentSharingKey();
    const id = await masterForPasskey(secrets, identity.record, master);
    try {
      await f({ adapter, vaultDataKey }, id);
    } finally {
      id.master.secretKey.fill(0);
      id.vaultKey.fill(0);
    }
  };
  const create = (master: MasterKeySource) =>
    run(async () => {
      await withMaster(master, (ctx, id) => createPasskey({ ...ctx, identity: id, name: name.trim() || t('passkey.defaultName') }));
      setCreating(false);
      setName('');
    });
  const reconfirm = (pid: string, master: MasterKeySource) =>
    run(async () => {
      await withMaster(master, (ctx, id) => reconfirmPasskey({ ...ctx, identity: id }, pid));
      setConfirming(null);
    });
  const date = (ms: number) => new Date(ms).toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric' });

  return (
    <View style={{ gap: 10 }} testID="settings-passkeys">
      <SectionTitle>{t('passkey.title')}</SectionTitle>
      <Text style={muted} maxFontSizeMultiplier={2}>
        {t('passkey.lead')}
      </Text>
      {!support.ok ? (
        <Banner tone="info" testID="passkey-unsupported">
          {t(`passkey.unsupported.${support.reason}`)}
        </Banner>
      ) : !adapter ? (
        <Text style={muted} maxFontSizeMultiplier={2} testID="passkey-need-storage">
          {t('passkey.needStorage')}
        </Text>
      ) : (
        <>
          <Text style={muted} maxFontSizeMultiplier={2}>
            {t('passkey.site', { site: currentRpId() })} {t('passkey.risk')}
          </Text>
          {!support.verified && <Text style={muted} maxFontSizeMultiplier={2}>{t('passkey.unverified')}</Text>}
          {list === null ? (
            <ActivityIndicator color={c.accent} />
          ) : list.length === 0 ? (
            <Text style={muted} maxFontSizeMultiplier={2} testID="passkey-none">
              {t('passkey.none')}
            </Text>
          ) : (
            list.map((p) => (
              <View key={p.id} style={{ gap: 6, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface }} testID={`passkey-${p.id}`}>
                <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }} maxFontSizeMultiplier={2} testID="passkey-name">
                  {p.name ?? t('passkey.unnamed')}
                </Text>
                <Text style={muted} maxFontSizeMultiplier={2}>
                  {t('passkey.created', { date: date(p.createdAt) })}
                </Text>
                {p.otherSite && <Text style={muted} maxFontSizeMultiplier={2}>{t('passkey.otherSite', { site: p.rpId })}</Text>}
                {p.needsReconfirm && !p.otherSite && (
                  <>
                    <Banner tone="warning" testID="passkey-to-reconfirm">
                      {t('passkey.toReconfirm')}
                    </Banner>
                    {confirming === p.id ? (
                      <MasterAsk label={t('passkey.reconfirm')} busy={busy} onReady={(m) => void reconfirm(p.id, m)} testID="passkey-reconfirm-go" />
                    ) : (
                      <Button label={t('passkey.reconfirm')} onPress={() => setConfirming(p.id)} disabled={busy} testID="passkey-reconfirm" />
                    )}
                  </>
                )}
                {renaming?.id === p.id ? (
                  <>
                    <Field label={t('passkey.name')} value={renaming.name} onChange={(v) => setRenaming({ id: p.id, name: v })} testID="passkey-rename-field" />
                    <Button label={t('passkey.save')} disabled={busy || !renaming.name.trim()} onPress={() => void run(async () => (await renameWith(p.id, renaming.name), setRenaming(null)))} testID="passkey-rename-save" />
                  </>
                ) : removing === p.id ? (
                  <>
                    <Text style={muted} maxFontSizeMultiplier={2}>
                      {t('passkey.removeConfirm')}
                    </Text>
                    <Button kind="danger" label={t('passkey.removeYes')} disabled={busy} onPress={() => void run(async () => (await removePasskey({ adapter }, p.id), setRemoving(null)))} testID="passkey-remove-yes" />
                    <Button kind="secondary" label={t('passkey.cancel')} onPress={() => setRemoving(null)} testID="passkey-remove-cancel" />
                  </>
                ) : (
                  <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                    <Button kind="secondary" label={t('passkey.rename')} onPress={() => setRenaming({ id: p.id, name: p.name ?? '' })} disabled={busy} testID="passkey-rename" />
                    <Button kind="secondary" label={t('passkey.remove')} onPress={() => setRemoving(p.id)} disabled={busy} testID="passkey-remove" />
                  </View>
                )}
              </View>
            ))
          )}
          {creating ? (
            <View style={{ gap: 10 }}>
              <Field label={t('passkey.name')} value={name} onChange={setName} help={t('passkey.nameHelp')} placeholder={t('passkey.defaultName')} testID="passkey-new-name" />
              <MasterAsk label={t('passkey.go')} busy={busy} onReady={(m) => void create(m)} testID="passkey-create-go" />
            </View>
          ) : (
            <Button label={t('passkey.create')} onPress={() => setCreating(true)} disabled={busy} testID="passkey-create" />
          )}
          {busy && <ActivityIndicator color={c.accent} />}
        </>
      )}
      {error && (
        <Banner tone="warning" testID="passkey-error">
          {t(`passkey.error.${error}`)}
        </Banner>
      )}
    </View>
  );

  async function renameWith(id: string, newName: string) {
    if (!adapter) throw new PasskeyError('storage');
    const { vaultDataKey } = await currentSharingKey();
    await renamePasskey({ adapter, vaultDataKey }, id, newName);
  }
}
