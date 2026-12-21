/**
 * Personal photos on the place card (T-111b; spec "User photos: you and your friends, visible
 * according to the place's visibility"): my photos first (add from the camera or the library,
 * remove), then each friend's, under their name. Thumbnails only; a tap opens the viewer, which
 * downloads a friend's full photo then (spec: "friends download the full photo only when opening
 * it").
 *
 * Adding a photo: where and when it was taken (its EXIF, read before re-encoding) is kept on the
 * photo only when that is within AT_PLACE_M of this place; a photo taken elsewhere loses it, and a
 * note says so. Device details and every other EXIF field are always removed. Reading the EXIF is
 * never fatal (no position then).
 *
 * Visibility of a new photo on a shared place: "Shared with the place" or "Only me" (encrypted for
 * my own devices only, never in a friend's pack; the Settings choose the default). A failure says
 * which step failed, with a copyable "Details" line (also in the technical log).
 */
import { useMemo, useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { isFollowId, type PhotoItem, type Photos } from '@triangulair/sync';

import { Banner, Button, SectionTitle, Segmented } from '../components/ui';
import { HostedPhotosNotice } from '../hosted/HostedStorage';
import { formatDistance, type Translator } from '../places/card';
import { useData } from '../data/DataProvider';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useMaybeSync } from '../sync/SyncProvider';
import { classifyAddError, describeFailure, photoLogLine, type AddPhase } from './addError';
import { diagnosticsLine } from './decode';
import { QUALITY, photoQuality, photosPrivateByDefault } from './model';
import { decidePosition, takenHere, type PositionDecision } from './location';
import { photoMeta, pickImage, pickedHead, processImage } from './pick';
import { PhotoPermissionError, type PickSource } from './pick.types';
import { PhotoViewer } from './PhotoViewer';
import { usePhotoImage, usePhotosService } from './usePhotos';

const THUMB = 96;

