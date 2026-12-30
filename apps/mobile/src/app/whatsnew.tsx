/**
 * What's new (spec "Interface", T-210): friends' activity since my last visit, grouped by day,
 * filterable by type and by friend; unseen items have a dot. "See on the map" shows only their
 * places on the map (like a filter). Pull to refresh runs a sync pass. Leaving the screen counts as the visit.
 * Seen is not handled: "To handle" at the top keeps what asks me for something (friend requests,
 * proposed translations, each suggestion without an account and join request on the maps I created
 * or moderate (accept or refuse from the item), my places that may be closed
 * or may now be on OpenStreetMap) until I handle it or tap "Ignore"; below, the history (read
 * items too, newest first), with « Rien de nouveau pour l’instant » when empty.
 * My own places that may no longer exist according to OpenStreetMap (closed-place check, import) are
 * listed too, with their own icon and type: tapping one opens its card, where I can answer.
 * A friend's places added and edited are one summary (« Anaïs : 4 ajouts · 2 modifications »): a tap
 * shows its places (name, added or edited), each opening its card, and « Voir sur la carte » for
 * the ones added.
 */
import { useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { signalText } from '../closure/labels';
import { DataGate } from '../components/DataGate';
import { useContacts } from '../contacts/ContactsProvider';
import { FriendRequestRow } from '../contacts/FriendRequestBanner';
import { ScreenHeader } from '../components/ScreenHeader';
import { Button, Pill } from '../components/ui';
import { useData } from '../data/DataProvider';
import { useLayout } from '../hooks/useLayout';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useAppState } from '../state/AppState';
import { Avatar } from '../sync/FriendsPicker';
import { usePullToRefresh } from '../sync/usePullToRefresh';
import { useSync } from '../sync/SyncProvider';
import { filterEntries, groupByDay, isOwnEntry, needsAction, placesOf, summaryCounts, type WhatsNewEntry, type WhatsNewItem, type WhatsNewType } from '../sync/whatsNew';
import { PhotoStrip } from '../photos/PhotoStrip';
import { myPlaceIdFor } from '../places/myPlace';
import { ProposedTranslations, useProposals } from '../translation/ProposedTranslations';
import { useCommunities } from '../community/CommunityList';
import { guestTodos, type GuestTodo } from '../community/guestTodo';
import { HostOfferTodos, useWaitingOffers } from '../hosted/HostOffers';
import { useGuestKitLevel } from '../hosted/useGuestKitLevel';
import { usePersonalTodo } from '../osmLink/usePersonalTodo';
import { useMaybeIdentityState } from '../identity/IdentityProvider';
import type { Href } from 'expo-router';
import { LinkifiedText } from '../components/LinkifiedText';
import { NotifyOffer, useClearOnOpen } from '../notify/Notify';

const TYPES: WhatsNewType[] = ['all', 'places', 'comments', 'statuses', 'photos', 'people', 'closures'];

/** mdiMapMarkerOff (Material Design Icons, Apache License 2.0): a place that may be gone. */
const MARKER_OFF =
  'M16.37,16.1L11.75,11.47L11.64,11.36L3.27,3L2,4.27L5.18,7.45C5.06,7.95 5,8.46 5,9C5,14.25 12,22 12,22C12,22 13.67,20.15 15.37,17.65L18.73,21L20,19.72M12,6.5A2.5,2.5 0 0,1 14.5,9C14.5,9.73 14.17,10.39 13.67,10.85L17.3,14.5C18.28,12.62 19,10.68 19,9A7,7 0 0,0 12,2C10,2 8.24,2.82 6.96,4.14L10.15,7.33C10.61,6.82 11.26,6.5 12,6.5Z';

/** The icon of my own entries (instead of a friend's avatar). */
function ClosureIcon({ size = 36 }: { size?: number }) {
  const c = useUiColors();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: c.warningBg, borderColor: c.warning, borderWidth: 1, alignItems: 'center', justifyContent: 'center' }} testID="whatsnew-closure-icon">
      <Svg width={size * 0.6} height={size * 0.6} viewBox="0 0 24 24">
        <Path d={MARKER_OFF} fill={c.text} />
      </Svg>
    </View>
  );
}

