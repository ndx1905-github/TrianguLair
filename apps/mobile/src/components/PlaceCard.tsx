import { useEffect, useMemo, useState } from 'react';
import { Image, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { isPersonalPlace, parseOsmPlaceId, pickNewTagColor, shownName, type SavePatch } from '@triangulair/data';
import { ownerName, selectionOwner } from '../sync/ownerName';
import { localityNamesOf } from '@triangulair/import';
import type { Photo } from '@triangulair/osm';

import { usePathname, useRouter } from 'expo-router';

import { isDueOnCardOpen } from '../closure/glue';
import { checkPlaces, resolveClosure } from '../closure/run';
import { useData } from '../data/DataProvider';
import { useFactsLookup, useTags } from '../data/usePlaces';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { osmClient } from '../osm/client';
import { classifyOsmError } from '../osm/errors';
import { cardInfo, officialStars } from '../places/card';
import { useDetailedForm } from '../places/formMode';
import { shownPlaceName } from '../places/names';
import { useNameDisplay } from '../places/useNames';
import { placeInfoOf } from '../places/model';
import { useAppState } from '../state/AppState';
import { ClosureSection } from './ClosureSection';
import { ExistenceSection, existenceShowsChecks } from './ExistenceSection';
import { PlaceMore } from './PlaceMore';
import { DirectionsSection } from './DirectionsSection';
import { discreetGoogleCheck } from '../places/verifyLinks';
import { ListsSection } from './ListsSection';
import { LinkOsmSection } from './LinkOsmSection';
import { ManualLink } from '../osmLink/ManualLink';
import type { Candidate } from '../places/add';
import { setLinked, useLinked, type LinkedPlace } from '../places/linkUndo';
import { SaveEditor, type SaveFields } from './SaveEditor';
import { FriendsSection, friendSavesOf, namesPreview } from '../sync/FriendsSection';
import { usePhotosService } from '../photos/usePhotos';
import { copyFriendPhotos, createPlannedTags, friendTagColor, planAddFromFriends } from '../places/friendCard';
import { friendTagPath } from '../tags/friendTags';
import { PhotoGallery } from '../photos/PhotoGallery';
import { CommentsSection } from './CommentsSection';
import { ProposedTranslations } from '../translation/ProposedTranslations';
import { CommunitySection } from './CommunitySection';
import { MyPlaceInMaps } from './MyPlaceInMaps';
import { CuisineSection } from './CuisineSection';
import { NameField } from './NameField';
import { isKept, reviewState, updateReview } from '../osmLink/useReview';
import { forgetLinks, recordLinks } from '../osmLink/review';
import { unlinkPlaces } from '../osmLink/match';
import { Banner, Button, Pill, SectionTitle } from './ui';
import { tagPath } from '../tags/tree';
import { detectLanguage } from '../translation/detect';

/** Refresh the OSM data of a place at most this often when its card opens. */
const REFRESH_AFTER_MS = 7 * 24 * 3600_000;

interface Props {
  placeId: string;
  onClose?: () => void;
  /** After the save went to the trash. */
  onDeleted?: () => void;
}

export type CardMode = 'read' | 'manage';

/**
 * Place card (T-107), in two modes.
 *
 * - Read (the default when a place opens, and the only mode for a place that is not mine): sober
 *   and short. Name and kind, my status (and my price level in the detailed form) on one line, my comment and my friends'
 *   (`CommentsSection`), only the tags this place has, the closure notice, today's opening and
 *   the address on one line each, Directions, photos, who else has it. Not mine: "Add to my places".
 * - A friend's place reads the same (same sections, same order): "Place · Saved by Alex" under the
 *   name, everyone's comments at the top ("Alex's comment"; no star ratings since 0.9.0-beta.49), their tags in their
 *   colours and with their path ("Restaurant › Thaï"), the opening hours, address and the place's
 *   practical details, website and phone (there is no "Edit" for it), Directions, their shared
 *   photos; then who saved it and "Add to my places", which copies what they shared
 *   (places/friendCard.ts). Saved by several friends: each one's tags under their own comment.
 * - Manage ("Edit"): everything. The full info (happy hour, practical chips, website, phone, OSM
 *   details), the tag picker, status, price, comment editing and its visibility, sharing,
 *   lists, "Report closed" and the trash. "Done" goes back to reading.
 */
export function PlaceCard({ placeId, onClose, onDeleted }: Props) {
  const c = useUiColors();
  const tr = useI18n();
  const { t } = tr;
  const { repo, mutate, version } = useData();
  const { tags } = useTags();
  const lookup = useFactsLookup();
  const router = useRouter();
  const pathname = usePathname();
  const { setTrashed, focusPlace } = useAppState();
  // "Link to this OpenStreetMap place": what it was, for the undo (offered for a while).
  const linked = useLinked();

  const place = useMemo(() => repo.getPlace(placeId), [repo, placeId, version]);
  const save = useMemo(() => {
    const s = repo.getMySaveForPlace(placeId);
    return s && s.deletedAt === null ? s : null;
  }, [repo, placeId, version]);
  const info = useMemo(() => (place ? placeInfoOf(place) : null), [place]);
  // Friends who saved it (most recent first) and their tags on it.
  const friendSaves = useMemo(() => friendSavesOf(repo.savesForPlace(placeId), repo.meId), [repo, placeId, version]);
  const friendTagRows = useMemo(() => repo.friendTags().filter((r) => r.placeId === placeId), [repo, placeId, version]);
  const photoSvc = usePhotosService();
  const [photoCopy, setPhotoCopy] = useState<{ busy: boolean; failed: number } | null>(null);
  const nameDisplay = useNameDisplay();
  const now = new Date();
  const card = place ? cardInfo(place, info, now, tr, tr.region) : null;
  // A discreet "Check on Google Maps" beside Directions on every place (not personal, not a zone).
  // In read mode, not twice: a place in doubt has it in the existence section (manage mode has none).
  // A friend's place I did not save, which a friend marked personal (their home): no Google link either.
  const friendPersonal = !save && friendSaves.some((s) => s.personal === true);
  const googleCheckManage = !!place && discreetGoogleCheck({ place, existenceLinks: false, friendPersonal });
  const googleCheckRead = googleCheckManage && !!place && !existenceShowsChecks(place, friendSaves);

  const [comment, setComment] = useState(save?.comment ?? '');
  useEffect(() => setComment(save?.comment ?? ''), [save?.id, save?.comment]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [mode, setMode] = useState<CardMode>('read');
  // The simple form (places/formMode.ts): "More details" shows every field for this place.
  const detailed = useDetailedForm();
  const [expanded, setExpanded] = useState(false);
  const full = detailed || expanded;
  const inLists = useMemo(() => (save ? repo.listsContaining(save.id).length > 0 : false), [repo, save, version]);
  // "Link to OpenStreetMap…": picked by hand (osmLink/ManualLink.tsx), for the place shown.
  const [manualFor, setManualFor] = useState<string | null>(null);
  useEffect(() => {
    setMode('read');
    setExpanded(false);
    setConfirmDelete(false);
    setPhotoCopy(null);
  }, [placeId]);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [offline, setOffline] = useState(false);

  // Enrich from OSM: refresh the cached tags (monthly in the spec; here when stale), then photos.
  const osmRef = place ? parseOsmPlaceId(place.id) : null;
  useEffect(() => {
    if (!place || !osmRef) return;
    const ctrl = new AbortController();
    const osm = osmClient();
    (async () => {
      let current = info;
      const stale = !place.osmSyncedAt || Date.now() - place.osmSyncedAt > REFRESH_AFTER_MS;
      if (save && (stale || isDueOnCardOpen(place, new Date()))) {
        // My place: the refresh is the closed-place check (spec: card opened, last check over a month old).
        try {
          const [res] = await checkPlaces([place], osm, mutate, ctrl.signal);
          if (res?.place) current = res.place;
        } catch (e) {
          if (classifyOsmError(e) === 'aborted') return;
          setOffline(true);
        }
      } else if (stale) {
        try {
          const fresh = await osm.overpass.getPlace({ type: osmRef.osmType, id: osmRef.osmId }, { signal: ctrl.signal });
          if (fresh && !ctrl.signal.aborted) {
            mutate(() =>
              repo.updatePlaceOsmData(place.id, {
                osmTags: fresh.tags,
                openingHours: fresh.openingHours ?? null,
                address: fresh.address.formatted ?? null,
                website: fresh.contact.website ?? null,
                phone: fresh.contact.phones[0] ?? null,
                osmSyncedAt: Date.now(),
              }),
            );
            current = fresh;
          }
        } catch (e) {
          if (classifyOsmError(e) === 'aborted') return;
          setOffline(true);
        }
      }
      if (!current) return;
      try {
        const list = await osm.placePhotos(current, { signal: ctrl.signal, limit: 4, width: 480 });
        if (!ctrl.signal.aborted) setPhotos(list);
      } catch (e) {
        if (classifyOsmError(e) !== 'aborted') setOffline(true);
      }
    })();
    return () => ctrl.abort();
    // Only when the card opens for another place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeId]);

  if (!place || !card) {
    return (
      <Text style={{ color: c.textMuted }} maxFontSizeMultiplier={2}>
        {t('card.notFound')}
      </Text>
    );
  }

  const fields: SaveFields | null = save
    ? {
        tagIds: save.tagIds.filter((id) => tags.some((x) => x.id === id)),
        status: save.status,
        priceLevel: save.priceLevel,
        comment,
        commentVisibility: save.commentVisibility,
        sharing: save.sharing,
        warning: !!save.warning,
      }
    : null;

  const apply = (patch: Partial<SaveFields>) => {
    if (!save) return;
    if (patch.comment !== undefined) setComment(patch.comment);
    const { tagIds, comment: _c, ...rest } = patch;
    const p: SavePatch = rest;
    mutate((s) => {
      if (tagIds) s.setSaveTags(placeId, tagIds, tagIds[0] ?? null);
      if (Object.keys(p).length) s.updateSave(placeId, p);
    });
  };

  const friendName = (id: string) => ownerName(repo, id, t);
  // Copies what my friends shared (places/friendCard.ts): their comment quoted and "Only me", their
  // tags as mine (created when missing, in their colour), price level, then their photos.
  const addToMine = () => {
    const facts = lookup(placeId);
    const plan = planAddFromFriends(
      friendSaves.map((s) => ({ save: s, name: friendName(s.ownerId), tags: friendTagRows.filter((r) => r.saveId === s.id) })),
      tags,
      repo.tagMappings(),
      facts?.tagIds ?? [],
    );
    mutate((s) => {
      const tagIds = createPlannedTags(plan, (i) => s.createTag({ ...i, color: i.color ?? pickNewTagColor(s.repo.tags(), { parentId: i.parentId ?? null, name: i.name }) }));
      s.putSave({
        place,
        tagIds,
        mainTagId: tagIds[0] ?? null,
        ...(plan.comment && { comment: plan.comment, commentVisibility: plan.commentVisibility, ...(plan.commentLang && { commentLang: plan.commentLang }) }),
        priceLevel: plan.priceLevel,
      });
    });
    const shared = photoSvc ? photoSvc.list(placeId).filter((p) => !p.mine) : [];
    if (photoSvc && shared.length) {
      setPhotoCopy({ busy: true, failed: 0 });
      void copyFriendPhotos(photoSvc, placeId, shared, (fn) => mutate(() => fn())).then((r) => setPhotoCopy({ busy: false, failed: r.failed }));
    }
    // Just saved: straight to editing (tags, status), as after adding a place.
    setMode('manage');
  };
  const manage = !!save && mode === 'manage';

  /** Shows the card of the place my save is on now (the map selects it; the card screen follows). */
  const showPlace = (id: string) => {
    focusPlace(id);
    if (pathname.startsWith('/place/')) router.setParams({ id });
  };
  // « Relier au nouveau » (the element was re-mapped on OpenStreetMap): as a link made by hand, with Undo.
  const relinked = (r: LinkedPlace) => {
    setLinked(r);
    showPlace(r.to);
  };
  // My unlinked place becomes that OpenStreetMap place: my tags, comment, status… stay; its
  // position and OSM data become the OpenStreetMap ones.
  const linkToOsm = (target: Candidate) => {
    if (!target.ref) return;
    const ref = target.ref;
    const from = place;
    const to = mutate((s) => {
      const id = s.relinkSave(from.id, {
        osm: ref,
        name: target.name,
        category: target.osmCategory ?? from.category,
        geometry: { type: 'Point', coordinates: [target.lon, target.lat] },
      });
      if (target.tags) {
        s.repo.updatePlaceOsmData(id, {
          osmTags: target.tags,
          openingHours: target.tags.opening_hours ?? null,
          address: target.address,
          website: target.tags.website ?? target.tags['contact:website'] ?? null,
          phone: target.tags.phone ?? target.tags['contact:phone'] ?? null,
          osmSyncedAt: Date.now(),
        });
      }
      return id;
    });
    setLinked({ from, to, name: target.name });
    // Remembered on this device: my name and position before the link (to check it later).
    updateReview((s) =>
      recordLinks(s, [{ to, from: { id: from.id, name: shownName(from), lat: from.lat, lon: from.lon, category: from.category }, osmName: target.name, at: Date.now(), auto: false, via: 'card', localities: localityNamesOf({ name: target.name, category: target.osmCategory ?? null, ...(target.tags && { tags: target.tags }), ...(target.address && { address: target.address }) }) }]),
    );
    showPlace(to);
  };
  const undoLink = () => {
    if (!linked) return;
    const { from, to } = linked;
    mutate((s) => s.relinkSave(to, from));
    updateReview((s) => forgetLinks(s, [to]));
    setLinked(null);
    showPlace(from.id);
  };
  // A wrong link, after the fact: back to my own point (where it was before the link when this
  // device remembers it); my tags, comment, status, rating, photos and lists stay.
  const unlink = () => {
    const before = reviewState().links[placeId]?.from;
    const b = mutate((s) => unlinkPlaces(s, [{ placeId, ...(before && { before }) }]));
    const u = b.unlinks[0];
    if (!u) return;
    updateReview((s) => forgetLinks(s, [placeId]));
    setLinked(null);
    showPlace(u.to);
  };

  // My name for it, else its OSM name in the Latin alphabet, the original under it (places/names.ts).
  const shown = shownPlaceName(place, nameDisplay);
  const name = shown.name;
  const osmName = shownPlaceName({ ...place, myName: null }, nameDisplay).name;
  const rename = (next: string | null) => {
    if (!save) return;
    if (place.osmType) mutate((s) => s.updateSave(placeId, { customName: next }));
    else if (next) mutate((s) => s.updateSave(placeId, { name: next }));
  };

  const tagsById = new Map(tags.map((x) => [x.id, x]));
  const myTags = (fields?.tagIds ?? []).map((id) => tagsById.get(id)).filter((x): x is (typeof tags)[number] => !!x);
  const stars = officialStars(place.osmTags);
  const toneColor = card.opening?.tone === 'open' ? c.open : card.opening?.tone === 'closed' ? c.closed : c.textMuted;

  return (
    <View testID="place-card">
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.name, { color: c.text }]} accessibilityRole="header" maxFontSizeMultiplier={2}>
            {name}
          </Text>
          {shown.original ? (
            <Text style={[styles.original, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="card-original-name">
              {shown.original}
            </Text>
          ) : null}
          <Text style={[styles.meta, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="card-subtitle">
            {card.category}
            {save
              ? ` · ${t('card.inMyPlaces')}`
              : friendSaves.length > 0
                ? ` · ${t('card.atFriends', { names: namesPreview([...new Set(friendSaves.map((x) => friendName(selectionOwner(x.ownerId))))], t) })}`
                : ''}
          </Text>
        </View>
        {save && (
          <Pressable
            onPress={() => setMode(manage ? 'read' : 'manage')}
            accessibilityRole="button"
            accessibilityLabel={manage ? t('card.doneA11y') : t('card.manageA11y', { name })}
            hitSlop={6}
            style={[styles.modeBtn, { backgroundColor: manage ? c.accent : c.surfaceAlt }]}
            testID={manage ? 'card-done' : 'card-manage'}
          >
            <Text style={{ color: manage ? '#FFFFFF' : c.text, fontSize: 15, fontWeight: '700' }} maxFontSizeMultiplier={1.6}>
              {manage ? t('card.done') : `✎ ${t('card.manage')}`}
            </Text>
          </Pressable>
        )}
        {onClose && (
          <Pressable
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel={t('common.close')}
            hitSlop={10}
            style={[styles.close, { backgroundColor: c.surfaceAlt }]}
            testID="card-close"
          >
            <Text style={{ color: c.textMuted, fontSize: 16 }} maxFontSizeMultiplier={1.5}>
              ✕
            </Text>
          </Pressable>
        )}
      </View>

      {linked && linked.to === placeId && (
        <View style={[styles.wrap, { alignItems: 'center' }]} testID="link-osm-done">
          <View style={{ flexShrink: 1 }}>
            <Banner>{t('link.done', { name: linked.name })}</Banner>
          </View>
          <Button kind="secondary" label={t('card.undo')} onPress={undoLink} testID="link-osm-undo" />
        </View>
      )}

      {/* Everyone's comments first, right under the name (mine, then each friend's). */}
      <CommentsSection placeId={placeId} myComment={save?.comment ?? ''} myLang={save?.commentLang ?? null} myWarning={!!save?.warning} friendTags={!save && friendSaves.length > 1} />
      {save ? <ProposedTranslations placeId={placeId} /> : null}

      {/* Only what exists: ♥, "Not tested yet", and my price level in the detailed form ("tested" is the default, not shown). */}
      {save && (save.status === 'favorite' || save.status === 'to_try' || (full && save.priceLevel !== null) || (full && save.status === 'tried')) ? (
        <View style={styles.summary} testID="card-summary">
          {save.status === 'favorite' ? (
            <Text style={[styles.summaryText, { color: c.text }]} maxFontSizeMultiplier={2} testID="card-favorite">
              {`♥ ${t('status.favorite')}`}
            </Text>
          ) : null}
          {save.status === 'to_try' ? (
            <View style={[styles.badge, { borderColor: c.border, backgroundColor: c.surfaceAlt }]} testID="card-not-tested">
              <Text style={{ color: c.text, fontSize: 13, fontWeight: '600' }} maxFontSizeMultiplier={2}>
                {t('status.to_try')}
              </Text>
            </View>
          ) : null}
          {full && save.status === 'tried' ? (
            <Text style={[styles.summaryText, { color: c.text }]} maxFontSizeMultiplier={2}>
              {t('status.tried')}
            </Text>
          ) : null}
          {full && save.priceLevel !== null ? (
            <Text style={{ color: c.textMuted, fontSize: 15 }} maxFontSizeMultiplier={2} testID="card-my-price">
              {'€'.repeat(save.priceLevel)}
            </Text>
          ) : null}
        </View>
      ) : null}
      {stars !== null ? (
        <Text style={[styles.line, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="card-official-stars" accessibilityLabel={t('card.officialStarsA11y', { count: stars })}>
          {`${'★'.repeat(stars)} ${t('card.officialStars')}`}
        </Text>
      ) : null}

      {manage ? (
        <>
          {save && place.kind !== 'zone' && (
            <NameField placeName={osmName} customName={save.customName ?? null} osm={!!place.osmType} onCommit={rename} />
          )}
          {save && !place.osmType && place.kind !== 'zone' && !isKept(place.id) && !isPersonalPlace(place) && manualFor !== placeId && <LinkOsmSection place={place} onLink={linkToOsm} />}
          {save && place.kind === 'place' && place.geometry.type === 'Point' &&
            (manualFor === placeId ? (
              <ManualLink
                place={place}
                via="card"
                onClose={() => setManualFor(null)}
                onDeleted={() => {
                  setManualFor(null);
                  onDeleted?.();
                }}
                onLinked={({ from, to, name: linkedName }) => {
                  setManualFor(null);
                  setLinked({ from, to, name: linkedName });
                  showPlace(to);
                }}
              />
            ) : (
              <View style={{ gap: 6, marginTop: 10 }} testID="card-manual-link-section">
                {!place.osmType && (
                  <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
                    {t('manualLink.help')}
                  </Text>
                )}
                <View style={styles.wrap}>
                  <Button kind="secondary" label={place.osmType ? t('manualLink.change') : t('manualLink.open')} onPress={() => setManualFor(placeId)} testID="card-manual-link" />
                </View>
              </View>
            ))}
          {save && place.osmType && <CuisineSection key={placeId} place={place} save={save} />}
          {save && place.osmType && place.kind === 'place' && (
            <View style={{ gap: 6, marginTop: 10 }} testID="card-unlink-section">
              <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
                {t('card.unlinkHelp')}
              </Text>
              <View style={styles.wrap}>
                <Button kind="secondary" label={t('card.unlink')} onPress={unlink} testID="card-unlink" />
              </View>
            </View>
          )}
          <ClosureSection place={place} mine={!!save} onRelinked={relinked} />
          {card.opening && (
            <Text style={[styles.opening, { color: toneColor }]} maxFontSizeMultiplier={2} testID="opening-line">
              {card.opening.text}
            </Text>
          )}
          {card.happyHour && (
            <Text style={[styles.line, { color: c.text }]} maxFontSizeMultiplier={2} testID="happy-hour">
              🍹 {card.happyHour}
            </Text>
          )}
          {card.address && (
            <Text style={[styles.line, { color: c.text }]} maxFontSizeMultiplier={2}>
              {card.address}
            </Text>
          )}
          {card.chips.length > 0 && (
            <View style={styles.wrap}>
              {card.chips.map((chip) => (
                <Pill key={chip.key} label={chip.label} />
              ))}
            </View>
          )}
          {(card.website || card.phone) && (
            <View style={[styles.wrap, { marginTop: 10 }]}>
              {card.website && (
                <Button kind="secondary" label={t('card.website')} onPress={() => void Linking.openURL(card.website!.startsWith('http') ? card.website! : `https://${card.website}`)} />
              )}
              {card.phone && <Button kind="secondary" label={t('card.call')} onPress={() => void Linking.openURL(`tel:${card.phone!.replace(/\s/g, '')}`)} />}
            </View>
          )}

          <DirectionsSection place={place} googleCheck={googleCheckManage} />

          <PhotoGallery placeId={placeId} mine={!!save} />
          {photoCopy?.busy && (
            <Text style={{ color: c.textMuted, fontSize: 13, marginTop: 6 }} maxFontSizeMultiplier={2} testID="photos-copying">
              {t('card.photosCopying')}
            </Text>
          )}
          {photoCopy && !photoCopy.busy && photoCopy.failed > 0 && (
            <View style={{ marginTop: 6 }}>
              <Banner tone="warning" testID="photos-not-copied">{t('card.photosNotCopied', { count: photoCopy.failed })}</Banner>
            </View>
          )}

          <OsmPhotos photos={photos} />
          {offline && (
            <View style={{ marginTop: 10 }}>
              <Banner>{t('card.offline')}</Banner>
            </View>
          )}
          {info && (
            <Text style={[styles.attrib, { color: c.textMuted }]} maxFontSizeMultiplier={1.6}>
              {place.osmType ? t('card.osmAttribution') : t('card.manualInfo')}
            </Text>
          )}

          <FriendsSection placeId={placeId} />
          {/* A place of mine says "Also in the map …" (MyPlaceInMaps); another's, which map it is in. */}
          {save ? <MyPlaceInMaps placeId={placeId} /> : <CommunitySection placeId={placeId} />}

          {fields && (
            <>
              <SaveEditor
                value={fields}
                tags={tags}
                onChange={apply}
                expanded={expanded}
                onExpand={() => setExpanded(true)}
                inLists={inLists}
                onCommentCommit={(text) => {
                  // Typing only updates the field; the comment is saved when the field is left.
                  if (!save || text === save.comment) return;
                  const hadText = !!save.comment.trim();
                  mutate((st) => st.updateSave(placeId, { comment: text, ...(!text.trim() && { commentLang: null }) }));
                  // Its language, detected on this device, unless I set one already (I can correct it below).
                  if (text.trim() && (!save.commentLang || !hadText)) {
                    void detectLanguage(text).then((lang) => {
                      if (lang && lang !== save.commentLang) mutate((st) => st.updateSave(placeId, { commentLang: lang }));
                    });
                  }
                }}
                languages={{
                  commentLang: save?.commentLang ?? null,
                  versions: save?.commentTr ?? {},
                  autoVersions: save?.commentTrAuto ?? {},
                  onLangChange: (lang) => mutate((st) => st.updateSave(placeId, { commentLang: lang })),
                  onSaveVersion: (lang, text) => mutate((st) => st.updateSave(placeId, { commentTr: { [lang]: text } })),
                }}
              />
              {/* Tag management is in Settings › Tags only (picking and creating tags stays above). */}
              {place.status === 'open' && (
                <View style={[styles.wrap, { marginTop: 8 }]}>
                  <Button kind="secondary" label={t('closure.report')} onPress={() => resolveClosure(place, 'closed', mutate)} testID="closure-report" />
                </View>
              )}
              {save && <ListsSection placeId={placeId} save={save} onlyIfIn={!full} />}
              {save && <PlaceMore place={place} />}
              <View style={{ marginTop: 20 }}>
                {confirmDelete ? (
                  <View style={{ gap: 8 }}>
                    <Text style={{ color: c.text }} maxFontSizeMultiplier={2}>
                      {t('card.confirmDelete')}
                    </Text>
                    <View style={styles.wrap}>
                      <Button
                        kind="danger"
                        label={t('card.delete')}
                        onPress={() => {
                          mutate((s) => s.deleteSave(placeId));
                          setTrashed({ placeId, name });
                          setConfirmDelete(false);
                          onDeleted?.();
                        }}
                        testID="confirm-delete"
                      />
                      <Button kind="secondary" label={t('common.cancel')} onPress={() => setConfirmDelete(false)} />
                    </View>
                  </View>
                ) : (
                  <Button kind="secondary" label={t('card.delete')} onPress={() => setConfirmDelete(true)} testID="delete" />
                )}
              </View>
            </>
          )}
        </>
      ) : (
        <>
          {myTags.length > 0 && (
            <View style={styles.wrap} testID="card-tags" accessibilityLabel={t('card.tags')}>
              {myTags.map((tag, i) => (
                <Pill
                  key={tag.id}
                  label={tagPath(tag.id, tagsById)}
                  color={tag.color}
                  accessibilityLabel={i === 0 ? t('card.tagMainA11y', { name: tagPath(tag.id, tagsById) }) : tagPath(tag.id, tagsById)}
                  testID={`card-tag-${tag.name}`}
                />
              ))}
            </View>
          )}
          {!save && friendSaves.length === 1 && friendTagRows.length > 0 && (
            // One friend's place: their tags where mine would be, in their colours, with their path.
            <View style={styles.wrap} testID="card-tags" accessibilityLabel={t('card.friendTagsA11y', { name: friendName(friendSaves[0]!.ownerId) })}>
              {friendTagRows.map((tag) => (
                <Pill key={friendTagPath(tag)} label={friendTagPath(tag)} color={friendTagColor(tag, tag.personId, tags, repo.tagMappings())} testID={`card-tag-${tag.name}`} />
              ))}
            </View>
          )}
          <ClosureSection place={place} mine={!!save} onRelinked={relinked} />
          <ExistenceSection place={place} save={save} friendSaves={friendSaves} />
          {card.opening && (
            <Text style={[styles.opening, { color: toneColor }]} numberOfLines={1} maxFontSizeMultiplier={2} testID="opening-line">
              {card.opening.text}
            </Text>
          )}
          {card.address && (
            <Text style={[styles.line, { color: c.text }]} numberOfLines={1} maxFontSizeMultiplier={2} testID="card-address">
              {card.address}
            </Text>
          )}
          {!save && (
            // A friend's place has no "Edit": its practical details, website and phone are here.
            <>
              {card.happyHour && (
                <Text style={[styles.line, { color: c.text }]} maxFontSizeMultiplier={2} testID="happy-hour">
                  🍹 {card.happyHour}
                </Text>
              )}
              {card.chips.length > 0 && (
                <View style={styles.wrap} testID="card-details">
                  {card.chips.map((chip) => (
                    <Pill key={chip.key} label={chip.label} />
                  ))}
                </View>
              )}
              {(card.website || card.phone) && (
                <View style={[styles.wrap, { marginTop: 10 }]} testID="card-links">
                  {card.website && (
                    <Button kind="secondary" label={t('card.website')} onPress={() => void Linking.openURL(card.website!.startsWith('http') ? card.website! : `https://${card.website}`)} />
                  )}
                  {card.phone && <Button kind="secondary" label={t('card.call')} onPress={() => void Linking.openURL(`tel:${card.phone!.replace(/\s/g, '')}`)} />}
                </View>
              )}
            </>
          )}
          <DirectionsSection place={place} compact googleCheck={googleCheckRead} />
          <PhotoGallery placeId={placeId} mine={!!save} readOnly />
          <OsmPhotos photos={photos} />
          <FriendsSection placeId={placeId} />
          {/* A place of mine says "Also in the map …" (MyPlaceInMaps); another's, which map it is in. */}
          {save ? <MyPlaceInMaps placeId={placeId} /> : <CommunitySection placeId={placeId} />}
          {info && (
            <Text style={[styles.attrib, { color: c.textMuted }]} maxFontSizeMultiplier={1.6}>
              {place.osmType ? t('card.osmAttribution') : t('card.manualInfo')}
            </Text>
          )}
          {!save && (
            <View style={{ marginTop: 16, gap: 6 }}>
              <Button label={t('card.addToMine')} onPress={addToMine} testID="add-to-mine" />
              {friendSaves.length > 0 && (
                <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2} testID="add-to-mine-help">
                  {t('card.addToMineHelp')}
                </Text>
              )}
            </View>
          )}
        </>
      )}
    </View>
  );
}

/**
 * Photos of the place from Wikimedia Commons, only those its OpenStreetMap tags tie to it (a
 * `wikimedia_commons` file, the image of its Wikidata item): never street-level imagery. Each
 * with its credit line, and how it is tied to the place.
 */
function OsmPhotos({ photos }: { photos: readonly Photo[] }) {
  const c = useUiColors();
  const { t } = useI18n();
  if (photos.length === 0) return null;
  return (
    <>
      <SectionTitle>{t('card.photos')}</SectionTitle>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.photos} testID="photos">
        {photos.map((p) => (
          <View key={p.id} style={styles.photo}>
            <Image source={{ uri: p.thumbnailUrl || p.url }} style={[styles.photoImg, { backgroundColor: c.surfaceAlt }]} accessibilityLabel={t('card.photo')} />
            <Pressable onPress={() => void Linking.openURL(p.pageUrl)} accessibilityRole="link">
              <Text style={[styles.credit, { color: c.textMuted }]} maxFontSizeMultiplier={1.8} testID="photo-credit">
                {t('card.photoCredit', { author: p.author ?? t('card.unknownAuthor'), license: p.license.name, source: 'Wikimedia Commons' })}
              </Text>
              <Text style={[styles.credit, { color: c.textMuted }]} maxFontSizeMultiplier={1.8} testID="photo-origin">
                {t(p.origin === 'wikidata' ? 'card.photoFromWikidata' : 'card.photoFromOsm')}
              </Text>
            </Pressable>
          </View>
        ))}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginTop: 4 },
  name: { fontSize: 22, fontWeight: '700' },
  original: { fontSize: 15, marginTop: 1 },
  meta: { fontSize: 14, marginTop: 2 },
  close: { minWidth: 44, minHeight: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  modeBtn: { minHeight: 44, borderRadius: 22, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  summary: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
  summaryText: { fontSize: 15, fontWeight: '600' },
  badge: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  opening: { fontSize: 15, fontWeight: '700', marginTop: 10 },
  line: { fontSize: 15, marginTop: 6 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  photos: { gap: 10 },
  photo: { width: 200 },
  photoImg: { width: 200, height: 140, borderRadius: 10 },
  credit: { fontSize: 11, marginTop: 4 },
  attrib: { fontSize: 11, marginTop: 10 },
});
