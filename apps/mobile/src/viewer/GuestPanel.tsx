/**
 * "Suggest a place" / "Add a comment" on a community map's public page, without an account
 * (viewer/guest.ts): a required pseudonym (remembered in this browser), the place (at the centre of
 * the map as shown) or the comment, sealed to the map's creator and moderators and dropped in their
 * inboxes; without a drop, "Send my suggestion" gives a link. Below, the suggestions this browser
 * still remembers, editable or withdrawable while they are pending.
 */
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { GuestInboxes, Suggestion } from '@triangulair/sync';

import { Banner, Button, Segmented } from '../components/ui';
import { LinkActions } from '../contacts/ui';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { linkOrigin } from '../links/origin';
import { Field } from '../storage/components';
import { changeGuestSuggestion, keptSuggestions, rememberedPseudo, sendGuestSuggestion, type GuestSendResult, type KeptSuggestion } from './guest';

export interface GuestTarget {
  mapId: string;
  uuid: string;
  guests: GuestInboxes;
  places: readonly { p: string; name: string }[];
}

export function GuestPanel({ target, kind: initialKind, center, onClose }: { target: GuestTarget; kind: 'place' | 'comment'; center: { lat: number; lon: number } | null; onClose: () => void }) {
  const c = useUiColors();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const [kind, setKind] = useState(initialKind);
  const [editing, setEditing] = useState<KeptSuggestion | null>(null);
  const [name, setName] = useState('');
  const [where, setWhere] = useState('');
  const [text, setText] = useState('');
  const [from, setFrom] = useState(rememberedPseudo);
  const [placeId, setPlaceId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<GuestSendResult | null>(null);
  const [kept, setKept] = useState(() => keptSuggestions(target.mapId));
  const pos = editing?.s.kind === 'place' && editing.s.lat !== undefined ? { lat: editing.s.lat, lon: editing.s.lon! } : center;
  const about = target.places.find((p) => p.p === placeId) ?? null;
  const ready = !!from.trim() && (kind === 'place' ? !!name.trim() && !!pos : !!about && !!text.trim());

  const build = (): Suggestion => {
    const at = new Date().toISOString().slice(0, 10);
    return kind === 'place'
      ? { v: 1, kind: 'place', name, ...(where && { where }), lat: Number(pos!.lat.toFixed(6)), lon: Number(pos!.lon.toFixed(6)), ...(text && { text }), from, at }
      : { v: 1, kind: 'comment', place: about!.p, placeName: about!.name, text, from, at };
  };
  const reset = () => {
    setEditing(null);
    setName('');
    setWhere('');
    setText('');
    setPlaceId(null);
  };
  const run = async (fn: () => Promise<GuestSendResult>) => {
    setBusy(true);
    try {
      const r = await fn();
      setResult(r);
      if (r.kind === 'sent' || r.kind === 'link') {
        reset();
        setKept(keptSuggestions(target.mapId));
      }
    } finally {
      setBusy(false);
    }
  };
  const send = () => run(() => (editing ? changeGuestSuggestion(target.mapId, target.uuid, target.guests, editing.sid, build(), linkOrigin()) : sendGuestSuggestion(target.mapId, target.uuid, target.guests, build(), linkOrigin())));
  const withdraw = (k: KeptSuggestion) => run(() => changeGuestSuggestion(target.mapId, target.uuid, target.guests, k.sid, null, linkOrigin()));
  const edit = (k: KeptSuggestion) => {
    setResult(null);
    setEditing(k);
    setKind(k.s.kind);
    setFrom(k.s.from ?? from);
    setText(k.s.text ?? '');
    if (k.s.kind === 'place') {
      setName(k.s.name);
      setWhere(k.s.where ?? '');
    } else setPlaceId(k.s.place);
  };

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: c.background }]} testID="guest-panel">
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 32 + insets.bottom, gap: 12, maxWidth: 560, width: '100%', alignSelf: 'center' }}>
        <Text style={{ color: c.text, fontSize: 20, fontWeight: '700' }} accessibilityRole="header" maxFontSizeMultiplier={1.8}>
          {editing ? t('viewer.guest.editTitle') : t(kind === 'place' ? 'viewer.guest.propose' : 'viewer.guest.comment')}
        </Text>
        <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2}>
          {t('viewer.guest.lead')}
        </Text>
        {result?.kind === 'sent' && <Banner testID="guest-sent">{t('viewer.guest.sent')}</Banner>}
        {result?.kind === 'link' && (
          <View style={{ gap: 8 }} testID="guest-link">
            <Banner tone="warning">{t('viewer.guest.noDrop')}</Banner>
            <LinkActions link={result.url} message={t('viewer.guest.linkSentence')} shareLabel={t('viewer.guest.sendLink')} testID="guest-link" />
          </View>
        )}
        {result && result.kind !== 'sent' && result.kind !== 'link' && (
          <Banner tone="warning" testID={`guest-${result.kind}`}>
            {t(`viewer.guest.${result.kind}`)}
          </Banner>
        )}
        {!editing && (
          <Segmented
            compact
            options={[
              { value: 'place' as const, label: t('viewer.guest.kindPlace') },
              { value: 'comment' as const, label: t('viewer.guest.kindComment') },
            ]}
            value={kind}
            onChange={setKind}
            testID="guest-kind"
          />
        )}
        <Field label={t('viewer.guest.pseudo')} value={from} onChange={setFrom} help={t('viewer.guest.pseudoHelp')} testID="guest-pseudo" />
        {kind === 'place' ? (
          <>
            <Field label={t('viewer.guest.name')} value={name} onChange={setName} testID="guest-name" />
            <Field label={t('viewer.guest.where')} value={where} onChange={setWhere} testID="guest-where" />
            <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2} testID="guest-position">
              {pos ? t(editing ? 'viewer.guest.positionKept' : 'viewer.guest.position', { lat: pos.lat.toFixed(5), lon: pos.lon.toFixed(5) }) : t('viewer.guest.noPosition')}
            </Text>
          </>
        ) : (
          <View style={{ gap: 6 }} testID="guest-places">
            <Text style={{ color: c.text, fontSize: 14, fontWeight: '600' }} maxFontSizeMultiplier={2}>
              {t('viewer.guest.aboutPlace')}
            </Text>
            {target.places.length === 0 && <Text style={{ color: c.textMuted }}>{t('viewer.guest.noPlaces')}</Text>}
            {target.places.map((p) => (
              <Pressable
                key={p.p}
                accessibilityRole="radio"
                aria-checked={p.p === placeId}
                onPress={() => setPlaceId(p.p)}
                style={{ padding: 10, borderRadius: 10, borderWidth: 1, borderColor: p.p === placeId ? c.accent : c.border, backgroundColor: c.surface }}
                testID={`guest-place-${p.name}`}
              >
                <Text style={{ color: c.text, fontSize: 15 }} maxFontSizeMultiplier={2}>
                  {p.name}
                </Text>
              </Pressable>
            ))}
          </View>
        )}
        <Field label={t(kind === 'place' ? 'viewer.guest.note' : 'viewer.guest.commentField')} value={text} onChange={setText} testID="guest-text" />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Button label={busy ? t('viewer.guest.sending') : editing ? t('viewer.guest.save') : t('viewer.guest.send')} disabled={!ready || busy} onPress={() => void send()} testID="guest-send" />
          {editing && <Button kind="secondary" label={t('viewer.guest.cancel')} onPress={reset} testID="guest-cancel" />}
        </View>

        {kept.length > 0 && (
          <View style={{ gap: 8, marginTop: 8 }} testID="guest-mine">
            <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }} accessibilityRole="header" maxFontSizeMultiplier={1.8}>
              {t('viewer.guest.mine')}
            </Text>
            <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
              {t('viewer.guest.mineLead')}
            </Text>
            {kept.map((k) => {
              const done = target.guests.done.includes(k.sid);
              return (
                <View key={k.sid} style={{ padding: 10, borderRadius: 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface, gap: 6 }} testID="guest-mine-item">
                  <Text style={{ color: c.text, fontSize: 15, fontWeight: '600' }} maxFontSizeMultiplier={2}>
                    {k.s.kind === 'place' ? k.s.name : t('viewer.guest.commentOn', { name: k.s.placeName ?? '' })}
                  </Text>
                  {k.s.text ? <Text style={{ color: c.textMuted, fontSize: 13 }}>{k.s.text}</Text> : null}
                  {done ? (
                    <Text style={{ color: c.textMuted, fontSize: 13 }} testID="guest-mine-done">
                      {t('viewer.guest.processed')}
                    </Text>
                  ) : (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      <Button kind="secondary" label={t('viewer.guest.edit')} disabled={busy} onPress={() => edit(k)} testID="guest-mine-edit" />
                      <Button kind="secondary" label={t('viewer.guest.withdraw')} disabled={busy} onPress={() => void withdraw(k)} testID="guest-mine-withdraw" />
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        )}
        <Button kind="secondary" label={t('viewer.guest.close')} onPress={onClose} testID="guest-close" />
      </ScrollView>
    </View>
  );
}
