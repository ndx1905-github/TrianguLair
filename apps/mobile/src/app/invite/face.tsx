/**
 * "Scan" from "Add a friend" (spec "Adding a friend", face to face): reads the code on the other
 * person's screen. Their invitation (they opened "Add a friend" first) opens "Sam invites you"; their
 * answer (they accepted my code) is accepted right away and both are marked verified, since each
 * read the other's key from a screen held in front of them. A paste field is the fallback; any
 * other kind of link opens where it belongs. (The compact face-to-face format is still not
 * specified, crypto THREATS.md R-13: the existing invitation and return link travel as QR codes.)
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import { DataGate } from '../../components/DataGate';
import { Banner } from '../../components/ui';
import { useContacts } from '../../contacts/ContactsProvider';
import { findLink, withName } from '../../contacts/links';
import { setPendingLink } from '../../contacts/pending';
import type { OpenNotice } from '../../links/notice';
import { OpenNoticeView } from '../../links/OpenNoticeView';
import { useOpenLink } from '../../links/useOpenLink';
import { linkProblemOf, type LinkProblem } from '../../contacts/problems';
import { Scanner } from '../../contacts/Scanner';
import { PasteField, ProblemBanner } from '../../contacts/ui';
import { useI18n } from '../../i18n';
import { Muted, Section, StorageScreen } from '../../storage/components';

function FaceScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const svc = useContacts();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<LinkProblem | null>(null);
  const [text, setText] = useState('');
  const [notice, setNotice] = useState<OpenNotice | null>(null);
  const { open } = useOpenLink();

  /** A scanned or pasted code: their invitation (I answer) or their answer (I accept). */
  const handle = async (scanned: string) => {
    if (!svc) return;
    setProblem(null);
    setNotice(null);
    const f = findLink(scanned);
    if (f?.kind === 'invitation') {
      setPendingLink(withName(f.link, f.name ?? ''), true);
      router.push('/invite/received');
      return;
    }
    if (f?.kind === 'return') {
      setBusy(true);
      try {
        const r = await svc.receiveAnswer(scanned, { faceToFace: true });
        router.push(`/invite/answers?id=${encodeURIComponent(r.invitationId)}` as Href);
      } catch (e) {
        setProblem(linkProblemOf(e));
      } finally {
        setBusy(false);
      }
      return;
    }
    // Any other link (a list, a public page…) opens where it belongs.
    setNotice(await open(scanned));
  };

  return (
    <StorageScreen title={t('friend.scanTitle')} testID="face-screen">
      <Section title={t('face.scanTitle')}>
        <Muted>{t('friend.scanHelp')}</Muted>
        <Scanner onScanned={(s) => void handle(s)} testID="face-scanner" />
        <PasteField label={t('face.pasteLabel')} value={text} onChange={setText} onSubmit={() => void handle(text)} action={t('face.pasteOpen')} busy={busy} disabled={!svc} testID="face-paste" />
      </Section>
      {problem && <ProblemBanner problem={problem} testID="face-problem" />}
      {notice && <OpenNoticeView notice={notice} testID="face-problem" />}
      <View style={{ gap: 6 }}>
        <Banner>{t('friend.scanNote')}</Banner>
      </View>
    </StorageScreen>
  );
}

export default function FaceRoute() {
  return (
    <DataGate>
      <FaceScreen />
    </DataGate>
  );
}
