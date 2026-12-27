/**
 * The pages of the settings sections (settings/sections.ts), opened from the settings home:
 * - My account: profile, recovery kit, passkeys (web), my devices, What's new (its full history);
 * - Storage: summary (Settings › Storage at /storage), sync, keys kept in Nextcloud, this browser;
 * - Sharing & friends: invite, my friends, a link received, the links' address;
 * - Map & display: theme, language, detailed form, base map, photos;
 * - Tags: the tag editor and "Tidy my tags";
 * - Translation;
 * - Advanced: import and export, spreadsheet, OpenStreetMap, my content (trash, blocked,
 *   delete all), this device's keys and primary option, lock without sync, version.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Banner, Button, SectionTitle, Segmented } from '../components/ui';
import { CodeFields, codeProblem, type CodeDraft } from '../firstLaunch/CodeFields';
import { ProfileFields } from '../firstLaunch/ProfileFields';
import { ToggleRow } from '../firstLaunch/ToggleRow';
import { useThemeMode, useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import type { Locale } from '../i18n/core';
import { useIdentity, useReadyIdentity, type Profile } from '../identity/IdentityProvider';
import { useAppLock } from '../identity/LockGate';
import { keyFingerprint } from '../identity/kit';
import { LOCK_DELAYS_MS, STALE_SYNC_DAYS, parseClockMark, staleDaysLeft, type StaleSyncSettings } from '../identity/lock';
import { CLOCK_MARK_KEY, deviceName, setStaleSync, staleSync } from '../devices/local';
import { getSetting } from '../data/deviceSettings';
import { useMaybeData } from '../data/DataProvider';
import { EmptyPlacesOffer } from '../firstLaunch/ImportOffer';
import { useEmptyOffer } from '../firstLaunch/useEmptyOffer';
import { useMaybeSync } from '../sync/SyncProvider';
import { protocolOf } from '../storage/config';
import { useStorage } from '../storage/StorageProvider';
import { THEME_MODES, type ThemeMode } from '../theme/themeMode';
import { PhotoSettings } from '../photos/PhotoSettings';
import { TranslationSettings } from '../translation/TranslationSettings';
import { BaseMapSettings } from '../components/map/BaseMapSettings';
import { MyContentSection } from '../privacy/SettingsSection';
import { OsmLinkSettings } from '../osmLink/OsmLinkSettings';
import { FormModeSetting } from '../places/FormModeSetting';
import { BrowserStorageSection } from '../pwa/BrowserStorageSection';
import { NcKeysSection } from '../ncKeys/NcKeys';
import { NotifySettings } from '../notify/Notify';
import { FriendsNotifyDefault } from '../notify/FriendNotifySwitch';
import { NEXTCLOUD_BUILD } from '../nextcloud/env';
import { isMemoryOnly } from '../session/memoryOnly';
import { PasskeySettings } from '../identity/PasskeySettings';
import { VersionSection } from '../pwa/VersionSection';
import { LinkOriginSection } from '../links/LinkOriginSection';
import { LINK_ORIGIN_EDITABLE } from '../links/origin';
import { cleanWordText, looksPasted, wordsFromText } from '../devices/words';
import type { SettingsSectionId } from './sections';

export function Section({ title, children, testID }: { title: string; children: ReactNode; testID?: string }) {
  return (
    <View style={{ gap: 10 }} testID={testID}>
      <SectionTitle>{title}</SectionTitle>
      {children}
    </View>
  );
}

export function Muted({ children, testID }: { children: ReactNode; testID?: string }) {
  const c = useUiColors();
  return (
    <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2} testID={testID}>
      {children}
    </Text>
  );
}

function useDate() {
  const { locale } = useI18n();
  return (ms: number) => new Date(ms).toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric' });
}

function ProfileSection() {
  const { t } = useI18n();
  const identity = useReadyIdentity();
  const { updateProfile } = useIdentity();
  const [profile, setProfile] = useState<Profile>(identity.profile);
  useEffect(() => setProfile(identity.profile), [identity.profile]);
  const changed = profile.name !== identity.profile.name || profile.avatar !== identity.profile.avatar;
  return (
    <Section title={t('settings.profile')}>
      <ProfileFields value={profile} onChange={setProfile} />
      {changed && <Button label={t('common.save')} onPress={() => updateProfile({ name: profile.name.trim(), avatar: profile.avatar })} testID="profile-save" />}
    </Section>
  );
}

function KitSection() {
  const { t } = useI18n();
  const router = useRouter();
  const identity = useReadyIdentity();
  const date = useDate();
  return (
    <Section title={t('settings.kit')}>
      {identity.kitPending ? (
        <>
          <Muted>{t('settings.kitPending')}</Muted>
          <Button label={t('protect.kit')} onPress={() => router.push('/kit')} testID="settings-kit" />
        </>
      ) : identity.kitUnverified ? (
        <>
          <Muted testID="settings-kit-unverified">{t('kit.unverified', { date: date(identity.record.kitSavedAt ?? Date.now()) })}</Muted>
          <Button label={t('kit.verify')} onPress={() => router.push('/kit')} testID="settings-kit-verify-open" />
        </>
      ) : (
        <Muted testID="settings-kit-saved">{identity.record.kitSavedAt ? t('kit.saved', { date: date(identity.record.kitSavedAt) }) : t('kit.gone')}</Muted>
      )}
    </Section>
  );
}

function DevicesSection() {
  const { t } = useI18n();
  const router = useRouter();
  const identity = useReadyIdentity();
  const date = useDate();
  return (
    <Section title={t('settings.device')}>
      <Muted testID="settings-device-name">{t('settings.deviceName', { name: deviceName() })}</Muted>
      <Muted>{t('settings.deviceAdded', { date: date(identity.record.createdAt) })}</Muted>
      <Muted>{t('settings.devicesHelp')}</Muted>
      <Button kind="secondary" label={t('settings.devices')} onPress={() => router.push('/devices')} testID="settings-devices" />
    </Section>
  );
}

function LockSection() {
  const { t } = useI18n();
  const lock = useAppLock();
  const [codeOpen, setCodeOpen] = useState(false);
  const [code, setCode] = useState<CodeDraft>({ code: '', again: '' });
  const [codeTried, setCodeTried] = useState(false);
  const [codeSaved, setCodeSaved] = useState(false);
  const saveCode = async () => {
    setCodeTried(true);
    if (codeProblem(code)) return;
    await lock.setCode(code.code);
    setCode({ code: '', again: '' });
    setCodeOpen(false);
    setCodeTried(false);
    setCodeSaved(true);
  };
  const deviceMethodOk = lock.security === 'passcode' || lock.security === 'biometric';
  return (
    <Section title={t('settings.lock')}>
      {lock.security === 'none' && !lock.settings.enabled && <Banner tone="warning">{t('settings.lockNoScreenLock')}</Banner>}
      <ToggleRow
        label={t('settings.lockOn')}
        value={lock.settings.enabled}
        onChange={(enabled) => {
          lock.setSettings({ ...lock.settings, enabled });
          if (enabled && lock.settings.method === 'code' && !lock.hasCode) setCodeOpen(true);
        }}
        testID="settings-lock"
      />
      {lock.settings.enabled && (
        <>
          {deviceMethodOk && (
            <>
              <Muted>{t('settings.lockMethod')}</Muted>
              <Segmented
                options={[
                  { value: 'device' as const, label: t('settings.lockMethodDevice') },
                  { value: 'code' as const, label: t('settings.lockMethodCode') },
                ]}
                value={lock.settings.method}
                onChange={(method) => {
                  lock.setSettings({ ...lock.settings, method });
                  if (method === 'code' && !lock.hasCode) setCodeOpen(true);
                }}
                testID="settings-lock-method"
              />
            </>
          )}
          {lock.settings.method === 'code' && !lock.hasCode && <Banner tone="warning">{t('settings.lockNeedsCode')}</Banner>}
          <Muted>{t('settings.lockDelay')}</Muted>
          <Segmented
            options={LOCK_DELAYS_MS.map((ms) => ({ value: ms as number, label: t(`settings.delay.${ms}`) }))}
            value={lock.settings.delayMs}
            onChange={(delayMs) => lock.setSettings({ ...lock.settings, delayMs })}
            testID="settings-lock-delay"
          />
        </>
      )}
      {(lock.settings.method === 'code' || !deviceMethodOk) &&
        (codeOpen ? (
          <>
            <CodeFields value={code} onChange={setCode} showErrors={codeTried} />
            <View style={styles.row}>
              <Button label={t('common.save')} onPress={() => void saveCode()} testID="code-save" />
              <Button kind="secondary" label={t('common.cancel')} onPress={() => setCodeOpen(false)} />
            </View>
          </>
        ) : (
          <Button
            kind="secondary"
            label={lock.hasCode ? t('settings.lockChangeCode') : t('settings.lockSetCode')}
            onPress={() => {
              setCodeSaved(false);
              setCodeOpen(true);
            }}
            testID="code-open"
          />
        ))}
      {codeSaved && <Muted>{t('settings.lockCodeSaved')}</Muted>}
    </Section>
  );
}

function StorageSummary() {
  const { t } = useI18n();
  const router = useRouter();
  const storage = useStorage();
  return (
    <Section title={t('settings.storage')}>
      {storage.state.current ? (
        <>
          <Muted testID="settings-storage-current">{t('settings.storageConnected', { protocol: t(`storage.protocol.${protocolOf(storage.state.current)}`) })}</Muted>
          <Muted>{storage.state.current.readUrl}</Muted>
        </>
      ) : (
        <>
          <Muted>{t('settings.storageLocal')}</Muted>
          <Muted>{t('kit.localOnlyNote')}</Muted>
        </>
      )}
      <Button kind="secondary" label={t('settings.storageOpen')} onPress={() => router.push('/storage')} testID="settings-storage" />
      <Muted>{t('sync.settingsHelp')}</Muted>
      <Button kind="secondary" label={t('sync.settingsRow')} onPress={() => router.push('/sync')} testID="settings-sync" />
    </Section>
  );
}

function FriendsSection() {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <Section title={t('settings.friends')}>
      <Muted>{t('settings.friendsHelp')}</Muted>
      <Button label={t('inviting.title')} onPress={() => router.push('/invite')} testID="settings-invite" />
      <Button kind="secondary" label={t('contacts.open')} onPress={() => router.push('/contacts')} testID="settings-contacts" />
      <Button kind="secondary" label={t('open.haveLink')} onPress={() => router.push('/open')} testID="settings-open-link" />
      {LINK_ORIGIN_EDITABLE && <LinkOriginSection />}
    </Section>
  );
}

function AppearanceSection() {
  const tr = useI18n();
  const { t } = tr;
  const theme = useThemeMode();
  return (
    <Section title={t('settings.appearance')}>
      <Muted>{t('settings.theme')}</Muted>
      <Segmented options={THEME_MODES.map((m) => ({ value: m, label: t(`theme.${m}`) }))} value={theme.mode} onChange={(m: ThemeMode) => theme.setMode(m)} testID="settings-theme" />
      <Muted>{t('settings.language')}</Muted>
      <Segmented
        options={(['auto', 'en', 'fr'] as const).map((l) => ({ value: l, label: t(`settings.lang.${l}`) }))}
        value={tr.chosen ?? 'auto'}
        onChange={(l) => tr.choose(l === 'auto' ? null : (l as Locale))}
        testID="settings-language"
      />
    </Section>
  );
}

/**
 * Import and export, "Edit several places" (its own filter and the bulk actions: app/selection.tsx),
 * spreadsheet; with no place yet, the import offer too.
 */
