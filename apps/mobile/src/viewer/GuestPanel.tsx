/**
 * Suggestions without an account on a community map's public page (viewer/guest.ts), inline like
 * the app's map: a long press (or a right click) on an empty spot, or a tap on a named place of the
 * base map, opens "Add a place here"; a place's card has "Add a comment". Both ask for a pseudonym
 * (required, remembered in this browser).
 *
 * What this browser sent and the moderators have not processed yet shows to this visitor only: a
 * dashed pin for a place (its card: "Awaiting approval", edit, withdraw), the comment in its place's
 * card with the same label. Processed: approved ones show like any community content, refused ones
 * are said once ("not accepted"), then forgotten (`reconcileKept`).
 */
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { communityUrl, type CommunityFav, type CommunityStatus, type CommunityTag, type GuestDetails, type GuestInboxes, type Suggestion } from '@triangulair/sync';

import { Banner, Button } from '../components/ui';
import { LinkActions } from '../contacts/ui';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { linkOrigin } from '../links/origin';
import { Field } from '../storage/components';
import { changeGuestSuggestion, keptSuggestions, reconcileKept, rememberedPseudo, sendGuestSuggestion, type GuestPublished, type GuestSendResult, type KeptSuggestion } from './guest';
import { LinkifiedText } from '../components/LinkifiedText';
import { FavBubble, FavToggles, MapTagPicker, MoreDetails, StatusPicker, detailsOf, tagLabel, type TagRef } from '../community/ContribFields';
import { KeepPrompt } from './AccountRequest';

export interface GuestTarget {
  mapId: string;
  uuid: string;
  guests: GuestInboxes;
  published: GuestPublished[];
  /** The map's categories, most used first (with their looks). */
  tags: CommunityTag[];
  /** The map's tag for an OpenStreetMap category, when its contributors already use one. */
  catTags: Record<string, CommunityTag>;
  /** The map link fragment (remembered with the suggestions: an account made here later takes them over). */
  link?: string;
}

export interface Guest {
  /** Whether this map takes suggestions without an account (on, with at least one inbox). */
  on: boolean;
  tags: CommunityTag[];
  catTags: Record<string, CommunityTag>;
  /** This browser's suggestions still waiting for the moderators. */
  kept: KeptSuggestion[];
  /** Refused since this browser last looked: said once. */
  refused: KeptSuggestion[];
  dismissRefused: () => void;
  /** A new suggestion, or a change of one of this browser's (`sid`). */
  send: (s: Suggestion, sid?: string, x?: GuestDetails | null) => Promise<GuestSendResult>;
  withdraw: (sid: string) => Promise<GuestSendResult>;
}

export function useGuest(target: GuestTarget): Guest {
  const [kept, setKept] = useState<KeptSuggestion[]>([]);
  const [refused, setRefused] = useState<KeptSuggestion[]>([]);
  useEffect(() => {
    const r = reconcileKept(target.mapId, target.guests.done, target.published);
    setKept(r.pending);
    setRefused(r.refused);
  }, [target.mapId, target.guests, target.published]);
  const refresh = useCallback(() => setKept(keptSuggestions(target.mapId).filter((k) => !target.guests.done.includes(k.sid))), [target.mapId, target.guests]);
  const after = useCallback(
    (r: GuestSendResult) => {
      if (r.kind === 'sent' || r.kind === 'link') refresh();
      return r;
    },
    [refresh],
  );
  return {
    on: target.guests.on && target.guests.inboxes.length > 0,
    tags: target.tags,
    catTags: target.catTags,
    kept,
    refused,
    dismissRefused: () => setRefused([]),
    send: (s, sid, x) =>
      (sid ? changeGuestSuggestion(target.mapId, target.uuid, target.guests, sid, s, linkOrigin(), { x: x ?? null }) : sendGuestSuggestion(target.mapId, target.uuid, target.guests, s, linkOrigin(), { x: x ?? null, ...(target.link && { mapFragment: target.link }) })).then(after),
    withdraw: (sid) => changeGuestSuggestion(target.mapId, target.uuid, target.guests, sid, null, linkOrigin()).then(after),
  };
}