/** Friend requests waiting for my answer (the same as the map's banner, all of them). */
function FriendRequests() {
  const svc = useContacts();
  const all = svc?.friendRequests() ?? [];
  if (!all.length) return null;
  return (
    <View style={{ gap: 10 }} testID="whatsnew-friend-requests">
      {all.map((r) => (
        <FriendRequestRow key={`${r.invitationId} ${r.owner}`} r={r} testID="whatsnew-friend-request" />
      ))}
    </View>
  );
}

/** Suggestions without an account and join requests waiting on maps I created or moderate: one item each. */
/** « N lieux marqués personnels à vérifier »: opens Settings' list of personal places; « Ignorer ». */
function PersonalTodoItem({ count, onIgnore }: { count: number; onIgnore: () => void }) {
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  const title = t('personal.whatsNew', { count });
  return (
    <View style={styles.todoRow} testID="whatsnew-todo-personal">
      <Pressable
        onPress={() => router.push('/personal-places')}
        style={({ pressed }) => [styles.item, { flex: 1, borderColor: c.border, backgroundColor: pressed ? c.surfaceAlt : c.surface }]}
        accessibilityRole="button"
        testID="whatsnew-personal"
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: c.text, fontSize: 15, fontWeight: '600' }} maxFontSizeMultiplier={2}>
            {title}
          </Text>
          <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2}>
            {t('personal.legacyHint')}
          </Text>
        </View>
      </Pressable>
      <Button kind="secondary" label={t('wn.ignore')} accessibilityLabel={t('wn.ignoreHint', { what: title })} onPress={onIgnore} testID="whatsnew-personal-ignore" />
    </View>
  );
}

/** « Vérifiez votre phrase de récupération »: the kit is saved, the light check not done yet (app/kit.tsx). */
function KitVerifyItem() {
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  return (
    <Pressable
      onPress={() => router.push('/kit')}
      style={({ pressed }) => [styles.item, { borderColor: c.border, backgroundColor: pressed ? c.surfaceAlt : c.surface }]}
      accessibilityRole="button"
      testID="whatsnew-kit-verify"
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: c.text, fontSize: 15, fontWeight: '600' }} maxFontSizeMultiplier={2}>
          {t('kit.verify')}
        </Text>
        <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2}>
          {t('kit.verifyHelp')}
        </Text>
      </View>
    </Pressable>
  );
}

/** « Enregistrez votre phrase de récupération »: a hosted guest whose kit is not saved (hosted/pending.ts). */
function KitSaveItem() {
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  return (
    <Pressable
      onPress={() => router.push('/kit')}
      style={({ pressed }) => [styles.item, { borderColor: c.border, backgroundColor: pressed ? c.surfaceAlt : c.surface }]}
      accessibilityRole="button"
      testID="whatsnew-kit-save"
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: c.text, fontSize: 15, fontWeight: '600' }} maxFontSizeMultiplier={2}>
          {t('guestKit.todo')}
        </Text>
        <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2}>
          {t('guestKit.why')}
        </Text>
      </View>
    </Pressable>
  );
}

function useGuestTodos(): GuestTodo[] {
  const ctl = useSync().controller();
  const maps = useCommunities();
  return ctl ? guestTodos(maps, (m) => ctl.pendingGuestSuggestions(m), (m) => ctl.pendingGuestJoins(m)) : [];
}

/**
 * « Nouvelle suggestion de {pseudo} sur « {map} » » (a place or a comment), or a join request: a tap
 * opens the map's screen at that suggestion; « Accepter » (as sent) and « Refuser » answer from here.
 */
