/**
 * "Open a link" (spec "Opening any link"): one field for every link someone sent me, whatever its
 * kind: an invitation, a friend's answer, a list, a link from my other device, a public page or
 * the plain address of a public lists file. The app recognizes it (links/classify.ts) and goes to
 * the screen made for it (links/useOpenLink.ts); only text without any TrianguLair link is an
 * error, with what such a link looks like. Reached from the first launch ("I received a link"),
 * Friends, Devices and Lists, and from deep links that could not be opened right away. Works before
 * the first launch is over too (no data gate): an invitation then waits for my identity.
 */
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { takePendingLink } from '../contacts/pending';
import { PasteField } from '../contacts/ui';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import type { OpenNotice } from '../links/notice';
import { OpenNoticeView } from '../links/OpenNoticeView';
import { useOpenLink } from '../links/useOpenLink';
import { Muted, Section, StorageScreen } from '../storage/components';

const KINDS = ['invitation', 'return', 'list', 'device', 'viewer'] as const;

export default function OpenLinkRoute() {
  const { t } = useI18n();
  const c = useUiColors();
  const { open, loading } = useOpenLink();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<OpenNotice | null>(null);

  // A deep link that could not be opened right away: shown with what happened.
  useEffect(() => {
    const p = takePendingLink();
    if (!p) return;
    setText(p.text);
    if (p.notice) setNotice(p.notice);
  }, []);

  const go = async (value: string) => {
    setBusy(true);
    setNotice(null);
    try {
      setNotice(await open(value));
    } finally {
      setBusy(false);
    }
  };

  return (
    <StorageScreen title={t('open.title')} testID="open-screen">
      <Section title={t('open.paste')}>
        <Muted>{t('open.lead')}</Muted>
        <PasteField
          label={t('open.label')}
          value={text}
          onChange={setText}
          onSubmit={() => void go(text)}
          onPasteOpen={(v) => void go(v)}
          action={t('open.go')}
          busy={busy}
          disabled={loading}
          testID="open"
        />
        {notice && <OpenNoticeView notice={notice} testID="open-notice" />}
      </Section>
      <Section title={t('open.kindsTitle')}>
        <View style={{ gap: 6 }}>
          {KINDS.map((k) => (
            <Text key={k} style={{ color: c.text, fontSize: 14 }} maxFontSizeMultiplier={2}>
              {`• ${t(`open.kindHelp.${k}`)}`}
            </Text>
          ))}
        </View>
        <Muted>{t('open.private')}</Muted>
      </Section>
    </StorageScreen>
  );
}