const today = () => new Date().toISOString().slice(0, 10);

/** What sending gave: the link to send (no drop answered), or why it was not sent. */
function SendResult({ result }: { result: GuestSendResult | null }) {
  const { t } = useI18n();
  const c = useUiColors();
  if (!result || result.kind === 'sent') return null;
  if (result.kind === 'link') {
    return (
      <View style={{ gap: 8 }} testID="guest-link">
        <Banner tone="warning">{t('viewer.guest.noDrop')}</Banner>
        <Text style={{ color: c.textMuted, fontSize: 12 }} maxFontSizeMultiplier={2} testID="guest-link-why">
          {result.reason === 'refused' ? t('viewer.guest.why.refused', { status: result.status }) : t(`viewer.guest.why.${result.reason}`)}
        </Text>
        <LinkActions link={result.url} message={t('viewer.guest.linkSentence')} shareLabel={t('viewer.guest.sendLink')} testID="guest-link" />
      </View>
    );
  }
  return (
    <Banner tone="warning" testID={`guest-${result.kind}`}>
      {t(`viewer.guest.${result.kind}`)}
    </Banner>
  );
}

function Lead() {
  const c = useUiColors();
  const { t } = useI18n();
  return (
    <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
      {t('viewer.guest.lead')}
    </Text>
  );
}

/**
 * "Add a place here": at the spot pressed on the map (or a base map place, its name filled in), or
 * a change of one of this browser's place suggestions. A sheet over the map, like a place's card.
 */
export interface AddAt {
  lat: number;
  lon: number;
  name?: string;
  /** A place of the base map: its OpenStreetMap category and id. */
  cat?: string;
  osm?: string;
}

