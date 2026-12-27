import type { ReactNode } from 'react';
import { useEffect, useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DataGate } from '../../components/DataGate';
import { ScreenHeader } from '../../components/ScreenHeader';
import { SectionTitle } from '../../components/ui';
import { CommunityRow, useCommunities } from '../../community/CommunityList';
import { ContactRow } from '../../contacts/ContactRow';
import { FriendLastUpdate } from '../../contacts/FriendLastUpdate';
import { useContacts } from '../../contacts/ContactsProvider';
import { FriendRequestRow } from '../../contacts/FriendRequestBanner';
import { isPending } from '../../contacts/model';
import { PendingInvitationRow } from '../../contacts/PendingInvitationRow';
import { useData } from '../../data/DataProvider';
import { DEMO_FRIEND } from '../../data/demo';
import { useLayout } from '../../hooks/useLayout';
import { useUiColors } from '../../hooks/useUiColors';
import { useI18n } from '../../i18n';
import { useLists } from '../../lists/useListData';
import { NavIcon } from '../../nav/icons';
import { whatsNewRow } from '../../nav/tabs';
import { useSync } from '../../sync/SyncProvider';
import { useWhatsNewCount } from '../../sync/useWhatsNewCount';

/**
 * The "Friends & lists" tab (its address stays /lists): every section lists its items directly.
 * - What's new, first and always (what is to handle, then the history), with a badge counting what
 *   waits for me;
 *   the map's bell shows only while something is unread.
 * - Friends: friend requests first, then my friends (state in plain words; a tap opens their
 *   details), invitations still open, the example friend; "Invite a friend".
 * - Community maps: those I created or follow, with my role and their places; "Create", "Follow by
 *   link".
 * - My shared lists (T-112), then the lists I follow (by link, or shared by friends).
 * "I have a link" in the header opens any link (invitation, list, community map, device pairing:
 *   app/open.tsx recognizes it).
 */

/** A section: its title, compact actions on the right, then its rows (or one sentence when empty). */
function Block({ title, actions, empty, children, testID }: { title: string; actions?: ReactNode; empty?: string | null; children?: ReactNode; testID: string }) {
  const c = useUiColors();
  return (
    <View style={styles.block} testID={testID}>
      <View style={styles.blockHead}>
        <View style={{ flex: 1 }}>
          <SectionTitle>{title}</SectionTitle>
        </View>
        {actions && <View style={styles.actions}>{actions}</View>}
      </View>
      {empty ? (
        <Text style={[styles.meta, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID={`${testID}-empty`}>
          {empty}
        </Text>
      ) : (
        children
      )}
    </View>
  );
}

/** A compact text action of a section header (44 pt high touch target). */
function Action({ label, onPress, testID, a11y }: { label: string; onPress: () => void; testID: string; a11y?: string }) {
  const c = useUiColors();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={a11y ?? label} hitSlop={6} style={styles.action} testID={testID}>
      <Text style={{ color: c.accent, fontWeight: '700', fontSize: 15 }} maxFontSizeMultiplier={2}>
        {label}
      </Text>
    </Pressable>
  );
}

function Row({ icon, title, meta, warn, onPress, testID }: { icon: string; title: string; meta: string; warn?: boolean; onPress: () => void; testID: string }) {
  const c = useUiColors();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.row, { borderColor: c.border, backgroundColor: pressed ? c.surfaceAlt : c.surface }]}
      accessibilityRole="button"
      testID={testID}
    >
      <Text style={[styles.icon, { color: warn ? c.warning : c.accent }]} maxFontSizeMultiplier={1.5}>
        {icon}
      </Text>
      <View style={{ flex: 1 }}>
        <Text style={[styles.name, { color: c.text }]} maxFontSizeMultiplier={2}>
          {title}
        </Text>
        <Text style={[styles.meta, { color: warn ? c.warning : c.textMuted }]} maxFontSizeMultiplier={2}>
          {meta}
        </Text>
      </View>
    </Pressable>
  );
}

