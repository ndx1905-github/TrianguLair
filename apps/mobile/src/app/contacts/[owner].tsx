/**
 * One contact (T-209): the two switches ("I see their places", "they see my places"; limiting it
 * to some lists is an advanced option), "Verify (optional)": the safety code (12 × 5 digits, or a
 * QR code to show and to scan) with the "I compared it" mark kept on this device, the name I gave
 * them, « Me prévenir de ses nouveautés » (notify/FriendNotifySwitch.tsx), removal (their wraps disappear and the pack keys they held are renewed) and blocking (gap #6).
 */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { DataGate } from '../../components/DataGate';
import { Banner, Button } from '../../components/ui';
import { useContacts } from '../../contacts/ContactsProvider';
import type { ShareScope } from '../../contacts/model';
import { Scanner } from '../../contacts/Scanner';
import { Card, NameField, PasteField, QrCode, SafetyCodeGrid, ShareChoice, Strong, TrustBadge, shortKey } from '../../contacts/ui';
import { useData } from '../../data/DataProvider';
import { ToggleRow } from '../../firstLaunch/ToggleRow';
import { useLayout } from '../../hooks/useLayout';
import { useI18n } from '../../i18n';
import { Muted, Section, StorageScreen } from '../../storage/components';
import { BlockSection } from '../../privacy/BlockSection';
import { FriendOnMap } from '../../sync/FriendOnMap';
import { OfferSpaceButton } from '../../hosted/HostOffers';
import { FriendNotifySwitch } from '../../notify/FriendNotifySwitch';
import { friendNoteText } from '../../sync/noteText';
import { friendNote, opensNothingHere } from '../../sync/problems';
import { useSync } from '../../sync/SyncProvider';