export function AddHereSheet({ guest, at, editing, onClose }: { guest: Guest; at: AddAt; editing?: KeptSuggestion | null; onClose: (sent: boolean) => void }) {
  const c = useUiColors();
  const { t } = useI18n();
  const prev = editing?.s.kind === 'place' ? editing.s : null;
  const px = editing?.x;
  const [from, setFrom] = useState(() => prev?.from ?? rememberedPseudo());
  const [name, setName] = useState(prev?.name ?? at.name ?? '');
  const [where, setWhere] = useState(prev?.where ?? '');
  const [text, setText] = useState(prev?.text ?? '');
  const [url, setUrl] = useState(prev?.url ?? '');
  // A place of the base map: its category prefilled with the map's tag for it, when there is one.
  const [tags, setTags] = useState<TagRef[]>(() => {
    if (px) return px.tags ?? [];
    const m = at.cat ? guest.catTags[at.cat] : undefined;
    return m ? [{ name: m.name, ...(m.parent && { parent: m.parent }) }] : [];
  });
  const [other, setOther] = useState<string | null>(px?.other ?? null);
  const [fav, setFav] = useState<CommunityFav | null>(px?.fav ?? null);
  const [status, setStatus] = useState<CommunityStatus | null>(px?.status ?? null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<GuestSendResult | null>(null);
  const pos = prev?.lat !== undefined && prev.lon !== undefined ? { lat: prev.lat, lon: prev.lon } : at;
  const osm = px?.osm ?? at.osm;
  const cat = px?.cat ?? at.cat;
  const hasCategory = tags.length > 0 || !!other?.trim();
  const badUrl = !!url.trim() && !communityUrl(url);
  const ready = !!from.trim() && !!name.trim() && hasCategory && !badUrl && result?.kind !== 'link';
  const send = async () => {
    setBusy(true);
    try {
      const link = communityUrl(url);
      const s: Suggestion = { v: 1, kind: 'place', name, ...(where && { where }), ...(link && { url: link }), lat: Number(pos.lat.toFixed(6)), lon: Number(pos.lon.toFixed(6)), ...(text && { text }), from, at: today() };
      const r = await guest.send(s, editing?.sid, detailsOf({ tags, other, fav, status, osm, cat }));
      setResult(r);
      if (r.kind === 'sent') onClose(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={[styles.sheet, { backgroundColor: c.surface, borderColor: c.border, shadowColor: c.shadow }]} testID="guest-add-here">
      <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 10 }} keyboardShouldPersistTaps="handled">
        <View style={styles.head}>
          <Text style={{ color: c.text, fontSize: 18, fontWeight: '700', flex: 1 }} accessibilityRole="header" maxFontSizeMultiplier={1.8}>
            {editing ? t('viewer.guest.editTitle') : t('viewer.guest.addHere')}
          </Text>
          <Pressable onPress={() => onClose(false)} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('viewer.close')} testID="guest-add-close">
            <Text style={{ color: c.textMuted, fontSize: 18 }} maxFontSizeMultiplier={1.4}>
              ✕
            </Text>
          </Pressable>
        </View>
        <Lead />
        <Field label={t('viewer.guest.pseudo')} value={from} onChange={setFrom} help={t('viewer.guest.pseudoHelp')} testID="guest-pseudo" />
        <Field label={t('viewer.guest.name')} value={name} onChange={setName} testID="guest-name" />
        <MapTagPicker tags={guest.tags} selected={tags} onChange={setTags} other={other} onOther={setOther} required testID="guest-tags" />
        <FavToggles value={fav} onChange={setFav} testID="guest-fav" />
        <MoreDetails open={!!(prev?.text || prev?.where || prev?.url || px?.status)} testID="guest-more">
          <Field label={t('viewer.guest.note')} value={text} onChange={setText} help={t('contrib.public')} testID="guest-text" />
          <Field label={t('viewer.guest.where')} value={where} onChange={setWhere} testID="guest-where" />
          <Field label={t('contrib.link')} value={url} onChange={setUrl} {...(badUrl && { help: t('contrib.badLink') })} testID="guest-url" />
          <StatusPicker value={status} onChange={setStatus} testID="guest-status" />
        </MoreDetails>
        {!hasCategory && !!name.trim() && (
          <Text style={{ color: c.textMuted, fontSize: 12 }} maxFontSizeMultiplier={2} testID="guest-need-category">
            {t('contrib.needCategory')}
          </Text>
        )}
        <Text style={{ color: c.textMuted, fontSize: 12 }} maxFontSizeMultiplier={2} testID="guest-position">
          {t('viewer.guest.positionHere', { lat: pos.lat.toFixed(5), lon: pos.lon.toFixed(5) })}
        </Text>
        <SendResult result={result} />
        <View style={styles.row}>
          <Button label={busy ? t('viewer.guest.sending') : editing ? t('viewer.guest.save') : t('viewer.guest.send')} disabled={!ready || busy} onPress={() => void send()} testID="guest-send" />
          <Button kind="secondary" label={result?.kind === 'link' ? t('viewer.guest.close') : t('viewer.guest.cancel')} onPress={() => onClose(result?.kind === 'link')} testID="guest-cancel" />
        </View>
      </ScrollView>
    </View>
  );
}