function GuestTodoItem({ g }: { g: GuestTodo }) {
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  const ctl = useSync().controller();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const map = g.map || t('community.unnamed');
  const from = g.from || t('community.member.noName');
  const title = g.kind === 'join' ? t('wn.guestJoin', { from, map }) : t('wn.guestNew', { from, map });
  const detail = g.kind === 'place' ? t('wn.guestPlace', { name: g.what }) : g.kind === 'comment' ? t('wn.guestComment', { name: g.what, text: g.text }) : null;
  const answer = (yes: boolean) => {
    if (!ctl || busy) return;
    setBusy(true);
    setFailed(false);
    const p = g.join ? ctl.processGuestJoin(g.mapId, g.join, yes) : g.pending ? ctl.processGuestSuggestion(g.mapId, g.pending, yes ? g.pending.suggestion : null, yes ? (g.pending.details ?? null) : undefined) : Promise.resolve();
    void Promise.resolve(p).then(
      () => setBusy(false),
      () => (setBusy(false), setFailed(true)),
    );
  };
  return (
    <View style={styles.todoRow} testID="whatsnew-todo-guest">
      <Pressable
        onPress={() => router.push(`/community/${encodeURIComponent(g.mapId)}?guest=${encodeURIComponent(g.sid)}` as Href)}
        style={({ pressed }) => [styles.item, { flex: 1, borderColor: c.border, backgroundColor: pressed ? c.surfaceAlt : c.surface }]}
        accessibilityRole="button"
        accessibilityLabel={detail ? `${title}. ${detail}` : title}
        testID={`whatsnew-guest-${g.kind}`}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: c.text, fontSize: 15, fontWeight: '600' }} maxFontSizeMultiplier={2}>
            {title}
          </Text>
          {detail ? (
            <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2} numberOfLines={3}>
              {detail}
            </Text>
          ) : null}
          {failed ? (
            <Text style={{ color: c.warning, fontSize: 13 }} maxFontSizeMultiplier={2} testID="whatsnew-guest-failed">
              {t('community.guest.failed')}
            </Text>
          ) : null}
        </View>
      </Pressable>
      <Button
        label={t(g.kind === 'join' ? 'community.guest.joinAdmit' : 'community.guest.accept')}
        disabled={busy}
        onPress={() => answer(true)}
        accessibilityLabel={`${t(g.kind === 'join' ? 'community.guest.joinAdmit' : 'community.guest.accept')}: ${title}`}
        testID="whatsnew-guest-accept"
      />
      <Button
        kind="secondary"
        label={t(g.kind === 'join' ? 'community.guest.joinIgnore' : 'community.guest.refuse')}
        disabled={busy}
        onPress={() => answer(false)}
        accessibilityLabel={`${t(g.kind === 'join' ? 'community.guest.joinIgnore' : 'community.guest.refuse')}: ${title}`}
        testID="whatsnew-guest-refuse"
      />
    </View>
  );
}