function DataToolsSection() {
  const { t } = useI18n();
  const router = useRouter();
  const data = useMaybeData();
  const none = useMemo(() => (data ? data.repo.queryPlaces({ source: 'mine', limit: 1 }).length === 0 : false), [data, data?.version]);
  const offer = useEmptyOffer();
  return (
    <Section title={t('settings.dataTools')} testID="settings-data-tools">
      {offer === 'offer' && <EmptyPlacesOffer />}
      <Button kind="secondary" label={t('settings.importExport')} onPress={() => router.push('/import')} testID="settings-import" />
      {!none && <Button kind="secondary" label={t('settings.bulkEdit')} onPress={() => router.push('/selection')} testID="settings-bulk-edit" />}
      <Button kind="secondary" label={t('settings.spreadsheet')} onPress={() => router.push('/sheet')} testID="settings-sheet" />
    </Section>
  );
}

/** Tags, out of Advanced: the editor and the "Tidy my tags" assistant. */
function TagsSection() {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <Section title={t('settings.section.tags')} testID="settings-tags-section">
      <Muted>{t('settings.tagsIntro')}</Muted>
      <Button label={t('settings.tags')} onPress={() => router.push('/tags')} testID="settings-tags" />
      <Button kind="secondary" label={t('tags.tidy')} onPress={() => router.push('/tags-tidy')} testID="settings-tags-tidy" />
    </Section>
  );
}

