/**
 * My own place (or zone) and community maps, on its card (spec "Community maps" > "My places in a
 * map"): "Add to a community map…" (the maps I contribute to; a map I only follow offers to
 * contribute first), with the review to leave there (prefilled with my comment and rating, editable;
 * an "Only me" comment only when I ask), a confirmation for a private place, and the duplicate rule
 * (already there: my review goes on it). Once there: "Also in the map …", "Update in the map" (name,
 * shape, tags, OSM link; never my review there), "Replace my review in the map…" (with a preview),
 * "Remove from the map", and "Open in the map" when the copy shows on a card of its own.
 */
import { useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import type { MyPlaceLink } from '@triangulair/sync';

import { addMineToMap, commentOnlyMe, defaultReview, isPrivatePlace, mineInput, planAdd, removeFromMap, replaceReview, reviewEditedInMap, updateInMap, type MinePlace, type ReviewChoice } from '../community/fromMine';
import { useData } from '../data/DataProvider';
import { useTags } from '../data/usePlaces';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useAppState } from '../state/AppState';
import { useSync } from '../sync/SyncProvider';
import { RatingStars } from './RatingStars';
import { Banner, Button, Pill, SectionTitle } from './ui';

export const WRITER_ROLES = new Set(['creator', 'moderator', 'member', 'pending']);

/** My place as the community helpers take it, or null when it is not mine. */
export function useMinePlace(placeId: string): MinePlace | null {
  const { repo, version } = useData();
  return useMemo(() => {
    const place = repo.getPlace(placeId);
    const save = repo.getMySaveForPlace(placeId);
    return place && save && save.deletedAt === null ? { place, save } : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo, placeId, version]);
}