/** "Add a comment" on a place's card (or a change of one of this browser's comments). */
export function CommentBox({ guest, place, editing, onDone }: { guest: Guest; place: { p: string; name: string }; editing?: KeptSuggestion | null; onDone: () => void }) {
  const { t } = useI18n();
  const prev = editing?.s.kind === 'comment' ? editing.s : null;
  const [from, setFrom] = useState(() => prev?.from ?? rememberedPseudo());
  const [text, setText] = useState(prev?.text ?? '');
  const [fav, setFav] = useState<CommunityFav | null>(editing?.x?.fav ?? null);
  const [status, setStatus] = useState<CommunityStatus | null>(editing?.x?.status ?? null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<GuestSendResult | null>(null);
  const ready = !!from.trim() && !!text.trim() && result?.kind !== 'link';
  const send = async () => {
    setBusy(true);
    try {
      const r = await guest.send({ v: 1, kind: 'comment', place: place.p, placeName: place.name, text, from, at: today() }, editing?.sid, detailsOf({ tags: [], other: null, fav, status }));
      setResult(r);
      if (r.kind === 'sent') onDone();
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: 8 }} testID="guest-comment-box">
      <Lead />
      <Field label={t('viewer.guest.pseudo')} value={from} onChange={setFrom} help={t('viewer.guest.pseudoHelp')} testID="guest-pseudo" />
      <Field label={t('viewer.guest.commentField')} value={text} onChange={setText} help={t('contrib.public')} testID="guest-text" />
      <FavToggles value={fav} onChange={setFav} testID="guest-fav" />
      <MoreDetails open={!!editing?.x?.status} testID="guest-more">
        <StatusPicker value={status} onChange={setStatus} testID="guest-status" />
      </MoreDetails>
      <SendResult result={result} />
      <View style={styles.row}>
        <Button label={busy ? t('viewer.guest.sending') : editing ? t('viewer.guest.save') : t('viewer.guest.send')} disabled={!ready || busy} onPress={() => void send()} testID="guest-send" />
        <Button kind="secondary" label={result?.kind === 'link' ? t('viewer.guest.close') : t('viewer.guest.cancel')} onPress={onDone} testID="guest-cancel" />
      </View>
    </View>
  );
}

/** One of this browser's suggestions, waiting: the label, and Edit / Withdraw. */
function PendingActions({ guest, k, onEdit }: { guest: Guest; k: KeptSuggestion; onEdit: () => void }) {
  const c = useUiColors();
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<GuestSendResult | null>(null);
  const withdraw = async () => {
    setBusy(true);
    try {
      setResult(await guest.withdraw(k.sid));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: c.textMuted, fontSize: 12, fontStyle: 'italic' }} maxFontSizeMultiplier={2} testID="guest-pending-label">
        {t('viewer.guest.pending')}
      </Text>
      <SendResult result={result} />
      <View style={styles.row}>
        <Button kind="secondary" label={t('viewer.guest.edit')} disabled={busy} onPress={onEdit} testID="guest-pending-edit" />
        <Button kind="secondary" label={t('viewer.guest.withdraw')} disabled={busy} onPress={() => void withdraw()} testID="guest-pending-withdraw" />
      </View>
      <KeepPrompt />
    </View>
  );
}

/** The comments this browser sent about a place, waiting (in that place's card), and "Add a comment". */
export function CardGuestSection({ guest, place }: { guest: Guest; place: { p: string; name: string } }) {
  const c = useUiColors();
  const { t } = useI18n();
  const [writing, setWriting] = useState<KeptSuggestion | 'new' | null>(null);
  useEffect(() => setWriting(null), [place.p]);
  const mine = guest.kept.filter((k) => k.s.kind === 'comment' && k.s.place === place.p);
  return (
    <View style={{ gap: 8 }}>
      {mine.map((k) =>
        writing !== 'new' && writing?.sid === k.sid ? null : (
          <View key={k.sid} style={[styles.pending, { borderColor: c.textMuted }]} testID="guest-pending-comment">
            <View style={styles.row}>
              {k.x?.fav ? <FavBubble fav={k.x.fav} /> : null}
              <Text style={{ color: c.textMuted, fontSize: 12, fontWeight: '600' }} maxFontSizeMultiplier={2}>
                {t('viewer.guest.by', { name: k.s.from ?? '' })}
              </Text>
            </View>
            <Text style={{ color: c.text, fontSize: 15 }} maxFontSizeMultiplier={2}>
              <LinkifiedText text={k.s.text ?? ''} />
            </Text>
            <PendingActions guest={guest} k={k} onEdit={() => setWriting(k)} />
          </View>
        ),
      )}
      {writing ? (
        <CommentBox guest={guest} place={place} editing={writing === 'new' ? null : writing} onDone={() => setWriting(null)} />
      ) : (
        guest.on && (
          <Pressable accessibilityRole="button" onPress={() => setWriting('new')} testID="guest-add-comment">
            <Text style={{ color: c.accent, fontSize: 15, fontWeight: '600' }} maxFontSizeMultiplier={2}>
              {`+ ${t('viewer.guest.comment')}`}
            </Text>
          </Pressable>
        )
      )}
    </View>
  );
}