/** What's new: the full history (the map's bell shows only while something is unread), and being notified. */
function WhatsNewSection() {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <Section title={t('settings.whatsnew')} testID="settings-whatsnew-section">
      <Button kind="secondary" label={t('settings.whatsnew')} onPress={() => router.push('/whatsnew')} testID="settings-whatsnew" />
      <NotifySettings />
      <FriendsNotifyDefault />
    </Section>
  );
}

/** This device's keys, the primary device option, where secrets are kept, the lock without sync. */
function DeviceKeysSection() {
  const c = useUiColors();
  const { t } = useI18n();
  const identity = useReadyIdentity();
  const { setPrimary } = useIdentity();
  const sync = useMaybeSync();
  const [stale, setStaleState] = useState<StaleSyncSettings | null>(() => staleSync());
  const changeStale = (s: StaleSyncSettings | null) => {
    setStaleSync(s);
    setStaleState(s);
  };
  const [primaryPhrase, setPrimaryPhrase] = useState('');
  const [primaryAsk, setPrimaryAsk] = useState(false);
  const [primaryError, setPrimaryError] = useState(false);
  const togglePrimary = async (on: boolean) => {
    setPrimaryError(false);
    if (!on) return setPrimary(false);
    try {
      await setPrimary(true);
    } catch {
      setPrimaryAsk(true); // the phrase is no longer on the device: type it
    }
  };
  const confirmPrimary = async () => {
    try {
      await setPrimary(true, cleanWordText(primaryPhrase));
      setPrimaryAsk(false);
      setPrimaryPhrase('');
    } catch {
      setPrimaryError(true);
    }
  };
  return (
    <Section title={t('settings.device')} testID="settings-device-keys">
      <Muted testID="settings-owner">{t('settings.ownerKey', { fingerprint: keyFingerprint(identity.record.owner) })}</Muted>
      <Muted>{t('settings.deviceKey', { fingerprint: keyFingerprint(identity.record.deviceId) })}</Muted>
      <ToggleRow
        label={t('settings.primary')}
        help={identity.record.primary ? t('settings.primaryHelp') : t('settings.primaryOffHelp')}
        value={identity.record.primary}
        onChange={(on) => void togglePrimary(on)}
        testID="settings-primary"
      />
      {primaryAsk && !identity.record.primary && (
        <View style={{ gap: 8 }}>
          <Muted>{t('settings.primaryNeedsPhrase')}</Muted>
          <TextInput
            value={primaryPhrase}
            onChangeText={(v) => setPrimaryPhrase(looksPasted(primaryPhrase, v) ? cleanWordText(v) : v)}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            autoComplete="off"
            multiline
            style={[styles.input, { color: c.text, borderColor: primaryError ? c.danger : c.border, backgroundColor: c.surface }]}
            accessibilityLabel={t('settings.primaryPhrase')}
            maxFontSizeMultiplier={2}
          />
          {primaryError && (
            <Text style={{ color: c.danger }} maxFontSizeMultiplier={2}>
              {t('settings.primaryMismatch')}
            </Text>
          )}
          <Button label={t('settings.primaryConfirm')} onPress={() => void confirmPrimary()} disabled={wordsFromText(primaryPhrase).length !== 12} />
        </View>
      )}
      <Muted testID="settings-secrets">{t(`settings.secrets.${identity.secretStore}`)}</Muted>
      <Muted>{t('settings.staleTitle')}</Muted>
      <Segmented
        options={[{ value: 0, label: t('settings.staleOff') }, ...STALE_SYNC_DAYS.map((d) => ({ value: d as number, label: t('settings.staleDays', { count: d }) }))]}
        value={stale?.days ?? 0}
        onChange={(days: number) => changeStale(days ? { days, wipe: stale?.wipe ?? false, since: stale?.since ?? Date.now() } : null)}
        testID="settings-stale"
      />
      {stale && (
        <>
          <ToggleRow label={t('settings.staleWipe')} value={stale.wipe} onChange={(wipe) => changeStale({ ...stale, wipe })} testID="settings-stale-wipe" />
          <Muted testID="settings-stale-left">
            {t('settings.staleLeft', { count: staleDaysLeft(stale, sync?.snapshot?.lastOwnSuccess ?? null, Date.now(), parseClockMark(getSetting(CLOCK_MARK_KEY))) })}
          </Muted>
        </>
      )}
      <Muted>{t('settings.staleHelp')}</Muted>
    </Section>
  );
}