/** `onlyIfLinked`: the simple form shows the section only when the place is in a community map. */
export function MyPlaceInMaps({ placeId, onlyIfLinked = false }: { placeId: string; onlyIfLinked?: boolean }) {
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  const sync = useSync();
  const { version } = useData();
  const { tags } = useTags();
  const { focusPlace } = useAppState();
  const ctl = sync.controller();
  const svc = ctl?.communityService() ?? null;
  const m = useMinePlace(placeId);
  const maps = useMemo(() => (ctl ? ctl.communities().filter((x) => !x.hidden && !x.gone) : []), [ctl, version, sync.snapshot]); // eslint-disable-line react-hooks/exhaustive-deps
  const links = useMemo(() => {
    try {
      return svc ? svc.linksOf(placeId).filter((l) => maps.some((x) => x.id === l.map) && svc.view(l.map).places.has(l.p)) : [];
    } catch {
      return [];
    }
  }, [svc, placeId, maps, version, sync.snapshot]); // eslint-disable-line react-hooks/exhaustive-deps
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<string | null>(null);
  const [review, setReview] = useState<ReviewChoice>({ comment: '', rating: null });
  const [notice, setNotice] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  if (!m || !svc || !ctl || maps.length === 0) return null;
  if (onlyIfLinked && links.length === 0) return null;

  const mapName = (id: string) => maps.find((x) => x.id === id)?.name || t('community.unnamed');
  const linked = new Set(links.map((l) => l.map));
  const candidates = maps.filter((x) => !linked.has(x.id));
  const held = defaultReview(m.save).held;
  const run = (fn: () => string | null) => {
    setFailed(false);
    try {
      setNotice(ctl.communityEdit(fn));
    } catch {
      setFailed(true);
    }
  };
  const choose = (id: string) => {
    const d = defaultReview(m.save);
    setReview({ comment: d.comment, rating: d.rating });
    setTarget(id);
    setNotice(null);
  };
  const plan = (() => {
    if (!target) return null;
    try {
      return planAdd(svc.view(target).places.values(), m, mineInput(m, tags, review).name);
    } catch {
      return null;
    }
  })();
  const add = () => {
    if (!target) return;
    run(() => {
      const r = addMineToMap(svc, target, m, tags, review, new Date());
      return t(r.result === 'added' ? 'community.mine.added' : 'community.mine.merged', { map: mapName(target), name: r.name });
    });
    setTarget(null);
    setOpen(false);
  };

  return (
    <View style={[styles.box, { borderColor: c.border }]} testID="card-mine-community">
      {links.map((l) => (
        <OneLink key={l.map} link={l} m={m} name={mapName(l.map)} placeId={placeId} onNotice={setNotice} onFail={() => setFailed(true)}
          onOpen={() => {
            const at = svc.placeIdOf(l.map, l.p);
            if (at && at !== placeId) focusPlace(at);
            else router.push(`/community/${encodeURIComponent(l.map)}` as Href);
          }}
        />
      ))}
      {notice && <Banner testID="card-mine-community-notice">{notice}</Banner>}
      {failed && <Banner tone="warning" testID="card-mine-community-failed">{t('community.mine.failed')}</Banner>}
      {candidates.length > 0 && !open && <Button kind="secondary" label={t('community.mine.add')} onPress={() => { setOpen(true); setNotice(null); }} testID="card-mine-community-add" />}
      {open && (
        <View style={{ gap: 8 }} testID="card-mine-community-dialog">
          <SectionTitle>{t('community.mine.add')}</SectionTitle>
          <View style={styles.wrap}>
            {candidates.map((x) =>
              WRITER_ROLES.has(x.role) ? (
                <Pill key={x.id} label={x.name || t('community.unnamed')} selected={target === x.id} onPress={() => choose(x.id)} testID={`card-mine-community-map-${x.name}`} />
              ) : (
                <Button key={x.id} kind="secondary" label={t('community.mine.contributeFirst', { map: x.name || t('community.unnamed') })} onPress={() => router.push(`/community/${encodeURIComponent(x.id)}` as Href)} testID={`card-mine-community-join-${x.name}`} />
              ),
            )}
          </View>
          {target && (
            <>
              {isPrivatePlace(m.save) && <Banner tone="warning" testID="card-mine-community-private">{t('community.mine.private')}</Banner>}
              {plan?.kind === 'merge' && <Banner testID="card-mine-community-duplicate">{t('community.mine.duplicate', { name: plan.place.name, map: mapName(target) })}</Banner>}
              <Text style={[styles.label, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
                {t('community.mine.reviewLabel')}
              </Text>
              <TextInput
                value={review.comment}
                onChangeText={(comment) => setReview({ ...review, comment })}
                placeholder={t('community.card.reviewPlaceholder')}
                placeholderTextColor={c.textMuted}
                multiline
                style={[styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.surface }]}
                accessibilityLabel={t('community.mine.reviewLabel')}
                testID="card-mine-community-comment"
              />
              {held && review.comment !== held && (
                <Button kind="secondary" label={t('community.mine.useOnlyMe')} onPress={() => setReview({ ...review, comment: held })} testID="card-mine-community-use-private" />
              )}
              <RatingStars value={review.rating} onChange={(rating) => setReview({ ...review, rating })} testID="card-mine-community-rating" />
              <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
                {t('community.mine.whatGoes')}
              </Text>
              <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
                {t('community.mine.noPhotos')}
              </Text>
              <View style={styles.wrap}>
                <Button label={isPrivatePlace(m.save) ? t('community.mine.addPrivate') : plan?.kind === 'merge' ? t('community.mine.addReview') : t('community.mine.confirm')} onPress={add} testID="card-mine-community-confirm" />
                <Button kind="secondary" label={t('common.cancel')} onPress={() => { setTarget(null); setOpen(false); }} />
              </View>
            </>
          )}
        </View>
      )}
    </View>
  );
}

function OneLink({ link, m, name, placeId, onNotice, onFail, onOpen }: { link: MyPlaceLink; m: MinePlace; name: string; placeId: string; onNotice: (s: string) => void; onFail: () => void; onOpen: () => void }) {
  const c = useUiColors();
  const { t } = useI18n();
  const sync = useSync();
  const { tags } = useTags();
  const ctl = sync.controller();
  const svc = ctl?.communityService() ?? null;
  const me = ctl?.owner() ?? '';
  const [preview, setPreview] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  if (!svc || !ctl) return null;
  const pl = svc.view(link.map).places.get(link.p);
  const mineThere = pl?.reviews.find((r) => r.member === me) ?? null;
  const edited = reviewEditedInMap(link, mineThere);
  const mineNow: ReviewChoice = { comment: m.save.comment.trim(), rating: m.save.rating };
  const differs = (mineThere?.comment ?? '') !== mineNow.comment || (mineThere?.rating ?? null) !== mineNow.rating;
  const edit = (fn: () => string) => {
    try {
      onNotice(ctl.communityEdit(fn));
    } catch {
      onFail();
    }
  };
  return (
    <View style={{ gap: 6 }} testID="card-mine-community-link">
      <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }} maxFontSizeMultiplier={2} testID="card-mine-community-also">
        {t('community.mine.also', { map: name })}
      </Text>
      {edited && (
        <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
          {t('community.mine.editedThere')}
        </Text>
      )}
      <View style={styles.wrap}>
        <Button kind="secondary" label={t('community.mine.update')} onPress={() => edit(() => (updateInMap(svc, link, m, tags, new Date()), t('community.mine.updated', { map: name })))} testID="card-mine-community-update" />
        {differs && <Button kind="secondary" label={t('community.mine.replace')} onPress={() => setPreview(!preview)} testID="card-mine-community-replace" />}
        <Button kind="secondary" label={t('community.mine.open')} onPress={onOpen} testID="card-mine-community-open" />
        <Button kind="secondary" label={t('community.mine.remove')} onPress={() => setConfirmRemove(true)} testID="card-mine-community-remove" />
      </View>
      {preview && (
        <View style={[styles.preview, { borderColor: c.border }]} testID="card-mine-community-preview">
          <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2}>{t('community.mine.previewNow', { text: mineThere?.comment || '—' })}</Text>
          <Text style={{ color: c.text }} maxFontSizeMultiplier={2}>{t('community.mine.previewNew', { text: mineNow.comment || '—' })}</Text>
          {commentOnlyMe(m.save) && mineNow.comment && <Banner tone="warning">{t('community.mine.previewPrivate')}</Banner>}
          <Button label={t('community.mine.replaceConfirm')} onPress={() => { setPreview(false); edit(() => (replaceReview(svc, link, placeId, mineNow, new Date()), t('community.mine.replaced', { map: name }))); }} testID="card-mine-community-replace-confirm" />
        </View>
      )}
      {confirmRemove && (
        <View style={{ gap: 6 }}>
          <Text style={{ color: c.text }} maxFontSizeMultiplier={2}>{t('community.mine.removeAsk', { map: name })}</Text>
          <View style={styles.wrap}>
            <Button kind="danger" label={t('community.mine.remove')} onPress={() => { setConfirmRemove(false); edit(() => t(removeFromMap(svc, link, placeId) === 'removed' ? 'community.mine.removed' : 'community.mine.removedKept', { map: name })); }} testID="card-mine-community-remove-confirm" />
            <Button kind="secondary" label={t('common.cancel')} onPress={() => setConfirmRemove(false)} />
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderTopWidth: 1, paddingTop: 12, marginTop: 12, gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  label: { fontSize: 13, fontWeight: '600' },
  hint: { fontSize: 13 },
  input: { borderWidth: 1, borderRadius: 10, padding: 10, minHeight: 70, fontSize: 15, textAlignVertical: 'top' },
  preview: { borderWidth: 1, borderRadius: 10, padding: 10, gap: 6 },
});
