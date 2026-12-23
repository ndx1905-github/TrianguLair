/**
 * The public page of public lists: `https://<app>/v#<file>` (spec "Viewing without the app";
 * viewer/link.ts). Read-only, for anyone, with no account: it needs no identity, no storage and no
 * local database (on the web, the root layout mounts none of them for this page), creates no key
 * and saves nothing. It reads the public GeoJSON file straight from the author's storage, with a
 * plain anonymous GET (viewer/load.ts), and shows its lists on the app's own base map, with the
 * author's pins, a compact card (name, tags, public comment, in the reader's language when the
 * author wrote a version in it, else with "Translate" on the device when the browser can; address
 * and hours when the file has them, Directions) and "Get TrianguLair" (this web app's address). The OpenStreetMap credit and
 * the ODbL notice are always shown. Search engines are asked not to index it (`noindex`), and
 * nothing is measured or sent anywhere but the file's own address.
 *
 * Web: the fragment is read from the address bar (and kept there: the page can be reloaded and
 * shared again). Phones: the link that opened the app.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import * as ExpoLinking from 'expo-linking';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import Map from '../components/map/Map';
import { useBaseMap } from '../components/map/useBaseMap';
import type { CameraTarget } from '../components/map/types';
import { MapAttribution } from '../components/MapAttribution';
import { Banner, Button, Pill, Segmented } from '../components/ui';
import { INITIAL_CENTER, INITIAL_ZOOM, PUBLIC_LISTS_GUIDE_URL } from '../config';
import { useIsDark, useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { linkOrigin } from '../links/origin';
import { categoryIdOf } from '../lists/listLogic';
import { fitCamera } from '../places/camera';
import { categoryLabel } from '../places/card';
import { directionsLink, webDevice, type DirectionsLink, type Os } from '../places/directions';
import { decodeViewerFragment } from '../viewer/link';
import { takePendingViewerFile } from '../viewer/pending';
import { loadPublicFile, type ViewerLoad } from '../viewer/load';
import { viewerPins, viewerShapes } from '../viewer/pins';
import type { ViewerFile, ViewerList, ViewerPlace } from '../viewer/publicFile';
import { CommentText } from '../translation/CommentText';
import { isPersonalFragment } from '@triangulair/sync';
import { loadPersonal, type PersonalLoad } from '../viewer/personal';
import { SuggestPanel } from '../viewer/SuggestPanel';
import { AddHereSheet, CardGuestSection, PendingPlaceCard, RefusedNotice, useGuest, type AddAt, type GuestTarget } from '../viewer/GuestPanel';
import { FavBubble, FavCounts } from '../community/ContribFields';
import type { KeptSuggestion } from '../viewer/guest';
import type { Suggestion } from '@triangulair/sync';
import type { LatLon, MapPin } from '../components/map/types';
import type { BasePoi } from '../places/basePoi';
import { AccountChoice, GuestAccountContext, KeepPrompt, PendingRequest, useAccountRequests } from '../viewer/AccountRequest';
import { keptRequest } from '../hosted/requests';
import { communityOfPageFragment, isCommunityPageFragment, loadCommunity, publicAuthor, type CommunityLoad } from '../viewer/community';
import { CONTRIBUTE_FLAG } from '../community/contributeFlag';
import { currentInstallWay } from '../nextcloud/install';

const WEB = Platform.OS === 'web';
/** The header of public pages (title, toggles, buttons) on large screens; the map stays full width. */
export const HEADER_MAX_WIDTH = 960;

function webHash(): string {
  return WEB && typeof window !== 'undefined' ? window.location.hash : '';
}

/**
 * The file address of the page: the address bar's fragment (web), or on a phone the one handed
 * over by "Open a link", else the link that opened the app.
 */
