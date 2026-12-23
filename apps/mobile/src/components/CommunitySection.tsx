/**
 * Community maps and a place (spec "Community maps").
 *
 * - `CommunitySection`, on the place card of the main map: one discreet line per map the place is
 *   in ("In the map …", and "Open in the map"). Nothing else of the map there (0.9.0-beta.49): its
 *   contributors' comments are with the other comments at the top of the card (CommentsSection),
 *   and its tags, history and editing are on the map's own screen.
 * - `CommunityPlaceDetails`, on the community map's screen (app/community/[id].tsx), when a place
 *   is opened: who added it and when; for contributors, my review in the map (a comment: no star
 *   ratings since 0.9.0-beta.49), editing the place in the map (name, position, OSM link), its tags
 *   in the map, and its history ("added by X on…, renamed by Y on…"), undone changes marked.
 */
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { communityUrl, type CommunityFav, type CommunityPlace, type CommunityStatus, type HistoryEntry } from '@triangulair/sync';
import { FavCounts, FavToggles, StatusPicker } from '../community/ContribFields';

import { osmIdFrom } from '../community/osmId';
import { useData } from '../data/DataProvider';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useSync } from '../sync/SyncProvider';
import { Banner, Button, Pill, SectionTitle } from './ui';

const WRITERS = new Set(['creator', 'moderator', 'member', 'pending']);

/** The community map screen, opened on one of its places. */
export function communityPlaceHref(id: string, p: string): Href {
  return `/community/${encodeURIComponent(id)}?p=${encodeURIComponent(p)}` as Href;
}

export function CommunitySection({ placeId }: { placeId: string }) {
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  const sync = useSync();
  const { version } = useData();
  const ctl = sync.controller();
  const svc = ctl?.communityService() ?? null;
  const at = useMemo(() => {
    try {
      if (!svc) return [];
      const names = new Map(svc.list().map((m) => [m.id, m.name]));
      return svc.placesAt(placeId).map((x) => ({ ...x, name: names.get(x.id) || '' }));
    } catch {
      return [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svc, placeId, version, sync.snapshot]);
  if (!svc || at.length === 0) return null;
  return (
    <>
      {at.map((x) => (
        <View key={`${x.id}|${x.p}`} style={[styles.line, { borderColor: c.border }]} testID="card-community">
          <Text style={{ color: c.textMuted, fontSize: 13, flexShrink: 1 }} maxFontSizeMultiplier={2} testID="card-community-title">
            {t('community.card.title', { name: x.name || t('community.unnamed') })}
          </Text>
          <Button kind="secondary" label={t('community.card.openMap')} onPress={() => router.push(communityPlaceHref(x.id, x.p))} testID="card-community-open" />
        </View>
      ))}
    </>
  );
}

export function CommunityPlaceDetails({ id, p }: { id: string; p: string }) {
  const c = useUiColors();
  const { t, locale } = useI18n();
  const sync = useSync();
  const { version } = useData();
  const ctl = sync.controller();
  const svc = ctl?.communityService() ?? null;
  const me = ctl?.owner() ?? '';
  const data = useMemo(() => {
    if (!svc) return null;
    try {
      const s = svc.view(id);
      const info = svc.list().find((m) => m.id === id);
      return { place: s.places.get(p) ?? null, history: s.history.get(p) ?? [], name: s.name || info?.name || '', role: info?.role ?? 'subscriber', members: s.members };
    } catch {
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svc, id, p, version, sync.snapshot]);
  const mine = data?.place?.reviews.find((r) => r.member === me) ?? null;
  const [comment, setComment] = useState(mine?.comment ?? '');
  const [fav, setFav] = useState<CommunityFav | null>(mine?.fav ?? null);
  useEffect(() => {
    setComment(mine?.comment ?? '');
  }, [mine?.comment]);
  useEffect(() => {
    setFav(mine?.fav ?? null);
  }, [mine?.fav]);
  const [editing, setEditing] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [tag, setTag] = useState('');
  if (!data?.place) return null;
  const pl = data.place;
  const writer = WRITERS.has(data.role);
  const date = (iso: string) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));
  const nameOf = (key: string) => data.members.find((m) => m.key === key)?.name || t('community.member.noName');
  const edit = (fn: Parameters<NonNullable<typeof ctl>['communityEdit']>[0]) => ctl?.communityEdit(fn);

  return (
    <View style={[styles.box, { borderColor: c.border, backgroundColor: c.surfaceAlt }]} testID="community-place-details">
      <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2} testID="card-community-added">
        {t('community.card.addedBy', { name: nameOf(pl.created.by), date: date(pl.created.at) })}
      </Text>
      {data.role === 'pending' && <Banner>{t('community.card.pending')}</Banner>}
      {pl.status ? (
        <Text style={{ color: c.text, fontSize: 13, fontWeight: '600' }} maxFontSizeMultiplier={2} testID="card-community-status">
          {`× ${t(`contrib.status.${pl.status}`)}`}
        </Text>
      ) : null}
      <FavCounts favs={pl.favs} testID="card-community-favs" />

      <TagsInMap pl={pl} writer={writer} onTag={(name, on) => edit((s) => s.setTag(id, p, { name }, on))} value={tag} onValue={setTag} />

      {writer ? (
        <>
          <SectionTitle>{t('community.card.myReview')}</SectionTitle>
          <TextInput
            value={comment}
            onChangeText={setComment}
            placeholder={t('community.card.reviewPlaceholder')}
            placeholderTextColor={c.textMuted}
            multiline
            style={[styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.surface }]}
            accessibilityLabel={t('community.card.myReview')}
            testID="card-community-comment"
          />
          <FavToggles value={fav} onChange={setFav} testID="card-community-fav" />
          <View style={styles.row}>
            <Button label={t('community.card.saveReview')} disabled={!comment.trim() && !fav} onPress={() => edit((s) => s.review(id, p, { comment, fav }))} testID="card-community-save-review" />
            {mine && <Button kind="secondary" label={t('community.card.removeReview')} onPress={() => edit((s) => s.review(id, p, {}))} testID="card-community-remove-review" />}
          </View>
          {editing ? (
            <EditPlace
              pl={pl}
              onCancel={() => setEditing(false)}
              onSave={(patch) => {
                edit((s) => s.editPlace(id, p, patch));
                setEditing(false);
              }}
            />
          ) : (
            <Button kind="secondary" label={t('community.card.edit')} onPress={() => setEditing(true)} testID="card-community-edit" />
          )}
        </>
      ) : data.role === 'subscriber' ? (
        <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
          {t('community.card.joinFirst')}
        </Text>
      ) : null}

      <Button kind="secondary" label={showHistory ? t('community.card.historyHide') : t('community.card.historyShow')} onPress={() => setShowHistory(!showHistory)} testID="card-community-history-toggle" />
      {showHistory && <History entries={data.history} date={date} />}
    </View>
  );
}