/** `readOnly`: the card's read mode, the photos only (no add, nothing shown when there is none). */
export function PhotoGallery({ placeId, mine, readOnly = false }: { placeId: string; mine: boolean; readOnly?: boolean }) {
  const c = useUiColors();
  const tr = useI18n();
  const { t } = tr;
  const { repo, mutate, version } = useData();
  const svc = usePhotosService();
  const sync = useMaybeSync();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [visibility, setVisibility] = useState<'shared' | 'private'>(() => (photosPrivateByDefault() ? 'private' : 'shared'));
  const items = useMemo(() => (svc ? svc.list(placeId) : []), [svc, placeId, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const groups = useMemo(() => {
    const out: { owner: string; mine: boolean; items: PhotoItem[] }[] = [];
    for (const it of items) {
      let g = out.find((x) => x.owner === it.ownerId);
      if (!g) out.push((g = { owner: it.ownerId, mine: it.mine, items: [] }));
      g.items.push(it);
    }
    return out;
  }, [items]);
  if (!svc || ((!mine || readOnly) && items.length === 0)) return null;

  const nameOf = (owner: string) =>
    owner === repo.meId ? t('photos.byMe') : isFollowId(owner) ? t('sharing.asSource', { name: repo.getPerson(owner)?.displayName || t('sharing.unnamed') }) : repo.getPerson(owner)?.displayName || t('card.aFriend');
  const status = sync?.snapshot?.status;
  const publishes = !!sync?.snapshot?.publishes;
  const waitingText = !publishes ? t('photos.waitingLocal') : status?.problem?.kind === 'quota' ? t('photos.waitingQuota') : t('photos.waiting');

  // A private place: every photo is for my devices only anyway.
  const placeShared = repo.getMySaveForPlace(placeId)?.sharing === 'friends';

  const add = async (from: PickSource) => {
    setError(null);
    setNote(null);
    setDetails(null);
    setCopied(false);
    let picked;
    try {
      picked = await pickImage(from);
    } catch (e) {
      setError(e instanceof PhotoPermissionError ? t('photos.error.permission') : t('photos.error.other'));
      return;
    }
    if (!picked) return;
    setBusy(true);
    let phase: AddPhase = 'process';
    try {
      // EXIF never stops a photo: unreadable, it gives no position.
      const [meta, processed] = await Promise.all([photoMeta(picked).catch(() => null), processImage(picked, QUALITY[photoQuality()])]);
      const { fallback, ...input } = processed;
      // Its position only when it was taken at this place (an image never keeps it: re-encoded).
      let at: PositionDecision = { kind: 'none' };
      try {
        at = decidePosition(meta, repo.getPlace(placeId)?.geometry);
      } catch {
        at = { kind: 'none' };
      }
      const position = at.kind === 'kept' ? { lat: at.lat, lon: at.lon, ...(at.takenAt !== undefined && { takenAt: at.takenAt }) } : {};
      phase = 'save';
      // Through mutate: the card redraws and the edit is published like any other.
      mutate(() => svc.add(placeId, { ...input, ...position }, { private: visibility === 'private' }));
      if (at.kind === 'far') setNote(t('photos.positionDropped', { distance: formatDistance(at.distanceM, tr) ?? '' }));
      if (fallback) {
        // Stored as it is (the browser could not convert it): worth a line for a later report.
        const head = await pickedHead(picked);
        sync?.note(photoLogLine('stored as is', describeFailure(picked, head, fallback), Date.now()));
      }
    } catch (e) {
      // Never refused for its size (made to fit when processed). Each step has its own message.
      const f = classifyAddError(e, phase);
      setError(t(f.key));
      const head = await pickedHead(picked);
      const d = describeFailure(picked, head, f);
      setDetails(diagnosticsLine(d));
      sync?.note(photoLogLine('not added', d, Date.now()));
    } finally {
      setBusy(false);
    }
  };

  const copyDetails = async () => {
    if (!details) return;
    try {
      await Clipboard.setStringAsync(details);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <View testID="personal-photos">
      <SectionTitle>{t('photos.section')}</SectionTitle>
      {groups.length === 0 && (
        <Text style={[styles.muted, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
          {t('photos.none')}
        </Text>
      )}
      {groups.map((g) => (
        <View key={g.owner} style={{ marginTop: 6 }} testID={g.mine ? 'photos-mine' : 'photos-friend'}>
          <Text style={[styles.owner, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
            {g.mine ? t('photos.mine') : t('photos.by', { name: nameOf(g.owner) })}
          </Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
            {g.items.map((it) => (
              <Thumb
                key={it.id}
                svc={svc}
                item={it}
                label={photoLabel(tr, nameOf(it.ownerId), it)}
                waiting={it.state === 'waiting' ? waitingText : null}
                refreshKey={`${version}`}
                onPress={() => setOpen(items.indexOf(it))}
              />
            ))}
          </ScrollView>
        </View>
      ))}
      {mine && !readOnly && (
        <View style={{ gap: 6, marginTop: 8 }}>
          {placeShared ? (
            <View style={{ gap: 4 }}>
              <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
                {t('photos.visibility')}
              </Text>
              <Segmented
                options={[
                  { value: 'shared' as const, label: t('photos.visibility.shared') },
                  { value: 'private' as const, label: `🔒 ${t('photos.visibility.private')}` },
                ]}
                value={visibility}
                onChange={setVisibility}
                testID="photo-visibility"
              />
            </View>
          ) : (
            <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="photo-place-private">
              {t('photos.visibility.placePrivate')}
            </Text>
          )}
          <View style={styles.actions}>
            <Button kind="secondary" label={t('photos.camera')} onPress={() => void add('camera')} disabled={busy} testID="photo-camera" />
            <Button kind="secondary" label={t('photos.library')} onPress={() => void add('library')} disabled={busy} testID="photo-add" />
          </View>
          {busy && (
            <View style={styles.actions} testID="photo-busy">
              <ActivityIndicator color={c.accent} />
              <Text style={{ color: c.textMuted }} maxFontSizeMultiplier={2}>
                {t('photos.processing')}
              </Text>
            </View>
          )}
          <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
            {t('photos.privacy')}
          </Text>
          <HostedPhotosNotice />
        </View>
      )}
      {note && !error && (
        <View style={{ marginTop: 8 }}>
          <Banner tone="info" testID="photo-note">
            {note}
          </Banner>
        </View>
      )}
      {error && (
        <View style={{ marginTop: 8 }}>
          <Banner tone="warning" testID="photo-error">
            {error}
          </Banner>
          {details && (
            <View style={styles.details}>
              <Text selectable style={[styles.detailsText, { color: c.textMuted }]} maxFontSizeMultiplier={1.5} testID="photo-error-details">
                {t('photos.error.details', { details })}
              </Text>
              <Pressable onPress={() => void copyDetails()} accessibilityRole="button" hitSlop={8} testID="photo-error-copy">
                <Text style={[styles.detailsText, { color: c.accent, fontWeight: '600' }]} maxFontSizeMultiplier={1.5}>
                  {copied ? t('photos.error.copied') : t('photos.error.copy')}
                </Text>
              </Pressable>
            </View>
          )}
        </View>
      )}
      {open !== null && items[open] && (
        <PhotoViewer
          svc={svc}
          items={items}
          index={open}
          nameOf={nameOf}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
          onRemove={(it) => {
            mutate(() => svc.remove(placeId, it.id));
            setOpen(null);
          }}
          onPrivate={(it, priv) => mutate(() => svc.setPrivate(placeId, it.id, priv))}
          placeShared={placeShared}
        />
      )}
    </View>
  );
}

function photoLabel(tr: Translator, name: string, it: PhotoItem): string {
  const base = tr.t('photos.thumb', { name, date: new Date(it.createdAt).toLocaleDateString(tr.locale) });
  const here = takenHere(tr, it);
  return here ? `${base}. ${here}` : base;
}

function Thumb({ svc, item, label, waiting, refreshKey, onPress }: { svc: Photos; item: PhotoItem; label: string; waiting: string | null; refreshKey: string; onPress: () => void }) {
  const c = useUiColors();
  const { t } = useI18n();
  const img = usePhotoImage(svc, item.id, 'thumb', refreshKey);
  return (
    <Pressable onPress={onPress} accessibilityRole="imagebutton" accessibilityLabel={[label, item.private ? t('photos.privateA11y') : null, waiting].filter(Boolean).join('. ')} testID={`photo-thumb-${item.id}`}>
      <View style={[styles.thumb, { backgroundColor: c.surfaceAlt, borderColor: c.border }]}>
        {img.kind === 'ready' ? (
          <Image source={{ uri: img.uri }} style={styles.thumb} resizeMode="cover" testID="photo-thumb-image" />
        ) : img.kind === 'loading' ? (
          <ActivityIndicator color={c.textMuted} />
        ) : (
          <Text style={{ color: c.textMuted, fontSize: 11, textAlign: 'center', padding: 4 }} maxFontSizeMultiplier={1.5}>
            {t('photos.unavailable')}
          </Text>
        )}
      </View>
      {item.private && (
        <View style={[styles.lock, { backgroundColor: c.surface, borderColor: c.border }]} accessibilityLabel={t('photos.privateA11y')} testID="photo-private-badge">
          <Text style={{ fontSize: 11 }} maxFontSizeMultiplier={1.2}>
            🔒
          </Text>
        </View>
      )}
      {waiting && (
        <Text style={[styles.badge, { color: c.textMuted }]} numberOfLines={2} maxFontSizeMultiplier={1.5} testID="photo-waiting">
          {waiting}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { gap: 8, paddingVertical: 4 },
  owner: { fontSize: 13, fontWeight: '600' },
  thumb: { width: THUMB, height: THUMB, borderRadius: 10, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
  badge: { width: THUMB, fontSize: 11, marginTop: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  muted: { fontSize: 14 },
  hint: { fontSize: 12 },
  details: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 4 },
  detailsText: { fontSize: 11 },
  lock: { position: 'absolute', top: 4, left: 4, borderRadius: 8, paddingHorizontal: 3, paddingVertical: 1, borderWidth: StyleSheet.hairlineWidth },
});
