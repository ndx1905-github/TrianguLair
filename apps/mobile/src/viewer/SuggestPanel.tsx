/**
 * "Suggest a place" / "Add a comment" on the page of a personal link (viewer/personal.ts): no
 * account. The suggestion is sealed to the author (only their devices can open it) and uploaded to
 * the link's drop; without a drop, or when the upload fails, "Send my suggestion" gives a link to
 * send to the author. Nothing enters the list until the author adds it.
 */
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { PersonalLink, Suggestion } from '@triangulair/sync';

import { Banner, Button, Segmented } from '../components/ui';
import { LinkActions } from '../contacts/ui';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { linkOrigin } from '../links/origin';
import { Field } from '../storage/components';
import { sendSuggestion, type SendResult } from './personal';
import type { ViewerPlace } from './publicFile';

export function SuggestPanel({ link, places, onClose }: { link: PersonalLink; places: readonly ViewerPlace[]; onClose: () => void }) {
  const c = useUiColors();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const [kind, setKind] = useState<'place' | 'comment'>('place');
  const [name, setName] = useState('');
  const [where, setWhere] = useState('');
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [from, setFrom] = useState('');
  const [placeId, setPlaceId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SendResult | null>(null);
  const target = places.find((p) => p.id === placeId) ?? null;
  const ready = kind === 'place' ? !!name.trim() : !!target && !!text.trim();

  const send = async () => {
    const at = new Date().toISOString().slice(0, 10);
    const s: Suggestion =
      kind === 'place'
        ? { v: 1, kind: 'place', name, ...(where && { where }), ...(url && { url }), ...(text && { text }), ...(from && { from }), at }
        : { v: 1, kind: 'comment', place: target!.id, placeName: target!.name, text, ...(from && { from }), at };
    setBusy(true);
    try {
      setResult(await sendSuggestion(link, s, linkOrigin()));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: c.background }]} testID="suggest-panel">
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 32 + insets.bottom, gap: 12, maxWidth: 560, width: '100%', alignSelf: 'center' }}>
        <Text style={{ color: c.text, fontSize: 20, fontWeight: '700' }} accessibilityRole="header" maxFontSizeMultiplier={1.8}>
          {t('plinks.page.suggest')}
        </Text>
        <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2}>
          {t('plinks.page.lead')}
        </Text>
        {result?.kind === 'sent' ? (
          <Banner testID="suggest-sent">{t('plinks.page.sent')}</Banner>
        ) : result?.kind === 'link' ? (
          <View style={{ gap: 8 }} testID="suggest-link">
            <Banner tone="warning">{t(link.drop ? 'plinks.page.dropFailed' : 'plinks.page.noDrop')}</Banner>
            <LinkActions link={result.url} message={t('plinks.page.linkSentence')} shareLabel={t('plinks.page.sendLink')} testID="suggest-link" />
          </View>
        ) : (
          <>
            {result && (
              <Banner tone="warning" testID={`suggest-${result.kind}`}>
                {t(result.kind === 'tooLarge' ? 'plinks.page.tooLarge' : 'plinks.page.invalid')}
              </Banner>
            )}
            <Segmented
              options={[
                { value: 'place' as const, label: t('plinks.page.kindPlace') },
                { value: 'comment' as const, label: t('plinks.page.kindComment') },
              ]}
              value={kind}
              onChange={setKind}
              testID="suggest-kind"
            />
            {kind === 'place' ? (
              <>
                <Field label={t('plinks.page.name')} value={name} onChange={setName} testID="suggest-name" />
                <Field label={t('plinks.page.where')} value={where} onChange={setWhere} testID="suggest-where" />
                <Field label={t('plinks.page.url')} value={url} onChange={setUrl} keyboard="url" testID="suggest-url" />
              </>
            ) : (
              <View style={{ gap: 6 }} testID="suggest-places">
                <Text style={{ color: c.text, fontSize: 14, fontWeight: '600' }} maxFontSizeMultiplier={2}>
                  {t('plinks.page.aboutPlace')}
                </Text>
                {places.map((p) => (
                  <Pressable
                    key={p.id}
                    accessibilityRole="radio"
                    aria-checked={p.id === placeId}
                    onPress={() => setPlaceId(p.id)}
                    style={{ padding: 10, borderRadius: 10, borderWidth: 1, borderColor: p.id === placeId ? c.accent : c.border, backgroundColor: c.surface }}
                    testID={`suggest-place-${p.name}`}
                  >
                    <Text style={{ color: c.text, fontSize: 15 }} maxFontSizeMultiplier={2}>
                      {p.name}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
            <Field label={t(kind === 'place' ? 'plinks.page.note' : 'plinks.page.comment')} value={text} onChange={setText} testID="suggest-text" />
            <Field label={t('plinks.page.from')} value={from} onChange={setFrom} testID="suggest-from" />
            <Text style={{ color: c.textMuted, fontSize: 12 }} maxFontSizeMultiplier={2}>
              {t('plinks.page.privacy')}
            </Text>
            <Button label={busy ? t('plinks.page.sending') : t('plinks.page.send')} disabled={!ready || busy} onPress={() => void send()} testID="suggest-send" />
          </>
        )}
        <Button kind="secondary" label={t('plinks.page.close')} onPress={onClose} testID="suggest-close" />
      </ScrollView>
    </View>
  );
}