function TagsInMap({ pl, writer, onTag, value, onValue }: { pl: CommunityPlace; writer: boolean; onTag: (name: string, on: boolean) => void; value: string; onValue: (v: string) => void }) {
  const c = useUiColors();
  const { t } = useI18n();
  if (!writer && pl.tags.length === 0) return null;
  return (
    <View style={{ gap: 6 }} testID="card-community-tags">
      <Text style={{ color: c.textMuted, fontSize: 13, fontWeight: '600' }} maxFontSizeMultiplier={2}>
        {t('community.card.tags')}
      </Text>
      <View style={styles.wrap}>
        {pl.tags.map((tg) => (
          <Pill
            key={tg.name}
            label={tg.parent ? `${tg.parent} › ${tg.name}` : tg.name}
            {...(tg.color && { color: tg.color })}
            {...(writer && { onRemove: () => onTag(tg.name, false), removeLabel: t('community.card.removeTag', { name: tg.name }) })}
            testID={`card-community-tag-${tg.name}`}
          />
        ))}
      </View>
      {writer && (
        <View style={styles.row}>
          <TextInput
            value={value}
            onChangeText={onValue}
            placeholder={t('community.card.tagPlaceholder')}
            placeholderTextColor={c.textMuted}
            style={[styles.inputLine, { color: c.text, borderColor: c.border, backgroundColor: c.surface }]}
            accessibilityLabel={t('community.card.addTag')}
            testID="card-community-tag-input"
          />
          <Button
            kind="secondary"
            label={t('community.card.addTag')}
            disabled={!value.trim()}
            onPress={() => {
              onTag(value.trim(), true);
              onValue('');
            }}
            testID="card-community-tag-add"
          />
        </View>
      )}
    </View>
  );
}