/** The permanent entry to What's new (nav/tabs.ts `whatsNewRow`). */
function WhatsNewRow() {
  const unseen = useWhatsNewCount();
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  const row = whatsNewRow(unseen);
  return (
    <Pressable
      onPress={() => router.push(row.href)}
      style={({ pressed }) => [styles.row, { borderColor: c.border, backgroundColor: pressed ? c.surfaceAlt : c.surface }]}
      accessibilityRole="button"
      accessibilityLabel={row.badge ? t('bell.a11y', { count: unseen }) : t('friendsTab.whatsnew')}
      testID="friends-whatsnew"
    >
      <View style={styles.icon}>
        <NavIcon name="bell" color={c.accent} size={22} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.name, { color: c.text }]} maxFontSizeMultiplier={2}>
          {t('friendsTab.whatsnew')}
        </Text>
        <Text style={[styles.meta, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
          {t('friendsTab.whatsnewMeta')}
        </Text>
      </View>
      {row.badge && (
        <View style={[styles.badge, { backgroundColor: c.accent }]}>
          <Text style={styles.badgeText} maxFontSizeMultiplier={1.2} testID="friends-whatsnew-badge">
            {row.badge}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

function FriendsAndListsScreen() {
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { gutter, wide } = useLayout();
  const { repo, version } = useData();
  const svc = useContacts();
  useEffect(() => svc?.refresh(), [svc]);
  const requests = svc?.friendRequests() ?? [];
  const contacts = svc?.contacts() ?? [];
  const pending = svc ? svc.invitations().filter((i) => isPending(i.phase) && !i.unsent) : [];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const example = useMemo(() => repo.getPerson(DEMO_FRIEND.id), [repo, version]);
  const maps = useCommunities();
  const lists = useLists();
  const sync = useSync();
  void sync.snapshot; // redraw on every pass
  const ctl = sync.controller();
  const followed = ctl ? ctl.followedLists() : [];
  const friendLists = ctl ? ctl.friendLists() : [];
  const nameOf = (owner: string) => svc?.contact(owner)?.name || repo.getPerson(owner)?.displayName || undefined;
  const noFriends = requests.length === 0 && contacts.length === 0 && pending.length === 0 && !example;
  const noFollowed = followed.length === 0 && friendLists.length === 0;

  return (
    <View style={[styles.root, { backgroundColor: c.background }]}>
      <ScreenHeader title={t('friendsTab.title')} right={<Action label={t('friendsTab.haveLink')} onPress={() => router.push('/open')} testID="friends-open-link" />} />
      <ScrollView
        style={{ alignSelf: 'center', width: '100%', maxWidth: wide ? 720 : undefined }}
        contentContainerStyle={{ padding: gutter, paddingBottom: insets.bottom + 24, gap: 20 }}
        testID="lists"
      >
        <WhatsNewRow />
        <Block
          title={t('friendsTab.friends')}
          actions={<Action label={t('friendsTab.invite')} onPress={() => router.push('/invite')} testID="friends-invite" />}
          empty={noFriends ? t('friendsTab.friendsEmpty') : null}
          testID="friends-section"
        >
          {requests.map((r) => (
            <FriendRequestRow key={`${r.invitationId} ${r.owner}`} r={r} testID="friends-request" />
          ))}
          {contacts.map((x) => (
            <ContactRow key={x.owner} c={x} />
          ))}
          {pending.map((i) => (
            <PendingInvitationRow key={i.id} i={i} />
          ))}
          {example && (
            <View style={[styles.row, { borderColor: c.border, backgroundColor: c.surface }]} testID="contact-example">
              <View style={{ flex: 1 }}>
                <Text style={[styles.name, { color: c.text }]} maxFontSizeMultiplier={2}>
                  {example.displayName}
                </Text>
                <FriendLastUpdate owner={example.id} testID="contact-example-update" />
                <Text style={[styles.meta, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
                  {t('contacts.example', { name: example.displayName })}
                </Text>
              </View>
            </View>
          )}
        </Block>

        <Block
          title={t('friendsTab.community')}
          actions={
            <>
              <Action label={t('friendsTab.communityCreate')} a11y={t('community.new')} onPress={() => router.push('/community')} testID="friends-community-new" />
              <Action label={t('friendsTab.communityFollow')} a11y={t('community.openLink')} onPress={() => router.push('/community/open')} testID="friends-community-open" />
            </>
          }
          empty={maps.length === 0 ? t('friendsTab.communityEmpty') : null}
          testID="community-section"
        >
          {maps.map((m) => (
            <CommunityRow key={m.id} m={m} />
          ))}
        </Block>

        <Block
          title={t('friendsTab.lists')}
          actions={<Action label={`+ ${t('lists.new')}`} onPress={() => router.push('/lists/edit')} testID="new-list" />}
          empty={lists.length === 0 ? t('friendsTab.listsEmpty') : null}
          testID="lists-section"
        >
          <Text style={[styles.meta, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="lists-intro">
            {t('friendsTab.listsIntro')}
          </Text>
          {lists.map((item) => (
            <Row
              key={item.id}
              icon={item.kind === 'filter' ? '⚲' : '☑'}
              title={item.name}
              meta={[t(`lists.kind.${item.kind}`), t(`lists.visibility.${item.visibility}`), t('filters.places', { count: repo.listItems(item.id).length })].join(' · ')}
              onPress={() => router.push({ pathname: '/lists/[id]', params: { id: item.id } })}
              testID={`list-${item.name}`}
            />
          ))}
        </Block>

        <Block title={t('followed.open')} empty={noFollowed ? t('friendsTab.followedEmpty') : null} testID="followed-section">
          {followed.map((l) => {
            const by = nameOf(l.owner);
            return (
              <Row
                key={l.id}
                icon={l.gone ? '⚠' : '☰'}
                title={l.name || t('sharing.unnamed')}
                meta={[by ? t('follow.by', { name: by }) : null, t('filters.places', { count: l.count })].filter(Boolean).join(' · ')}
                warn={!!l.gone}
                onPress={() => router.push(`/lists/followed/${encodeURIComponent(l.id)}` as Href)}
                testID={`tab-followed-${l.name}`}
              />
            );
          })}
          {friendLists.flatMap((f) =>
            f.lists.map((l) => {
              const by = nameOf(f.owner);
              return (
                <Row
                  key={`${f.owner} ${l.id}`}
                  icon="☰"
                  title={l.name}
                  meta={[by ? t('follow.by', { name: by }) : null, t('filters.places', { count: l.items.length })].filter(Boolean).join(' · ')}
                  onPress={() => router.push({ pathname: '/lists/friend', params: { owner: f.owner, list: l.id } })}
                  testID={`tab-friend-list-${l.name}`}
                />
              );
            }),
          )}
        </Block>
      </ScrollView>
    </View>
  );
}

export default function ListsRoute() {
  return (
    <DataGate>
      <FriendsAndListsScreen />
    </DataGate>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  block: { gap: 8 },
  blockHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', columnGap: 12 },
  actions: { flexDirection: 'row', columnGap: 14, marginLeft: 'auto' },
  action: { minHeight: 44, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  icon: { fontSize: 20, width: 26, textAlign: 'center', alignItems: 'center' },
  badge: { minWidth: 24, height: 24, borderRadius: 12, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  name: { fontSize: 16, fontWeight: '700' },
  meta: { fontSize: 13, marginTop: 2 },
});
