/**
 * My own place (or zone) and community maps, on its card (spec "Community maps" > "My places in a
 * map"). Places go into a community map like into a list (the list editor's output "Community
 * map": app/lists/edit.tsx), not from each card. Once there: "Also in the map …", "Update in the
 * map" (name, shape, tags, OSM link; never my review there), "Replace my review in the map…" (with
 * a preview), "Remove from the map", and "Open in the map" when the copy shows on a card of its own.
 */
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import type { MyPlaceLink } from '@triangulair/sync';

import { commentOnlyMe, removeFromMap, replaceReview, reviewEditedInMap, updateInMap, type MinePlace, type ReviewChoice } from '../community/fromMine';
import { useData } from '../data/DataProvider';
import { useTags } from '../data/usePlaces';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useAppState } from '../state/AppState';
import { useSync } from '../sync/SyncProvider';
import { Banner, Button } from './ui';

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

/** Shown only when the place is in a community map. */
export function MyPlaceInMaps({ placeId }: { placeId: string }) {
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  const sync = useSync();
  const { version } = useData();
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
  const [notice, setNotice] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  if (!m || !svc || !ctl || links.length === 0) return null;

  const mapName = (id: string) => maps.find((x) => x.id === id)?.name || t('community.unnamed');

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
  hint: { fontSize: 13 },
  preview: { borderWidth: 1, borderRadius: 10, padding: 10, gap: 6 },
});