function EditPlace({
  pl,
  onSave,
  onCancel,
}: {
  pl: CommunityPlace;
  onSave: (patch: { name: string; geometry?: CommunityPlace['geom']; osm: string | null; url: string | null; status: CommunityStatus | null }) => void;
  onCancel: () => void;
}) {
  const c = useUiColors();
  const { t } = useI18n();
  const [name, setName] = useState(pl.name);
  const [lat, setLat] = useState(pl.geom.type === 'Point' ? String(pl.lat) : '');
  const [lon, setLon] = useState(pl.geom.type === 'Point' ? String(pl.lon) : '');
  const [osm, setOsm] = useState(pl.osm?.replace(/^osm:/, '') ?? '');
  const [url, setUrl] = useState(pl.url ?? '');
  const [status, setStatus] = useState<CommunityStatus | null>(pl.status);
  const [bad, setBad] = useState(false);
  const field = (label: string, value: string, onChange: (v: string) => void, testID: string) => (
    <View style={{ gap: 4 }}>
      <Text style={{ color: c.textMuted, fontSize: 13, fontWeight: '600' }} maxFontSizeMultiplier={2}>
        {label}
      </Text>
      <TextInput value={value} onChangeText={onChange} autoCapitalize="none" autoCorrect={false} accessibilityLabel={label} style={[styles.inputLine, { color: c.text, borderColor: c.border, backgroundColor: c.surface }]} testID={testID} />
    </View>
  );
  const save = () => {
    const id = osmIdFrom(osm);
    const la = Number(lat);
    const lo = Number(lon);
    const point = pl.geom.type === 'Point';
    const okPos = !point || (lat.trim() !== '' && lon.trim() !== '' && Number.isFinite(la) && Number.isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180);
    if (!name.trim() || id === undefined || !okPos || (url.trim() !== '' && !communityUrl(url))) {
      setBad(true);
      return;
    }
    onSave({ name: name.trim(), osm: id, url: communityUrl(url), status, ...(point && (la !== pl.lat || lo !== pl.lon) && { geometry: { type: 'Point' as const, coordinates: [lo, la] } }) });
  };
  return (
    <View style={{ gap: 8 }} testID="card-community-editor">
      {field(t('community.card.editName'), name, setName, 'card-community-edit-name')}
      {pl.geom.type === 'Point' && (
        <View style={styles.row}>
          <View style={{ flex: 1 }}>{field(t('community.card.editLat'), lat, setLat, 'card-community-edit-lat')}</View>
          <View style={{ flex: 1 }}>{field(t('community.card.editLon'), lon, setLon, 'card-community-edit-lon')}</View>
        </View>
      )}
      {field(t('community.card.editOsm'), osm, setOsm, 'card-community-edit-osm')}
      {field(t('contrib.link'), url, setUrl, 'card-community-edit-url')}
      <StatusPicker value={status} onChange={setStatus} testID="card-community-edit-status" />
      {bad && <Banner tone="warning">{t('community.card.editBad')}</Banner>}
      <View style={styles.row}>
        <Button label={t('community.card.editSave')} onPress={save} testID="card-community-edit-save" />
        <Button kind="secondary" label={t('common.cancel')} onPress={onCancel} testID="card-community-edit-cancel" />
      </View>
    </View>
  );
}

function History({ entries, date }: { entries: readonly HistoryEntry[]; date: (iso: string) => string }) {
  const c = useUiColors();
  const { t } = useI18n();
  return (
    <View style={{ gap: 4 }} testID="card-community-history">
      <Text style={{ color: c.textMuted, fontSize: 13, fontWeight: '600' }} maxFontSizeMultiplier={2}>
        {t('community.card.history')}
      </Text>
      {entries.map((e) => (
        <Text key={e.opId} style={{ color: e.ignored ? c.textMuted : c.text, fontSize: 13, textDecorationLine: e.ignored ? 'line-through' : 'none' }} maxFontSizeMultiplier={2} testID="card-community-history-entry">
          {`${date(e.at)} · ${t(`community.history.${e.action}`, { name: e.name || t('community.member.noName'), detail: e.detail ?? '' })}${e.ignored ? ` (${t(`community.history.ignored.${e.ignored}`)})` : ''}`}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 12, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
  box: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 8, marginTop: 12 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  input: { borderWidth: 1, borderRadius: 10, padding: 10, minHeight: 70, fontSize: 15, textAlignVertical: 'top' },
  inputLine: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 15, minWidth: 140 },
});