function useFileUrl(): string | null {
  const native = ExpoLinking.useLinkingURL();
  const [handed] = useState(() => (WEB ? null : takePendingViewerFile()));
  const [hash, setHash] = useState(webHash);
  useEffect(() => {
    if (!WEB || typeof window === 'undefined') return;
    const on = () => setHash(window.location.hash);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  if (WEB) return decodeViewerFragment(hash);
  if (handed) return handed;
  const i = native ? native.indexOf('#') : -1;
  return i >= 0 ? decodeViewerFragment(native!.slice(i)) : null;
}

/** Web: not for search engines, and a title of its own, while this page is shown. */
function useWebHead(title: string) {
  useEffect(() => {
    if (!WEB || typeof document === 'undefined') return;
    // The static host's copy of the page (scripts/pwa.mjs) already says it.
    if (document.querySelector('meta[name="robots"]')) return;
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    meta.setAttribute('data-tl-viewer', '');
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
  useEffect(() => {
    if (!WEB || typeof document === 'undefined') return;
    const before = document.title;
    document.title = title;
    return () => {
      document.title = before;
    };
  }, [title]);
}

function os(): Os {
  return Platform.OS === 'ios' || Platform.OS === 'android' || Platform.OS === 'web' ? Platform.OS : 'other';
}

async function openDirections({ url, fallback, sameTab }: DirectionsLink) {
  try {
    if (WEB) {
      if (sameTab) globalThis.location.href = url;
      else globalThis.open?.(url, '_blank', 'noopener');
      return;
    }
    await Linking.openURL(url);
  } catch {
    if (fallback) await Linking.openURL(fallback).catch(() => undefined);
  }
}

function openExternal(url: string) {
  if (WEB) globalThis.open?.(url, '_blank', 'noopener,noreferrer');
  else void Linking.openURL(url).catch(() => undefined);
}

/** The page's raw fragment (web: the address bar; phones: the link that opened the app). */
function useRawFragment(): string {
  const native = ExpoLinking.useLinkingURL();
  const [hash, setHash] = useState(webHash);
  useEffect(() => {
    if (!WEB || typeof window === 'undefined') return;
    const on = () => setHash(window.location.hash);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  if (WEB) return hash;
  const i = native ? native.indexOf('#') : -1;
  return i >= 0 ? native!.slice(i) : '';
}

/** `/v#p.…`: a personal link of a link-only list (viewer/personal.ts); anything else: a public file. */
export default function ViewerRoute() {
  const raw = useRawFragment();
  if (isCommunityPageFragment(raw)) return <CommunityViewer fragment={communityOfPageFragment(raw) ?? ''} />;
  return isPersonalFragment(raw) ? <PersonalViewer fragment={raw.replace(/^#/, '')} /> : <PublicViewerRoute />;
}

/**
 * `/v#c.<map link>`: a community map, for anyone without the app (viewer/community.ts): its places
 * on the map only (no list), with the contributors' comments, and a discreet "Recent changes". Like
 * the app's map, suggestions without an account are inline (viewer/GuestPanel.tsx): a long press on
 * an empty spot (or a tap on a named place of the base map) opens "Add a place here", a place's card
 * has "Add a comment"; what this browser sent shows to this visitor only, dashed, until processed.
 * Contributing with the app (install, identity, recovery kit) is in the footer's "Get TrianguLair".
 */
function CommunityViewer({ fragment }: { fragment: string }) {
  const c = useUiColors();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<CommunityLoad | null>(null);
  useEffect(() => {
    let cancelled = false;
    setLoad(null);
    void loadCommunity(fragment).then((r) => {
      if (!cancelled) setLoad(r);
    });
    return () => {
      cancelled = true;
    };
  }, [fragment, attempt]);
  const list = load?.kind === 'ok' ? (load.file.lists[0] ?? null) : null;
  useWebHead(list?.name ? `${list.name} · TrianguLair` : `${t('viewer.community.title')} · TrianguLair`);
  return (
    <View style={[styles.root, { backgroundColor: c.background, paddingTop: insets.top }]} testID="viewer" data-community="1">
      {!load ? (
        <Centered>
          <Text style={{ color: c.textMuted, fontSize: 15 }} maxFontSizeMultiplier={2} testID="viewer-loading">
            {t('viewer.loading')}
          </Text>
        </Centered>
      ) : load.kind !== 'ok' ? (
        <Centered>
          <Banner tone="warning" testID={`viewer-community-${load.kind}`}>
            {t(`viewer.community.${load.kind}`)}
          </Banner>
          {load.kind === 'unreachable' && (
            <View style={styles.row}>
              <Button label={t('viewer.retry')} onPress={() => setAttempt((n) => n + 1)} testID="viewer-retry" />
            </View>
          )}
          <GetApp />
        </Centered>
      ) : (
        <CommunityMap load={load} fragment={fragment} list={list} />
      )}
    </View>
  );
}

const GUEST_PIN = 'guest:';

function CommunityMap({ load, fragment, list }: { load: Extract<CommunityLoad, { kind: 'ok' }>; fragment: string; list: ViewerList | null }) {
  const c = useUiColors();
  const { t, locale } = useI18n();
  const target = useMemo<GuestTarget>(() => ({ mapId: load.id, uuid: load.uuid, guests: load.guests, published: load.published, tags: load.tags, catTags: load.catTags, link: fragment }), [load, fragment]);
  const guest = useGuest(target);
  const [recentOpen, setRecentOpen] = useState(false);
  // "Add a place here": a new one at a spot, or one of this browser's to change.
  const [adding, setAdding] = useState<{ at: AddAt; editing?: KeptSuggestion } | null>(null);
  const [sent, setSent] = useState(false);
  const pendingPlaces = useMemo(() => guest.kept.filter((k) => k.s.kind === 'place' && k.s.lat !== undefined && k.s.lon !== undefined), [guest.kept]);
  const extraPins = useMemo(
    () =>
      viewerPins(
        pendingPlaces.map((k) => {
          const s = k.s as Extract<Suggestion, { kind: 'place' }>;
          return { id: `${GUEST_PIN}${k.sid}`, name: s.name, kind: 'place' as const, geometry: { type: 'Point' as const, coordinates: [s.lon!, s.lat!] }, lat: s.lat!, lon: s.lon!, tags: [] };
        }),
      ).map((pin) => ({ ...pin, pending: true, kind: 'guest-pending' })),
    [pendingPlaces],
  );
  const contribute = () => {
    try {
      globalThis.sessionStorage?.setItem(CONTRIBUTE_FLAG, '1');
    } catch {
      // no session storage: the app opens the map's preview after the first launch anyway
    }
    globalThis.location.assign(`${linkOrigin()}/c#${fragment}`);
  };
  const date = (iso: string) => {
    try {
      return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(iso));
    } catch {
      return iso.slice(0, 10);
    }
  };
  const press = guest.on
    ? (at: AddAt) => {
        setSent(false);
        setAdding({ at });
      }
    : undefined;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const account = useMemo(() => ({ mapId: load.id, onInstall: contribute }), [load.id, fragment]);
  return (
    <GuestAccountContext.Provider value={account}>
    <View style={styles.root}>
      <Lists
        file={load.file}
        list={list}
        onPickList={() => undefined}
        mapOnly
        extraPins={extraPins}
        {...(press && { onMapLongPress: press })}
        onSelectionChange={() => setAdding(null)}
        renderExtraCard={(id, close) => {
          const k = pendingPlaces.find((x) => `${GUEST_PIN}${x.sid}` === id);
          if (!k) return null;
          return <PendingPlaceCard guest={guest} k={k} onClose={close} onEdit={() => { close(); setAdding({ at: { lat: (k.s as { lat: number }).lat, lon: (k.s as { lon: number }).lon }, editing: k }); }} />;
        }}
        // A place's id on this page is the map's place id (publicFile.ts drops the list's prefix).
        cardExtra={(place) => <CardGuestSection guest={guest} place={{ p: place.id, name: place.name }} />}
        overlay={adding ? <AddHereSheet key={`${adding.at.lat},${adding.at.lon},${adding.editing?.sid ?? ''}`} guest={guest} at={adding.at} editing={adding.editing ?? null} onClose={(ok) => { setAdding(null); setSent(ok); }} /> : null}
        onContribute={contribute}
        extra={
          <View style={{ gap: 6 }}>
            <View style={[styles.row, { alignItems: 'center' }]}>
              <Pressable accessibilityRole="button" aria-expanded={recentOpen} onPress={() => setRecentOpen((o) => !o)} testID="viewer-community-recent">
                <Text style={{ color: c.accent, fontSize: 13, textDecorationLine: 'underline' }} maxFontSizeMultiplier={2}>
                  {t('viewer.community.recent')}
                </Text>
              </Pressable>
              {guest.on && (
                <Text style={{ color: c.textMuted, fontSize: 13, flexShrink: 1 }} maxFontSizeMultiplier={2} testID="viewer-guest-hint">
                  {t('viewer.guest.hint')}
                </Text>
              )}
            </View>
            {recentOpen && (
              <ScrollView style={{ maxHeight: 220 }} testID="viewer-community-recent-list">
                {load.recent.length === 0 ? (
                  <Text style={{ color: c.textMuted, fontSize: 13 }}>{t('community.screen.recentNone')}</Text>
                ) : (
                  load.recent.map((e, i) => (
                    <Text key={i} style={{ color: c.text, fontSize: 13, paddingVertical: 2 }} maxFontSizeMultiplier={2}>
                      {`${date(e.at)} · ${e.place} · ${t(`community.history.${e.action}`, { name: publicAuthor(e, t) ?? t('viewer.community.someone'), detail: e.detail ?? '' })}`}
                    </Text>
                  ))
                )}
              </ScrollView>
            )}
            {sent && <Banner testID="guest-sent">{t('viewer.guest.sentPending')}</Banner>}
            {sent && <KeepPrompt />}
            <RefusedNotice guest={guest} />
          </View>
        }
      />
    </View>
    </GuestAccountContext.Provider>
  );
}


function PersonalViewer({ fragment }: { fragment: string }) {
  const c = useUiColors();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<PersonalLoad | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setLoad(null);
    void loadPersonal(fragment).then((r) => {
      if (!cancelled) setLoad(r);
    });
    return () => {
      cancelled = true;
    };
  }, [fragment, attempt]);
  const list = load?.kind === 'ok' ? (load.file.lists[0] ?? null) : null;
  useWebHead(list?.name ? `${list.name} · TrianguLair` : `${t('viewer.title')} · TrianguLair`);
  return (
    <View style={[styles.root, { backgroundColor: c.background, paddingTop: insets.top }]} testID="viewer" data-personal="1">
      {!load ? (
        <Centered>
          <Text style={{ color: c.textMuted, fontSize: 15 }} maxFontSizeMultiplier={2} testID="viewer-loading">
            {t('viewer.loading')}
          </Text>
        </Centered>
      ) : load.kind !== 'ok' ? (
        <Centered>
          <Banner tone="warning" testID={`viewer-personal-${load.kind === 'gone' ? load.gone : load.kind}`}>
            {load.kind === 'gone' ? t(load.gone === 'deleted' ? 'sharing.gone.deleted' : 'plinks.page.revoked') : load.kind === 'badLink' ? t('viewer.badLink') : t('plinks.page.unreachable')}
          </Banner>
          {load.kind === 'unreachable' && (
            <View style={styles.row}>
              <Button label={t('viewer.retry')} onPress={() => setAttempt((n) => n + 1)} testID="viewer-retry" />
            </View>
          )}
          <GetApp />
        </Centered>
      ) : (
        <View style={styles.root}>
          <Lists
            file={load.file}
            list={list}
            onPickList={() => undefined}
            extra={
              <View style={styles.row}>
                <Button kind="secondary" label={t('plinks.page.suggest')} onPress={() => setSuggesting(true)} testID="viewer-suggest" />
              </View>
            }
          />
          {suggesting && <SuggestPanel link={load.link} places={list?.places ?? []} onClose={() => setSuggesting(false)} />}
        </View>
      )}
    </View>
  );
}

function PublicViewerRoute() {
  const c = useUiColors();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const fileUrl = useFileUrl();
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<ViewerLoad | null>(null);
  const [listId, setListId] = useState<string | null>(null);

  useEffect(() => {
    if (!fileUrl) return;
    let cancelled = false;
    setLoad(null);
    void loadPublicFile(fileUrl).then((r) => {
      if (!cancelled) setLoad(r);
    });
    return () => {
      cancelled = true;
    };
  }, [fileUrl, attempt]);

  const file = load?.kind === 'ok' ? load.file : null;
  const list = file ? (file.lists.find((l) => l.id === listId) ?? file.lists[0] ?? null) : null;
  useWebHead(list?.name ? `${list.name} · TrianguLair` : `${t('viewer.title')} · TrianguLair`);

  return (
    <View style={[styles.root, { backgroundColor: c.background, paddingTop: insets.top }]} testID="viewer">
      {!fileUrl ? (
        <Centered>
          <Banner tone="warning" testID="viewer-bad-link">
            {t('viewer.badLink')}
          </Banner>
          <GetApp />
        </Centered>
      ) : !load ? (
        <Centered>
          <Text style={{ color: c.textMuted, fontSize: 15 }} maxFontSizeMultiplier={2} testID="viewer-loading">
            {t('viewer.loading')}
          </Text>
        </Centered>
      ) : load.kind !== 'ok' ? (
        <Centered>
          <Problem load={load} onRetry={() => setAttempt((n) => n + 1)} />
          <GetApp />
        </Centered>
      ) : (
        <Lists
          file={load.file}
          list={list}
          onPickList={setListId}
        />
      )}
    </View>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <ScrollView contentContainerStyle={styles.centered}>
      <View style={styles.column}>{children}</View>
    </ScrollView>
  );
}

/** Why the file cannot be shown, and what its owner can do. */
function Problem({ load, onRetry }: { load: Exclude<ViewerLoad, { kind: 'ok' }>; onRetry: () => void }) {
  const c = useUiColors();
  const { t } = useI18n();
  const origin = WEB && typeof window !== 'undefined' ? window.location.origin : '';
  const message =
    load.kind === 'auth' || load.kind === 'http'
      ? t(`viewer.problem.${load.kind}`, { status: load.status })
      : load.kind === 'unreachable'
        ? WEB
          ? t('viewer.problem.unreachable', { origin })
          : t('viewer.problem.unreachableNative')
        : t(`viewer.problem.${load.kind}`);
  return (
    <View style={{ gap: 10 }} testID={`viewer-problem-${load.kind}`}>
      <Banner tone="warning">{message}</Banner>
      <View style={styles.row}>
        <Button label={t('viewer.retry')} onPress={onRetry} testID="viewer-retry" />
      </View>
      {load.kind !== 'missing' && load.kind !== 'http' && (
        <Pressable accessibilityRole="link" onPress={() => openExternal(PUBLIC_LISTS_GUIDE_URL)} testID="viewer-guide">
          <Text style={{ color: c.accent, fontSize: 14, textDecorationLine: 'underline' }} maxFontSizeMultiplier={2}>
            {t('viewer.guide')}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

/**
 * "Get TrianguLair": this web app's own address (a full page load: the app, not this page). On a
 * page served by a Nextcloud that takes account requests, two choices instead (viewer/AccountRequest.tsx);
 * a request sent from this browser shows its state here until it is answered.
 */
function GetApp({ onContribute }: { onContribute?: () => void } = {}) {
  const c = useUiColors();
  const { t } = useI18n();
  const { api, key } = useAccountRequests();
  const [choosing, setChoosing] = useState(false);
  const [steps, setSteps] = useState(false);
  const [kept, setKept] = useState(() => (api ? keptRequest() : null));
  if (!WEB) return null;
  const home = `${linkOrigin()}/`;
  if (api && kept) return <PendingRequest api={api} kept={kept} onDone={() => setKept(null)} />;
  if (api && choosing) return <AccountChoice api={api} requestsKey={key} onClose={() => setChoosing(false)} />;
  return (
    <View style={[styles.getApp, { borderColor: c.border, backgroundColor: c.surface }]} testID="viewer-get-app">
      <Text style={{ color: c.textMuted, fontSize: 13, flexShrink: 1 }} maxFontSizeMultiplier={2}>
        {t('viewer.getAppLead')}
      </Text>
      <Pressable
        accessibilityRole="link"
        onPress={() => {
          if (api && key) setChoosing(true);
          else globalThis.location.assign(home);
        }}
        testID="viewer-get-app-link"
        aria-label={t('viewer.getApp')}
      >
        <Text style={{ color: c.accent, fontSize: 15, fontWeight: '700' }} maxFontSizeMultiplier={2}>
          {t('viewer.getApp')}
        </Text>
      </Pressable>
      {onContribute && (
        // A community map: contributing with the app (install, identity, recovery kit), discreetly.
        <Pressable accessibilityRole="button" aria-expanded={steps} onPress={() => setSteps((x) => !x)} testID="viewer-community-contribute">
          <Text style={{ color: c.accent, fontSize: 13, textDecorationLine: 'underline' }} maxFontSizeMultiplier={2}>
            {t('viewer.community.contributeApp')}
          </Text>
        </Pressable>
      )}
      {onContribute && steps && (
        <View style={[styles.contribute, { borderColor: c.border, backgroundColor: c.surfaceAlt, width: '100%' }]} testID="viewer-community-steps">
          <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }} maxFontSizeMultiplier={2}>
            {t('viewer.community.stepsTitle')}
          </Text>
          <Text style={{ color: c.text, fontSize: 14 }} maxFontSizeMultiplier={2} testID="viewer-community-step-install">
            {`1. ${t('viewer.community.stepInstall')} ${t(`viewer.community.install.${WEB ? currentInstallWay() : 'installed'}`)}`}
          </Text>
          <Text style={{ color: c.text, fontSize: 14 }} maxFontSizeMultiplier={2}>
            {`2. ${t('viewer.community.stepIdentity')}`}
          </Text>
          <Text style={{ color: c.text, fontSize: 14, fontWeight: '600' }} maxFontSizeMultiplier={2} testID="viewer-community-step-kit">
            {`3. ${t('viewer.community.stepKit')}`}
          </Text>
          <View style={styles.row}>
            <Button label={t('viewer.community.start')} onPress={onContribute} testID="viewer-community-start" />
          </View>
        </View>
      )}
    </View>
  );
}

interface ListsProps {
  file: ViewerFile;
  list: ViewerList | null;
  onPickList: (id: string) => void;
  extra?: ReactNode;
  /** The map only, no Map / List toggle (a community map's page). */
  mapOnly?: boolean;
  /** More pins (a community map's suggestions waiting, seen by their sender only). */
  extraPins?: readonly MapPin[];
  /** The card of an extra pin when it is tapped. */
  renderExtraCard?: (id: string, close: () => void) => ReactNode;
  /** A long press (or right click) on the map, or a tap on a named place of the base map. */
  onMapLongPress?: (at: { lat: number; lon: number; name?: string }) => void;
  onSelectionChange?: (id: string | null) => void;
  /** More in a place's card (a community map: comments waiting, "Add a comment"). */
  cardExtra?: (place: ViewerPlace) => ReactNode;
  /** Over the map (a community map: "Add a place here"). */
  overlay?: ReactNode;
  /** A community map: "Contribute with the app" in the footer's "Get TrianguLair". */
  onContribute?: () => void;
}

function Lists({ file, list, onPickList, extra, mapOnly, extraPins, renderExtraCard, onMapLongPress, onSelectionChange, cardExtra, overlay, onContribute }: ListsProps) {
  const c = useUiColors();
  const { t, locale } = useI18n();
  const insets = useSafeAreaInsets();
  const [modeState, setMode] = useState<'map' | 'list'>('map');
  const mode = mapOnly ? 'map' : modeState;
  const [selected, setSelectedState] = useState<string | null>(null);
  const setSelected = (id: string | null) => {
    setSelectedState(id);
    onSelectionChange?.(id);
  };
  const [focus, setFocus] = useState<ViewerPlace | null>(null);
  const places = list?.places ?? [];
  const place = places.find((p) => p.id === selected) ?? null;
  useEffect(() => {
    setSelected(null);
    setFocus(null);
  }, [list?.id]);

  const day = (d: string) => {
    try {
      return new Date(`${d}T12:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
    } catch {
      return d;
    }
  };
  const meta = [
    file.author ? t('viewer.by', { name: file.author }) : null,
    list ? t('viewer.count', { count: places.length }) : null,
    list?.updated ? t('viewer.updated', { date: day(list.updated) }) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <View style={styles.root}>
      <View style={[styles.header, { borderColor: c.border, backgroundColor: c.surface, paddingLeft: 12 + insets.left, paddingRight: 12 + insets.right }]}>
        <View style={styles.headerInner} testID="viewer-header">
        <Text style={[styles.title, { color: c.text }]} accessibilityRole="header" maxFontSizeMultiplier={1.8} testID="viewer-list-name">
          {list ? list.name || (list.name === null ? t('viewer.places') : t('viewer.untitled')) : t('viewer.title')}
        </Text>
        {meta ? (
          <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2} testID="viewer-meta">
            {meta}
          </Text>
        ) : null}
        {list?.description ? (
          <Text style={{ color: c.text, fontSize: 14 }} maxFontSizeMultiplier={2} numberOfLines={4} testID="viewer-description">
            {list.description}
          </Text>
        ) : null}
        {file.lists.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pills} accessibilityLabel={t('viewer.lists')} testID="viewer-lists">
            {file.lists.map((l) => (
              <Pill
                key={l.id}
                label={l.name || (l.name === null ? t('viewer.places') : t('viewer.untitled'))}
                count={l.places.length}
                selected={l.id === list?.id}
                onPress={() => onPickList(l.id)}
                testID={`viewer-list-${l.id || 'places'}`}
              />
            ))}
          </ScrollView>
        )}
        {file.lists.length > 0 && !mapOnly && (
          <Segmented
            options={[
              { value: 'map' as const, label: t('viewer.showMap') },
              { value: 'list' as const, label: t('viewer.showList') },
            ]}
            value={mode}
            onChange={setMode}
            testID="viewer-mode"
            compact
          />
        )}
        {extra}
        </View>
      </View>

      {file.lists.length === 0 ? (
        <Centered>
          {file.outdated ? <Banner tone="warning" testID="viewer-outdated">{t('viewer.outdated')}</Banner> : <Banner testID="viewer-no-lists">{t('viewer.noLists')}</Banner>}
        </Centered>
      ) : mode === 'map' ? (
        <View style={styles.root}>
          <ViewerMap
            places={places}
            extraPins={extraPins}
            selectedId={selected}
            focus={focus}
            onSelect={setSelected}
            {...(onMapLongPress && {
              onLongPress: (at: LatLon) => {
                setSelected(null);
                onMapLongPress(at);
              },
              onBasePoiPress: (poi: BasePoi) => {
                setSelected(null);
                onMapLongPress({ lat: poi.lat, lon: poi.lon, ...(poi.name && { name: poi.name }), ...(poi.osmCategory && { cat: poi.osmCategory }), ...(poi.ref && { osm: `osm:${poi.ref.type}/${poi.ref.id}` }) });
              },
            })}
          />
          {place && <PlaceCard place={place} onClose={() => setSelected(null)} extra={cardExtra?.(place)} />}
          {!place && selected && renderExtraCard?.(selected, () => setSelected(null))}
          {overlay}
        </View>
      ) : (
        <ScrollView contentContainerStyle={[styles.listBody, { paddingLeft: 12 + insets.left, paddingRight: 12 + insets.right }]} testID="viewer-place-list">
          {places.length === 0 && <Text style={{ color: c.textMuted }} maxFontSizeMultiplier={2}>{t('viewer.empty')}</Text>}
          {places.map((p) => (
            <Pressable
              key={p.id}
              onPress={() => {
                setSelected(p.id);
                setFocus(p);
                setMode('map');
              }}
              style={[styles.placeRow, { borderColor: c.border, backgroundColor: c.surface }]}
              accessibilityRole="button"
              testID={`viewer-row-${p.id}`}
            >
              <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }} maxFontSizeMultiplier={2}>
                {p.kind === 'zone' ? `◱ ${p.name}` : p.name}
              </Text>
              <PlaceLine place={p} />
            </Pressable>
          ))}
        </ScrollView>
      )}

      <View style={[styles.footer, { borderColor: c.border, backgroundColor: c.surface, paddingBottom: 6 + insets.bottom, paddingLeft: 12 + insets.left, paddingRight: 12 + insets.right }]}>
        {list && places.length === 0 && mode === 'map' && (
          <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2} testID="viewer-empty">
            {t('viewer.empty')}
          </Text>
        )}
        {file.skipped > 0 && (
          <Text style={{ color: c.textMuted, fontSize: 12 }} maxFontSizeMultiplier={2} testID="viewer-skipped">
            {t('viewer.skipped', { count: file.skipped })}
          </Text>
        )}
        <Text style={{ color: c.textMuted, fontSize: 12, width: '100%', maxWidth: HEADER_MAX_WIDTH, alignSelf: 'center' }} maxFontSizeMultiplier={1.6} testID="viewer-odbl">
          <Text accessibilityRole="link" onPress={() => openExternal('https://www.openstreetmap.org/copyright')} style={{ textDecorationLine: 'underline' }}>
            {t('viewer.odbl')}
          </Text>
          {' · '}
          {t('viewer.readOnly')}
        </Text>
        <GetApp {...(onContribute && { onContribute })} />
      </View>
    </View>
  );
}

/** Category or tags, status and price, in one muted line. */
function PlaceLine({ place }: { place: ViewerPlace }) {
  const c = useUiColors();
  const tr = useI18n();
  const parts = [
    place.tags.map((x) => x.name).join(', ') || (place.category ? categoryLabel(categoryIdOf(place.category), tr) : place.kind === 'zone' ? tr.t('viewer.zone') : null),
    place.status ? tr.t(`status.${place.status}`) : null,
    place.priceLevel ? '€'.repeat(place.priceLevel) : null,
  ].filter(Boolean);
  if (!parts.length) return null;
  return (
    <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2} numberOfLines={2}>
      {parts.join(' · ')}
    </Text>
  );
}

function ViewerMap({
  places,
  extraPins,
  selectedId,
  focus,
  onSelect,
  onLongPress,
  onBasePoiPress,
}: {
  places: readonly ViewerPlace[];
  extraPins?: readonly MapPin[] | undefined;
  selectedId: string | null;
  focus: ViewerPlace | null;
  onSelect: (id: string | null) => void;
  onLongPress?: (at: LatLon) => void;
  onBasePoiPress?: (poi: BasePoi) => void;
}) {
  const c = useUiColors();
  const dark = useIsDark();
  const baseMap = useBaseMap(dark);
  const [size, setSize] = useState({ width: 0, height: 0 });
  // A place closed for good is not on the map (the app's rule); its card stays reachable from the list.
  const pins = useMemo(() => viewerPins(places.filter((p) => p.closure !== 'closed')), [places]);
  const shown = useMemo(() => (extraPins?.length ? [...pins, ...extraPins] : pins), [pins, extraPins]);
  const shapes = useMemo(() => viewerShapes(places, pins, selectedId), [places, pins, selectedId]);
  const camera = useMemo<CameraTarget | null>(() => {
    if (size.width === 0) return null;
    if (focus) return { center: { lat: focus.lat, lon: focus.lon }, zoom: 16, key: Date.now() };
    const cam = fitCamera(
      pins.map((p) => ({ lat: p.lat, lon: p.lon })),
      { width: Math.max(80, size.width - 60), height: Math.max(80, size.height - 120), maxZoom: 15.5, fallback: { center: INITIAL_CENTER, zoom: INITIAL_ZOOM } },
    );
    return { ...cam, key: Date.now() };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pins, focus, size.width > 0]);
  const onLayout = useCallback((e: LayoutChangeEvent) => setSize(e.nativeEvent.layout), []);
  return (
    <View style={[styles.root, { backgroundColor: c.surfaceAlt }]} onLayout={onLayout} testID="viewer-map">
      {size.width > 0 && camera && (
        <Map
          baseMap={baseMap}
          center={camera.center}
          zoom={camera.zoom}
          camera={camera}
          pins={shown}
          shapes={shapes}
          selectedPinId={selectedId}
          onPinPress={(id) => onSelect(id)}
          onShapePress={(id) => onSelect(id)}
          onMapPress={() => onSelect(null)}
          {...(onLongPress && { onLongPress })}
          {...(onBasePoiPress && { onBasePoiPress })}
        />
      )}
      <MapAttribution bottom={6} right={6} />
    </View>
  );
}

/** The compact card of a place: name, tags, public comment, address and hours, Directions. */
function PlaceCard({ place, onClose, extra }: { place: ViewerPlace; onClose: () => void; extra?: ReactNode }) {
  const c = useUiColors();
  const { t } = useI18n();
  const onDirections = () => {
    const nav = WEB ? (globalThis.navigator as Navigator | undefined) : undefined;
    const device = nav ? webDevice(nav.userAgent ?? '', nav.maxTouchPoints ?? 0) : undefined;
    void openDirections(directionsLink(os(), { name: place.name, lat: place.lat, lon: place.lon }, device));
  };
  return (
    <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border, shadowColor: c.shadow }]} testID="viewer-card">
      <ScrollView style={{ maxHeight: 260 }} contentContainerStyle={{ gap: 6 }}>
        <View style={styles.cardHead}>
          <Text style={{ color: c.text, fontSize: 18, fontWeight: '700', flex: 1 }} maxFontSizeMultiplier={1.8} accessibilityRole="header" testID="viewer-card-name">
            {place.name}
          </Text>
          <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('viewer.close')} testID="viewer-card-close">
            <Text style={{ color: c.textMuted, fontSize: 18 }} maxFontSizeMultiplier={1.4}>
              ✕
            </Text>
          </Pressable>
        </View>
        <PlaceLine place={place} />
        {place.closure ? (
          <Text style={{ color: c.text, fontSize: 14, fontWeight: '600' }} maxFontSizeMultiplier={2} testID="viewer-card-closure">
            {`× ${t(`contrib.status.${place.closure}`)}`}
          </Text>
        ) : null}
        {place.favs ? <FavCounts favs={place.favs} testID="viewer-card-favs" /> : null}
        {place.tags.length > 0 && (
          <View style={styles.tagRow} testID="viewer-card-tags">
            {place.tags.map((tag, i) => (
              <Pill key={`${tag.name}-${i}`} label={tag.name} color={tag.color ?? c.textMuted} />
            ))}
          </View>
        )}
        {place.comment ? (
          <CommentText text={place.comment} lang={place.commentLang} versions={place.commentTr} style={{ color: c.text, fontSize: 15 }} testID="viewer-card-comment" />
        ) : null}
        {place.reviews?.map((r, i) => {
          const author = publicAuthor(r, t);
          return (
            <View key={i} style={{ gap: 2 }} testID="viewer-card-review">
              {author || r.fav ? (
                <View style={[styles.row, { alignItems: 'center', gap: 6 }]}>
                  {r.fav ? <FavBubble fav={r.fav} /> : null}
                  {author ? (
                    <Text style={{ color: c.textMuted, fontSize: 12, fontWeight: '600' }} maxFontSizeMultiplier={2} testID="viewer-card-review-author">
                      {author}
                    </Text>
                  ) : null}
                </View>
              ) : null}
              {r.comment ? <CommentText text={r.comment} lang={r.lang} style={{ color: c.text, fontSize: 15 }} testID="viewer-card-review-comment" /> : null}
            </View>
          );
        })}
        {extra}
        {place.address ? (
          <Text style={{ color: c.text, fontSize: 14 }} maxFontSizeMultiplier={2} testID="viewer-card-address">
            {`${t('viewer.address')}: ${place.address}`}
          </Text>
        ) : null}
        {place.hours ? (
          <Text style={{ color: c.text, fontSize: 14 }} maxFontSizeMultiplier={2} testID="viewer-card-hours">
            {`${t('viewer.hours')}: ${place.hours}`}
          </Text>
        ) : null}
        <View style={styles.row}>
          <Button label={`➜ ${t('dir.directions')}`} onPress={onDirections} accessibilityLabel={t('dir.directionsA11y', { name: place.name })} testID="viewer-directions" />
          {place.osmUrl && <Button kind="secondary" label={t('viewer.osm')} onPress={() => openExternal(place.osmUrl!)} testID="viewer-osm" />}
          {place.link && <Button kind="secondary" label={t('viewer.link')} onPress={() => openExternal(place.link!)} testID="viewer-link" />}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  centered: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  column: { width: '100%', maxWidth: 560, gap: 14 },
  header: { paddingTop: 10, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  headerInner: { gap: 6, width: '100%', maxWidth: HEADER_MAX_WIDTH, alignSelf: 'center' },
  title: { fontSize: 20, fontWeight: '700' },
  pills: { gap: 8, paddingVertical: 2 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  listBody: { gap: 8, paddingTop: 12, paddingBottom: 24 },
  placeRow: { padding: 12, borderRadius: 14, borderWidth: 1, gap: 2 },
  footer: { gap: 6, paddingTop: 6, borderTopWidth: StyleSheet.hairlineWidth },
  getApp: { width: '100%', maxWidth: HEADER_MAX_WIDTH, alignSelf: 'center', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: 10, borderRadius: 12, borderWidth: 1 },
  card: {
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
  cardHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  contribute: { gap: 6, padding: 10, borderRadius: 12, borderWidth: 1 },
});