/** The page of one section. */
export function SettingsSectionPage({ id }: { id: SettingsSectionId }) {
  const identity = useReadyIdentity();
  const storage = useStorage();
  switch (id) {
    case 'account':
      return (
        <>
          <ProfileSection />
          <KitSection />
          <PasskeySettings />
          <DevicesSection />
          <WhatsNewSection />
        </>
      );
    case 'storage':
      return (
        <>
          <StorageSummary />
          {NEXTCLOUD_BUILD && <NcKeysSection />}
          {/* A memory-only session (public computer) keeps nothing in this browser: nothing to install or keep. */}
          {!isMemoryOnly() && <BrowserStorageSection kitPending={identity.kitPending} storageConnected={!!storage.state.current} />}
        </>
      );
    case 'sharing':
      return <FriendsSection />;
    case 'display':
      return (
        <>
          <AppearanceSection />
          <FormModeSetting />
          <BaseMapSettings />
          <PhotoSettings />
        </>
      );
    case 'tags':
      return <TagsSection />;
    case 'translation':
      return <TranslationSettings />;
    case 'advanced':
      return (
        <>
          <DataToolsSection />
          {/* The app lock: off by default, no longer offered at the first launch (UX decision). */}
          <LockSection />
          <OsmLinkSettings />
          <MyContentSection />
          <DeviceKeysSection />
          <VersionSection />
        </>
      );
  }
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, fontSize: 16, minHeight: 72, textAlignVertical: 'top' },
});