function ContactScreen() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const svc = useContacts();
  const sync = useSync();
  const { repo } = useData();
  const { sizeClass } = useLayout();
  const params = useLocalSearchParams<{ owner?: string }>();
  const owner = typeof params.owner === 'string' ? decodeURIComponent(params.owner) : '';
  const c = svc?.contact(owner);
  const [name, setName] = useState(c?.name ?? '');
  useEffect(() => setName(c?.name ?? ''), [c?.name]);
  const [qr, setQr] = useState(false);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [scanText, setScanText] = useState('');
  const [match, setMatch] = useState<boolean | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  if (!svc || !c) {
    // Not a contact, but someone whose places I see (a list followed by link, the demo friend): their
    // colour and their places on the map still apply.
    const person = owner ? repo.getPerson(owner) : null;
    const known = person && !person.isMe ? person.displayName || shortKey(owner) : null;
    return (
      <StorageScreen title={known ?? t('contacts.title')} testID="contact-screen">
        <Muted testID="contact-missing">{t('contacts.missing')}</Muted>
        {known && (
          <Section title={t('contacts.mapTitle')}>
            <FriendOnMap owner={owner} name={known} />
          </Section>
        )}
        <Button kind="secondary" label={t('contacts.open')} onPress={() => router.replace('/contacts')} />
      </StorageScreen>
    );
  }
  const label = c.name || shortKey(owner);
  // Read, but nothing of theirs opens here (sync/problems.ts `nothing-for-me`, `keys-elsewhere`).
  const line = sync.snapshot?.friends.find((f) => f.owner === owner);
  const note = line?.follow ? friendNote(line.problem, line.lastSuccess, Date.now(), line.keptAt, line.access, line.elsewhere) : null;
  const nothingHere = note && opensNothingHere(note) ? note : null;
  const lists = repo.lists().map((l) => ({ id: l.id, name: l.name }));
  const shareOn = c.share.kind !== 'none';

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setSaved(false);
    try {
      await fn();
      setSaved(true);
    } catch {
      setSaved(false);
    } finally {
      setBusy(false);
    }
  };

  const check = (scanned: string) => {
    const ok = svc.matchSafetyQr(owner, scanned);
    setMatch(ok);
    if (ok) svc.setVerified(owner, true);
  };

  return (
    <StorageScreen title={label} testID="contact-screen">
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: 8,
          alignItems: 'center',
        }}
      >
        <TrustBadge verified={c.verified} checkable={c.checkable} viaLink={c.viaLink} testID="contact-badge" />
      </View>
      <OfferSpaceButton owner={c.owner} checkable={c.checkable} location={c.location} name={label} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        {c.lastSuccess !== null && (
          <Muted>
            {t('contacts.updated', {
              date: new Date(c.lastSuccess).toLocaleDateString(locale, {
                month: 'long',
                day: 'numeric',
              }),
            })}
          </Muted>
        )}
      </View>
      {nothingHere && (
        <Banner tone={nothingHere.tone === 'info' ? 'info' : 'warning'} testID={`contact-${nothingHere.id}`}>
          {friendNoteText(nothingHere, label, t)}
        </Banner>
      )}
      {!c.checkable && (
        <Banner tone="warning" testID="contact-uncheckable">
          {t('contacts.uncheckable', { name: label })}
        </Banner>
      )}

      <Section title={t('contacts.nameTitle')}>
        <NameField label={t('contacts.nameLabel')} help={t('contacts.nameHelp')} value={name} onChange={setName} testID="contact-name" />
        {name.trim() !== c.name && <Button kind="secondary" label={t('contacts.rename')} onPress={() => svc.rename(owner, name)} testID="contact-rename" />}
      </Section>

      <Section title={t('contacts.mapTitle')}>
        <FriendOnMap owner={owner} name={label} />
      </Section>

      <Section title={t('contacts.access')}>
        <ToggleRow
          label={t('contacts.follow', { name: label })}
          help={c.checkable ? t('contacts.followHelp') : t('contacts.followNoStorage', { name: label })}
          value={c.follow}
          onChange={(on) => void run(() => svc.setFollow(owner, on))}
          disabled={busy || !c.checkable}
          testID="contact-follow"
        />
        <ToggleRow
          label={t('contacts.theySee', { name: label })}
          help={t('contacts.theySeeHelp')}
          value={shareOn}
          onChange={(on) => void run(() => svc.setShare(owner, on ? { kind: 'all' } : { kind: 'none' }))}
          disabled={busy}
          testID="contact-share"
        />
        {shareOn && (advanced || c.share.kind === 'lists') ? (
          <ShareChoice value={c.share} onChange={(s: ShareScope) => void run(() => svc.setShare(owner, s))} lists={lists} testID="contact-scope" />
        ) : shareOn ? (
          <Button kind="secondary" label={t('friend.advanced')} onPress={() => setAdvanced(true)} testID="contact-advanced" />
        ) : null}
        <FriendNotifySwitch owner={owner} shared={shareOn} />
        {busy && <Muted testID="contact-publishing">{t('answers.publishing')}</Muted>}
        {saved && !busy && <Muted testID="contact-saved">{t('contacts.saved')}</Muted>}
      </Section>

      <Section title={t('friend.verifyTitle')}>
        {!verifyOpen && (!c.verified || c.viaLink) ? (
          <>
            <Muted testID={c.viaLink ? 'contact-via-link' : undefined}>{t(c.viaLink ? 'friend.viaLinkLead' : 'friend.verifyLead', { name: label })}</Muted>
            <Button kind="secondary" label={t('friend.verifyOpen')} onPress={() => setVerifyOpen(true)} testID="contact-verify" />
          </>
        ) : (
          <>
            <Muted>{t('contacts.safetyHelp', { name: label })}</Muted>
            <SafetyCodeGrid groups={svc.safetyCode(owner)} wide={sizeClass !== 'compact'} testID="contact-code" />
            {qr ? (
              <Card testID="contact-qr-card">
                <QrCode value={svc.safetyQr(owner)} testID="contact-qr" label={t('contacts.safetyQrLabel')} />
                <Muted>{t('contacts.safetyQrHelp', { name: label })}</Muted>
                <Scanner onScanned={check} testID="contact-scanner" />
                <PasteField label={t('contacts.safetyPaste')} value={scanText} onChange={setScanText} onSubmit={() => check(scanText)} action={t('contacts.safetyCheck')} testID="contact-safety" />
                {match === true && <Banner testID="contact-match">{t('contacts.safetyMatch', { name: label })}</Banner>}
                {match === false && (
                  <Banner tone="warning" testID="contact-mismatch">
                    {t('contacts.safetyMismatch', { name: label })}
                  </Banner>
                )}
              </Card>
            ) : (
              <Button kind="secondary" label={t('contacts.safetyQr')} onPress={() => setQr(true)} testID="contact-show-qr" />
            )}
            <ToggleRow label={t('contacts.compared')} help={t('contacts.comparedHelp')} value={c.verified && !c.viaLink} onChange={(on) => svc.setVerified(owner, on)} testID="contact-verified" />
          </>
        )}
      </Section>

      <Section title={t('contacts.removeTitle')}>
        {confirmRemove ? (
          <Card testID="contact-remove-confirm">
            <Strong>{t('contacts.removeConfirm', { name: label })}</Strong>
            <Muted>{t('contacts.removeHelp', { name: label })}</Muted>
            <Button
              kind="danger"
              label={t('contacts.remove')}
              onPress={() =>
                void run(async () => {
                  await svc.removeContact(owner);
                  if (router.canGoBack()) router.back();
                  else router.replace('/contacts');
                })
              }
              disabled={busy}
              testID="contact-remove-go"
            />
            <Button kind="secondary" label={t('common.cancel')} onPress={() => setConfirmRemove(false)} />
          </Card>
        ) : (
          <Button kind="danger" label={t('contacts.remove')} onPress={() => setConfirmRemove(true)} testID="contact-remove" />
        )}
      </Section>

      <Section title={t('block.title')}>
        <BlockSection owner={owner} name={label} onBlocked={() => router.replace('/blocked')} />
      </Section>
    </StorageScreen>
  );
}

export default function ContactRoute() {
  return (
    <DataGate>
      <ContactScreen />
    </DataGate>
  );
}