/** The card of one of this browser's place suggestions, waiting (its dashed pin tapped). */
export function PendingPlaceCard({ guest, k, onEdit, onClose }: { guest: Guest; k: KeptSuggestion; onEdit: () => void; onClose: () => void }) {
  const c = useUiColors();
  const { t } = useI18n();
  if (k.s.kind !== 'place') return null;
  return (
    <View style={[styles.sheet, styles.pendingCard, { backgroundColor: c.surface, borderColor: c.textMuted, shadowColor: c.shadow }]} testID="guest-pending-card">
      <View style={styles.head}>
        <Text style={{ color: c.text, fontSize: 18, fontWeight: '700', flex: 1 }} accessibilityRole="header" maxFontSizeMultiplier={1.8} testID="guest-pending-name">
          {k.s.name}
        </Text>
        <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('viewer.close')} testID="guest-pending-close">
          <Text style={{ color: c.textMuted, fontSize: 18 }} maxFontSizeMultiplier={1.4}>
            ✕
          </Text>
        </Pressable>
      </View>
      {k.x?.tags?.length || k.x?.other ? (
        <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2} testID="guest-pending-category">
          {[...(k.x.tags ?? []).map(tagLabel), ...(k.x.other ? [k.x.other] : [])].join(', ')}
        </Text>
      ) : null}
      {k.s.where ? <Text style={{ color: c.textMuted, fontSize: 13 }}>{k.s.where}</Text> : null}
      <View style={styles.row}>
        {k.x?.fav ? <FavBubble fav={k.x.fav} /> : null}
        <Text style={{ color: c.textMuted, fontSize: 12, fontWeight: '600' }} maxFontSizeMultiplier={2}>
          {t('viewer.guest.by', { name: k.s.from ?? '' })}
        </Text>
      </View>
      {k.s.text ? <Text style={{ color: c.text, fontSize: 15 }}>{k.s.text}</Text> : null}
      <PendingActions guest={guest} k={k} onEdit={onEdit} />
    </View>
  );
}

/** "Not accepted": the suggestions refused since this browser last looked, said once. */
export function RefusedNotice({ guest }: { guest: Guest }) {
  const { t } = useI18n();
  if (guest.refused.length === 0) return null;
  const names = guest.refused.map((k) => (k.s.kind === 'place' ? k.s.name : t('viewer.guest.commentOn', { name: k.s.placeName ?? '' }))).join(', ');
  return (
    <View style={styles.row} testID="guest-refused">
      <Banner tone="warning">{t('viewer.guest.refused', { count: guest.refused.length, names })}</Banner>
      <Button kind="secondary" label={t('viewer.guest.ok')} onPress={guest.dismissRefused} testID="guest-refused-ok" />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  pending: { gap: 4, padding: 8, borderRadius: 10, borderWidth: 1.5, borderStyle: 'dashed' },
  pendingCard: { borderWidth: 1.5, borderStyle: 'dashed', gap: 6 },
  sheet: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 28,
    maxWidth: 560,
    alignSelf: 'center',
    padding: 14,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    shadowOpacity: 0.15,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
});