function WhatsNewScreen() {
  const c = useUiColors();
  const tr = useI18n();
  const { t, locale } = tr;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { gutter, wide } = useLayout();
  const { repo } = useData();
  const sync = useSync();
  const { setHighlight, focusPlace } = useAppState();
  const pull = usePullToRefresh();
  // Items not read yet (here or on another of my devices) keep their dot while the screen is open:
  // taken once the sync state is loaded (a reload opens the screen before it).
  const [seenAtOpen, setSeenAtOpen] = useState<ReadonlySet<string> | null>(() => (sync.snapshot ? sync.whatsNewSeen() : null));
  useEffect(() => {
    if (seenAtOpen === null && sync.snapshot) setSeenAtOpen(sync.whatsNewSeen());
  }, [sync.snapshot]); // eslint-disable-line react-hooks/exhaustive-deps
  const seen = seenAtOpen ?? new Set<string>();
  const [type, setType] = useState<WhatsNewType>('all');
  const [owner, setOwner] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  useEffect(() => () => sync.markVisited(), []); // eslint-disable-line react-hooks/exhaustive-deps
  // Opening What's new is seeing what waits: the Nextcloud notification « New content to moderate » goes.
  useClearOnOpen();

  const contacts = useContacts();
  const contactsVersion = contacts?.version() ?? 0;
  // « {name} a rejoint grâce à votre lien »: also from the contacts' notice (made where the answer
  // was accepted), in case the log entry of that moment was overwritten by a pass running at once.
  const all = useMemo(() => {
    const log = sync.whatsNew();
    const joined = (contacts?.notices() ?? [])
      .filter((n) => n.kind === 'joined' && !log.some((e) => e.kind === 'joined' && e.owner === n.owner))
      .map((n): WhatsNewEntry => ({ id: `${n.at.toString(36)}-${n.owner}-joined`, owner: n.owner, kind: 'joined', at: n.at }));
    return joined.length ? [...joined, ...log].sort((a, b) => b.at - a.at) : log;
  }, [sync.snapshot, contactsVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const dismissed = useMemo(() => sync.whatsNewDismissed(), [sync.snapshot]); // eslint-disable-line react-hooks/exhaustive-deps
  // To handle (seen or not) at the top; everything else is the history, newest first.
  const todo = useMemo(() => all.filter((e) => needsAction(e, dismissed)), [all, dismissed]);
  const entries = useMemo(() => all.filter((e) => !needsAction(e, dismissed)), [all, dismissed]);
  const requests = useContacts()?.friendRequests().length ?? 0;
  const proposals = useProposals().length;
  const guest = useGuestTodos();
  const hostOffers = Object.keys(useWaitingOffers()).length;
  const personal = usePersonalTodo();
  const idState = useMaybeIdentityState();
  const kitCheck = idState?.kind === 'ready' && idState.kitUnverified;
  const kitSave = useGuestKitLevel() !== 'none';
  const todoCount = todo.length + requests + proposals + guest.length + hostOffers + (personal.count > 0 ? 1 : 0) + (kitCheck ? 1 : 0) + (kitSave ? 1 : 0);
  const owners = useMemo(() => [...new Set(entries.filter((e) => !isOwnEntry(e) && e.kind !== 'mapDeleted').map((e) => e.owner))], [entries]);
  const shown = useMemo(() => filterEntries(entries, { type, owner }), [entries, type, owner]);
  const now = Date.now();
  const groups = useMemo(() => groupByDay(shown, now), [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  const nameOf = (id: string) => repo.getPerson(id)?.displayName || t('card.aFriend');
  const dayLabel = (daysAgo: number, day: string) => {
    if (daysAgo === 0) return t('wn.today');
    if (daysAgo === 1) return t('wn.yesterday');
    const [y, m, d] = day.split('-').map(Number);
    return new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(y!, m! - 1, d!));
  };
  const time = (ms: number) => new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(new Date(ms));

  const text = (e: WhatsNewEntry): string => {
    const name = nameOf(e.owner);
    const place = e.name ?? (e.placeId ? repo.getPlace(e.placeId)?.name : undefined) ?? t('wn.placeGone');
    switch (e.kind) {
      case 'places': {
        const n = summaryCounts(e);
        const what = [n.added > 0 ? t('wn.summaryAdded', { count: n.added }) : null, n.edited > 0 ? t('wn.summaryEdited', { count: n.edited }) : null].filter(Boolean).join(' · ');
        return t('wn.summary', { name, what });
      }
      case 'added':
        return t('wn.added', { name, place });
      case 'comment':
        return t('wn.comment', { name, place });
      case 'status':
        return t(e.status === 'favorite' ? 'wn.status.favorite' : 'wn.status.tried', { name, place });
      case 'photo':
        return t('wn.photo', { name, place, count: e.count ?? 1 });
      case 'followed':
        return t('wn.followed', { name, count: e.count ?? 0 });
      case 'key':
        return t('wn.key', { name });
      case 'moved':
        return t('wn.moved', { name });
      case 'identity':
        return t('wn.identity', { name });
      case 'closure':
        return t('wn.closure', { place });
      case 'closureImport':
        return t('wn.closureImport', { count: e.count ?? e.placeIds?.length ?? 0 });
      case 'mapDeleted':
        return t('wn.mapDeleted', { map: e.name || t('community.unnamed') });
      case 'hostedBy':
        return t('wn.hostedBy', { name });
      case 'joined':
        return t('wn.joined', { name });
      case 'osmFound':
        return t('whatsNew.osmFound', { count: e.count ?? e.placeIds?.length ?? 0, names: e.name ?? '' });
    }
  };
  /** Second line: the reason of a closure entry, or the friend's comment. */
  const detail = (e: WhatsNewEntry): string | null => (e.kind === 'closure' && e.signal ? signalText(e.signal, tr) : null);

  const seeOnMap = (ids: string[]) => {
    if (ids.length === 0) return;
    setHighlight(ids);
    if (ids.length === 1) focusPlace(ids[0]!);
    router.dismissTo('/');
  };

  const open = (e: WhatsNewEntry) => {
    // Places that may now be on OpenStreetMap: their review (link them, or not).
    if (e.kind === 'osmFound' && e.placeIds?.length) {
      router.push({ pathname: '/osm-review', params: { ids: e.placeIds.join(',') } });
      return;
    }
    // An entry about one of my places opens my place's card: by my save, else by the place or its
    // OpenStreetMap object (places/myPlace.ts); never the card of the bare OSM object.
    const target = e.placeId ? (myPlaceIdFor(repo, { saveId: e.saveId, placeId: e.placeId, name: e.name }) ?? (repo.getPlace(e.placeId) ? e.placeId : null)) : null;
    if (target) {
      focusPlace(target);
      router.dismissTo('/');
    } else if (e.placeIds?.length) seeOnMap(e.placeIds.map((id) => myPlaceIdFor(repo, { placeId: id }) ?? id));
  };

  const mapIds = placesOf(shown).filter((id) => !!repo.getPlace(id));

  /** A summary's places, once expanded: each opens its card; « Voir sur la carte » shows the ones added. */
  const summaryPlaces = (e: WhatsNewEntry) => {
    const items = e.items ?? [];
    const added = items.filter((i) => i.change === 'added' && !!repo.getPlace(i.placeId)).map((i) => i.placeId);
    const label = (i: WhatsNewItem) => `${i.name ?? repo.getPlace(i.placeId)?.name ?? t('wn.placeGone')} · ${t(i.change === 'added' ? 'wn.itemAdded' : 'wn.itemEdited')}`;
    return (
      <View style={{ gap: 6, paddingLeft: 48 }} testID="whatsnew-summary-places">
        {items.map((i) => (
          <Pressable
            key={i.placeId}
            onPress={() => open({ ...e, kind: 'added', placeId: i.placeId, ...(i.name !== undefined && { name: i.name }) })}
            style={({ pressed }) => [styles.place, { borderColor: c.border, backgroundColor: pressed ? c.surfaceAlt : c.surface }]}
            accessibilityRole="button"
            accessibilityLabel={label(i)}
            testID={`whatsnew-summary-${i.change}`}
          >
            <Text style={{ color: c.text, fontSize: 14 }} maxFontSizeMultiplier={2}>
              {label(i)}
            </Text>
            {i.comment ? (
              <Text style={{ color: c.text, fontSize: 13, fontStyle: 'italic' }} maxFontSizeMultiplier={2} numberOfLines={2}>
                “<LinkifiedText text={i.comment} />”
              </Text>
            ) : null}
          </Pressable>
        ))}
        {added.length > 0 && (
          <View style={{ alignSelf: 'flex-start' }}>
            <Button kind="secondary" label={t('wn.seeOnMap')} onPress={() => seeOnMap(added)} testID="whatsnew-summary-map" />
          </View>
        )}
      </View>
    );
  };

  const item = (e: WhatsNewEntry, toHandle: boolean) => {
    const unseen = seenAtOpen !== null && !seen.has(e.id) && !e.answered;
    const summary = e.kind === 'places';
    const isOpen = summary && expanded.has(e.id);
    const body = (
      <Pressable
        key={toHandle || summary ? undefined : e.id}
        onPress={() => (summary ? toggle(e.id) : open(e))}
        style={({ pressed }) => [styles.item, toHandle && { flex: 1 }, { borderColor: c.border, backgroundColor: pressed ? c.surfaceAlt : c.surface }]}
        accessibilityRole="button"
        accessibilityLabel={`${unseen ? `${t('wn.new')}. ` : ''}${text(e)}${e.comment ? `. ${e.comment}` : ''}${detail(e) ? `. ${detail(e)}` : ''}${summary ? `. ${t(isOpen ? 'wn.summaryHide' : 'wn.summaryShow')}` : ''}`}
        {...(summary && { accessibilityState: { expanded: isOpen } })}
        testID={`whatsnew-item-${e.kind}`}
      >
        {isOwnEntry(e) ? <ClosureIcon /> : <Avatar name={e.kind === 'mapDeleted' ? e.name || '?' : nameOf(e.owner)} uri={repo.getPerson(e.owner)?.avatar ?? null} size={36} />}
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: c.text, fontSize: 15, fontWeight: '600' }} maxFontSizeMultiplier={2}>
            {text(e)}
          </Text>
          {detail(e) ? (
            <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2} numberOfLines={2} testID="whatsnew-reason">
              {detail(e)}
            </Text>
          ) : null}
          {e.comment ? (
            <Text style={{ color: c.text, fontSize: 14, fontStyle: 'italic' }} maxFontSizeMultiplier={2} numberOfLines={3}>
              “<LinkifiedText text={e.comment} />”
            </Text>
          ) : null}
          {e.kind === 'photo' && e.mediaIds?.length ? <PhotoStrip mediaIds={e.mediaIds} /> : null}
          <Text style={{ color: c.textMuted, fontSize: 12 }} maxFontSizeMultiplier={2}>
            {time(e.at)}
          </Text>
        </View>
        {unseen && <View style={[styles.dot, { backgroundColor: c.accent }]} testID="whatsnew-unseen" />}
      </Pressable>
    );
    if (summary)
      return (
        <View key={e.id} style={{ gap: 6 }}>
          {body}
          {isOpen && summaryPlaces(e)}
        </View>
      );
    if (!toHandle) return body;
    return (
      <View key={e.id} style={styles.todoRow} testID="whatsnew-todo-item">
        {body}
        <Button kind="secondary" label={t('wn.ignore')} accessibilityLabel={t('wn.ignoreHint', { what: text(e) })} onPress={() => sync.dismissWhatsNew(e.id)} testID="whatsnew-ignore" />
      </View>
    );
  };

  return (
    <View style={[styles.root, { backgroundColor: c.background }]}>
      <ScreenHeader
        title={t('wn.title')}
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        right={mapIds.length > 0 ? <Button kind="secondary" label={t('wn.seeOnMap')} onPress={() => seeOnMap(mapIds)} testID="whatsnew-map" /> : undefined}
      />
      <ScrollView
        style={{ alignSelf: 'center', width: '100%', maxWidth: wide ? 720 : undefined }}
        contentContainerStyle={{ padding: gutter, paddingBottom: insets.bottom + 24, gap: 12 }}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={c.accent} />}
        testID="whatsnew"
      >
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {TYPES.map((x) => (
            <Pill key={x} label={t(`wn.type.${x}`)} selected={type === x} onPress={() => setType(x)} testID={`whatsnew-type-${x}`} />
          ))}
        </ScrollView>
        {todoCount > 0 && (
          <View style={{ gap: 10 }} testID="whatsnew-todo">
            <Text style={[styles.day, { color: c.textMuted }]} accessibilityRole="header" maxFontSizeMultiplier={2}>
              {t('wn.todo', { count: todoCount })}
            </Text>
            {kitSave && <KitSaveItem />}
            {kitCheck && <KitVerifyItem />}
            <FriendRequests />
            <HostOfferTodos />
            <ProposedTranslations showPlace />
            {guest.map((g) => (
              <GuestTodoItem key={g.key} g={g} />
            ))}
            {todo.map((e) => item(e, true))}
            {personal.count > 0 && <PersonalTodoItem count={personal.count} onIgnore={personal.dismiss} />}
            <NotifyOffer todo={todoCount} />
          </View>
        )}
        {entries.length > 0 && todoCount > 0 && (
          <Text style={[styles.day, { color: c.textMuted }]} accessibilityRole="header" maxFontSizeMultiplier={2} testID="whatsnew-history">
            {t('wn.history')}
          </Text>
        )}
        {owners.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            <Pill label={t('wn.friend.all')} selected={owner === null} onPress={() => setOwner(null)} testID="whatsnew-friend-all" />
            {owners.map((o) => (
              <Pill key={o} label={nameOf(o)} selected={owner === o} onPress={() => setOwner(owner === o ? null : o)} testID={`whatsnew-friend-${nameOf(o)}`} />
            ))}
          </ScrollView>
        )}
        {groups.length === 0 && (
          <Text style={[styles.empty, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="whatsnew-empty">
            {entries.length === 0 ? t('wn.empty') : t('wn.emptyFiltered')}
          </Text>
        )}
        {groups.map((g) => (
          <View key={g.day} style={{ gap: 8 }}>
            <Text style={[styles.day, { color: c.textMuted }]} accessibilityRole="header" maxFontSizeMultiplier={2}>
              {dayLabel(g.daysAgo, g.day)}
            </Text>
            {g.entries.map((e) => item(e, false))}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

export default function WhatsNewRoute() {
  return (
    <DataGate>
      <WhatsNewScreen />
    </DataGate>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  chips: { gap: 8, paddingVertical: 2 },
  day: { fontSize: 13, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 4 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  place: { gap: 2, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  dot: { width: 10, height: 10, borderRadius: 5 },
  todoRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  empty: { textAlign: 'center', marginTop: 32, fontSize: 15 },
});
