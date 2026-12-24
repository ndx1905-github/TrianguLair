/**
 * One community map (spec "Community maps"): its invitation link and QR code (the creator can make
 * a new one, which stops the old link for newcomers), contributing (a pseudonym, then the request
 * to send to the creator or a moderator), the contributors with their role and what they did, and
 * for the creator and moderators the moderation: undo someone's contributions (all, or since a
 * date: "cut a branch"), restore, exclude, let back in, name moderators; adding a contributor from
 * their request. Its places show on the map like friends' places; "Show only this map" picks it in
 * "Whose places". "What I contribute": my places matching a filter, or by hand (community/Contribution.tsx).
 *
 * Only what belongs to the map (0.9.0-beta.49): its places with the contributors' comments (no
 * ratings), its recent changes, what I contribute, contributing, its link, and moderation for the
 * creator and moderators; nothing of my own places, filters or lists. Contributing needs the
 * recovery kit saved first ("without your kit, your contributions are lost if you change devices").
 */
import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { CommunityMember } from '@triangulair/sync';

import { DataGate } from '../../components/DataGate';
import { Banner, Button } from '../../components/ui';
import { Card, LinkActions, PasteField, QrCode, Strong, shortKey } from '../../contacts/ui';
import { communityMeta, useCommunities } from '../../community/CommunityList';
import { MyContribution } from '../../community/Contribution';
import { GuestSuggestions } from '../../community/GuestSuggestions';
import { FavBubble, FavCounts } from '../../community/ContribFields';
import { communityTagsByUse } from '@triangulair/sync';
import { WRITER_ROLES } from '../../components/MyPlaceInMaps';
import { communityFragmentOf, communityLink } from '../../community/links';
import { useProfileName } from '../../community/profile';
import { useData } from '../../data/DataProvider';
import { useUiColors } from '../../hooks/useUiColors';
import { useI18n } from '../../i18n';
import { Field, Muted, Section, StorageScreen } from '../../storage/components';
import { StorageNeededIfMissing, useStorageForSharing } from '../../storage/useStorageForSharing';
import { onlyFriend, setSelection } from '../../sync/friendsSelection';
import { useSync } from '../../sync/SyncProvider';
import { useAppState } from '../../state/AppState';
import { useIdentity } from '../../identity/IdentityProvider';
import { CommentText } from '../../translation/CommentText';
import { CommunityPlaceDetails } from '../../components/CommunitySection';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function MemberCard({ id, m, me, authority, creator }: { id: string; m: CommunityMember; me: string; authority: boolean; creator: boolean }) {
  const { t, locale } = useI18n();
  const c = useUiColors();
  const ctl = useSync().controller();
  const [since, setSince] = useState('');
  const [badDate, setBadDate] = useState(false);
  const name = m.name || t('community.member.noName');
  const isMe = m.key === me;
  const date = (iso: string) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));
  const canAct = authority && !isMe && m.role !== 'creator' && (creator || m.role !== 'moderator');
  const edit = (fn: Parameters<NonNullable<typeof ctl>['communityEdit']>[0]) => ctl?.communityEdit(fn);
  const undo = () => {
    const s = since.trim();
    if (s && !DATE_RE.test(s)) {
      setBadDate(true);
      return;
    }
    setBadDate(false);
    edit((svc) => svc.revert(id, m.key, s ? Date.parse(`${s}T00:00:00.000Z`) : undefined));
    setSince('');
  };
  const myRules = useMemo(() => m.reverts.filter((r) => r.by === me), [m.reverts, me]);
  return (
    <Card testID={`community-member-${m.name || shortKey(m.key)}`}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <Strong>{isMe ? `${name} (${t('community.member.you')})` : name}</Strong>
        <Text style={{ color: m.role === 'excluded' ? c.warning : c.textMuted, fontSize: 13, fontWeight: '600' }} maxFontSizeMultiplier={2} testID="community-member-role">
          {t(`community.member.${m.role}`)}
        </Text>
      </View>
      <Muted>
        {[t('community.member.counts', { count: m.total }), m.total > m.counted ? t('community.member.ignored', { count: m.total - m.counted }) : null, shortKey(m.key)].filter(Boolean).join(' · ')}
      </Muted>
      {m.reverts.map((r) => (
        <View key={r.id} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <Muted>
            {`${t('community.member.rule', { since: r.since ? t('community.member.ruleSince', { date: date(r.since) }) : t('community.member.ruleAll'), by: r.by === me ? t('community.member.you') : shortKey(r.by) })}${r.lifted ? ` ${t('community.member.ruleLifted')}` : ''}`}
          </Muted>
          {authority && !r.lifted && myRules.includes(r) && (
            <Button kind="secondary" label={t('community.member.restore')} onPress={() => edit((svc) => svc.restore(id, r.id))} testID="community-member-restore" />
          )}
        </View>
      ))}
      {canAct && (
        <View style={{ gap: 8 }}>
          {m.role !== 'excluded' && (
            <>
              <Field label={t('community.member.undoSince')} value={since} onChange={setSince} placeholder="2026-12-01" testID="community-member-since" />
              {badDate && <Banner tone="warning">{t('community.member.badDate')}</Banner>}
              <Muted>{t('community.member.undoHelp')}</Muted>
              <Button kind="secondary" label={t('community.member.undo')} onPress={undo} testID="community-member-undo" />
            </>
          )}
          {m.role === 'excluded' ? (
            <Button kind="secondary" label={t('community.member.readmit')} onPress={() => edit((svc) => svc.readmit(id, m.key))} testID="community-member-readmit" />
          ) : (
            <>
              <Muted>{t('community.member.excludeHelp')}</Muted>
              <Button kind="secondary" label={t('community.member.exclude')} onPress={() => edit((svc) => svc.exclude(id, m.key))} testID="community-member-exclude" />
            </>
          )}
          {creator && (m.role === 'member' || m.role === 'moderator') && (
            <Button
              kind="secondary"
              label={m.role === 'moderator' ? t('community.member.removeModerator') : t('community.member.makeModerator')}
              onPress={() => edit((svc) => svc.setModerator(id, m.key, m.role !== 'moderator'))}
              testID="community-member-moderator"
            />
          )}
        </View>
      )}
    </Card>
  );
}

function CommunityMapScreen() {
  const { t, locale } = useI18n();
  const c = useUiColors();
  const router = useRouter();
  const sync = useSync();
  const ctl = sync.controller();
  const { version } = useData();
  const params = useLocalSearchParams<{ id: string; p?: string; guest?: string }>();
  // Opened from What's new « À traiter » at a suggestion without an account: scrolled to it.
  const focusGuest = typeof params.guest === 'string' ? params.guest : undefined;
  const [guestY, setGuestY] = useState<number | null>(null);
  const id = typeof params.id === 'string' ? params.id : '';
  const maps = useCommunities();
  const info = maps.find((m) => m.id === id) ?? null;
  const svc = ctl?.communityService() ?? null;
  const storage = useStorageForSharing();
  const profile = useProfileName();
  const [pseudo, setPseudo] = useState<string | null>(null);
  const [request, setRequest] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [newLinkAsk, setNewLinkAsk] = useState(false);
  const [newLinkDone, setNewLinkDone] = useState(false);
  const [acceptText, setAcceptText] = useState('');
  const [acceptMsg, setAcceptMsg] = useState<string | null>(null);
  const [rename, setRename] = useState<string | null>(null);
  const [deleteAsk, setDeleteAsk] = useState(false);
  const [deleteName, setDeleteName] = useState('');
  const [deleteFailed, setDeleteFailed] = useState(false);

  const state = useMemo(() => {
    try {
      return svc && info ? svc.view(id) : null;
    } catch {
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svc, info, id, version, sync.snapshot]);
  const link = useMemo(() => {
    try {
      return svc && info ? communityLink(svc.linkOf(id)) : null;
    } catch {
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svc, info, id, version, newLinkDone]);
  // "Recent changes": from the map's merged feeds only (never my own places or my What's new).
  const recent = useMemo(() => {
    try {
      return svc && info ? svc.recent(id, 30) : [];
    } catch {
      return [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svc, info, id, version, sync.snapshot]);
  const { focusPlace } = useAppState();
  const identity = useIdentity();
  // Contributing needs the recovery kit saved first: without it, contributions are lost with the device.
  const kitPending = identity.state.kind === 'ready' && identity.state.kitPending;
  const places = useMemo(() => [...(state?.places.values() ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [state]);
  // Opened on one place ("Open the map" on a place card): that place unfolded.
  const [openPlace, setOpenPlace] = useState<string | null>(typeof params.p === 'string' ? params.p : null);
  const me = ctl?.owner() ?? '';
  const role = info?.role ?? 'subscriber';
  const authority = role === 'creator' || role === 'moderator';
  const name = info?.name || t('community.unnamed');

  if (!info || !svc) {
    return (
      <StorageScreen title={t('community.title')} testID="community-map-screen">
        <Muted>{t('community.none')}</Muted>
      </StorageScreen>
    );
  }
  const myRequest = () => {
    try {
      return request ?? (role === 'pending' && storage.connected ? communityLink(svc.joinRequestOf(id)) : null);
    } catch {
      return null;
    }
  };
  const shownRequest = myRequest();

  const join = async () => {
    if (!ctl || kitPending) return;
    if (!storage.ensure('community', `/community/${encodeURIComponent(id)}`)) return;
    setBusy(true);
    setFailed(false);
    try {
      setRequest(communityLink(await ctl.joinCommunity(id, (pseudo ?? profile).trim())));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const makeNewLink = async () => {
    if (!ctl) return;
    setBusy(true);
    setFailed(false);
    try {
      await ctl.newCommunityLink(id);
      setNewLinkAsk(false);
      setNewLinkDone(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  // "Delete the map" (creator only): the map's name typed, as for "Delete all my content".
  const deleteOk = deleteName.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase();
  const deleteMap = async () => {
    if (!ctl || !deleteOk) return;
    setBusy(true);
    setDeleteFailed(false);
    try {
      await ctl.deleteCommunity(id);
      router.replace('/community');
    } catch {
      setDeleteFailed(true);
      setBusy(false);
    }
  };
  const accept = async (value: string) => {
    if (!ctl) return;
    const f = communityFragmentOf(value);
    setAcceptMsg(null);
    if (!f) {
      setAcceptMsg(t('community.open.notMap'));
      return;
    }
    setBusy(true);
    try {
      const r = await ctl.acceptCommunityJoin(f);
      setAcceptMsg(t(r.already ? 'community.join.already' : 'community.join.accepted', { name }));
      setAcceptText('');
    } catch (e) {
      const code = (e as { code?: string }).code;
      setAcceptMsg(t(code === 'old-link' ? 'community.join.oldLink' : code === 'not-allowed' ? 'community.join.notAllowed' : code === 'self' ? 'community.join.self' : code === 'unknown-map' ? 'community.join.unknownMap' : 'community.join.failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <StorageScreen title={name} testID="community-map-screen" scrollY={focusGuest ? guestY : null}>
      <Muted testID="community-map-meta">{communityMeta(t, info)}</Muted>
      {info.gone && <Banner tone="warning" testID="community-map-gone">{t('community.gone')}</Banner>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {!info.hidden && (
          <Button
            label={t('community.screen.seeOnMap')}
            onPress={() => {
              setSelection(onlyFriend(id));
              router.replace('/');
            }}
            testID="community-map-show"
          />
        )}
        <Button kind="secondary" label={t('community.screen.refresh')} disabled={busy} onPress={() => void ctl?.refreshCommunity(id)} testID="community-map-refresh" />
      </View>
      {WRITER_ROLES.has(role) && !info.gone && <MyContribution mapId={id} places={state?.places ?? null} />}

      <Section title={t('community.screen.places', { count: places.length })}>
        <View testID="community-map-places">
          {places.length === 0 ? (
            <Muted>{t('community.screen.placesNone')}</Muted>
          ) : (
            places.map((pl) => {
              const comments = pl.reviews.filter((r) => r.comment || r.fav);
              const open = openPlace === pl.p;
              // Added while nobody admitted me yet: only my app shows it (dashed, like the public page's suggestions).
              const waiting = role === 'pending' && pl.created.by === me;
              return (
                <View
                  key={pl.p}
                  style={[{ paddingVertical: 6, gap: 4 }, waiting && { borderWidth: 1.5, borderStyle: 'dashed', borderColor: c.textMuted, borderRadius: 10, paddingHorizontal: 8 }]}
                  testID="community-map-place"
                >
                  <Pressable accessibilityRole="button" onPress={() => setOpenPlace(open ? null : pl.p)} testID={`community-map-place-${pl.p}`}>
                    <Text style={{ color: c.text, fontSize: 15, fontWeight: '600' }} maxFontSizeMultiplier={2}>
                      {pl.kind === 'zone' ? `◱ ${pl.name}` : pl.name}
                    </Text>
                    <Text style={{ color: c.textMuted, fontSize: 12 }} maxFontSizeMultiplier={2}>
                      {t('community.screen.comments', { count: pl.reviews.filter((r) => r.comment).length })}
                      {pl.status ? ` · ${t(`contrib.status.${pl.status}`)}` : ''}
                    </Text>
                    <FavCounts favs={pl.favs} testID="community-map-place-favs" />
                    {waiting && (
                      <Text style={{ color: c.textMuted, fontSize: 12, fontStyle: 'italic' }} maxFontSizeMultiplier={2} testID="community-map-place-pending">
                        {t('community.screen.pending')}
                      </Text>
                    )}
                  </Pressable>
                  {open && (
                    <View style={{ gap: 6, paddingLeft: 8 }}>
                      {comments.map((r) => (
                        <View key={`${r.member}/${r.guest ? r.name : ''}`} testID="community-map-review">
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            {r.fav ? <FavBubble fav={r.fav} /> : null}
                            <Text style={{ color: c.textMuted, fontSize: 12, fontWeight: '600' }} maxFontSizeMultiplier={2}>
                              {r.guest && !r.claimedBy ? t('viewer.guest.by', { name: r.name }) : r.name || t('community.member.noName')}
                            </Text>
                          </View>
                          {r.comment ? <CommentText text={r.comment} lang={r.lang} author={id} style={{ color: c.text, fontSize: 14 }} /> : null}
                        </View>
                      ))}
                      <CommunityPlaceDetails id={id} p={pl.p} />
                      {!info.hidden && (
                        <Button
                          kind="secondary"
                          label={t('community.screen.placeOnMap')}
                          onPress={() => {
                            const placeId = svc.placeIdOf(id, pl.p);
                            if (!placeId) return;
                            setSelection(onlyFriend(id));
                            focusPlace(placeId);
                            router.replace('/');
                          }}
                          testID="community-map-place-show"
                        />
                      )}
                    </View>
                  )}
                </View>
              );
            })
          )}
        </View>
      </Section>

      <Section title={t('community.screen.recent')}>
        <View testID="community-map-recent">
          {recent.length === 0 ? (
            <Muted>{t('community.screen.recentNone')}</Muted>
          ) : (
            recent.map((e) => (
              <Pressable
                key={e.opId}
                accessibilityRole="button"
                onPress={() => {
                  const placeId = svc.placeIdOf(id, e.p);
                  if (!placeId || info.hidden) return;
                  setSelection(onlyFriend(id));
                  focusPlace(placeId);
                  router.replace('/');
                }}
                style={{ paddingVertical: 6 }}
                testID={e.claimedBy && e.claimedBy === me ? 'community-map-recent-mine' : 'community-map-recent-entry'}
              >
                <Text style={{ color: c.text, fontSize: 14 }} maxFontSizeMultiplier={2}>
                  {(() => {
                    const line = `${e.place} · ${t(`community.history.${e.action}`, { name: e.guest && !e.claimedBy ? t('viewer.guest.by', { name: e.name }) : e.name || t('community.member.noName'), detail: e.detail ?? '' })}`;
                    // Sent without an account from this browser, then claimed by my account (guest.ts claims).
                    return e.claimedBy && e.claimedBy === me ? t('community.screen.claimed', { entry: line }) : line;
                  })()}
                </Text>
                <Text style={{ color: c.textMuted, fontSize: 12 }} maxFontSizeMultiplier={2}>
                  {new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(e.at))}
                </Text>
              </Pressable>
            ))
          )}
        </View>
      </Section>

      {link && !info.gone && (
        <Section title={t('community.screen.share')}>
          <Muted>{t('community.screen.shareLead')}</Muted>
          <QrCode value={link} label={t('community.screen.qrLabel')} testID="community-map-qr" />
          <LinkActions link={link} message={`${t('community.screen.sentence', { name })}\n${link}`} testID="community-map-link" />
          {role === 'creator' &&
            (newLinkAsk ? (
              <Card testID="community-map-newlink-ask">
                <Muted>{t('community.screen.newLinkHelp')}</Muted>
                <Button label={t('community.screen.newLinkConfirm')} disabled={busy} onPress={() => void makeNewLink()} testID="community-map-newlink-confirm" />
              </Card>
            ) : (
              <Button kind="secondary" label={t('community.screen.newLink')} onPress={() => setNewLinkAsk(true)} testID="community-map-newlink" />
            ))}
          {newLinkDone && <Banner testID="community-map-newlink-done">{t('community.screen.newLinkDone')}</Banner>}
        </Section>
      )}

      <Section title={t('community.screen.contribute')}>
        {role === 'subscriber' ? (
          <Card testID="community-map-contribute">
            <Muted>{t('community.screen.contributeLead')}</Muted>
            <StorageNeededIfMissing reason="community" returnTo={`/community/${encodeURIComponent(id)}`} />
            {kitPending && (
              <Card testID="community-map-kit">
                <Strong>{t('community.screen.kitTitle')}</Strong>
                <Muted>{t('community.screen.kitLead')}</Muted>
                <Button label={t('community.screen.kitSave')} onPress={() => router.push('/kit')} testID="community-map-kit-save" />
              </Card>
            )}
            <Field label={t('community.myPseudo')} value={pseudo ?? profile} onChange={setPseudo} help={t('community.pseudoHelp')} testID="community-map-pseudo" />
            <Button label={t('community.screen.join')} disabled={busy || kitPending || !(pseudo ?? profile).trim()} onPress={() => void join()} testID="community-map-join" />
          </Card>
        ) : (
          <Muted testID="community-map-contributing">{info.pseudo ? t('community.screen.contributing', { pseudo: info.pseudo }) : t(`community.role.${role}`)}</Muted>
        )}
        {shownRequest && (role === 'pending' || request) && (
          <Card testID="community-map-request">
            <Strong>{t('community.screen.request')}</Strong>
            <Muted>{t('community.screen.requestHelp')}</Muted>
            <QrCode value={shownRequest} label={t('community.screen.requestQr')} testID="community-map-request-qr" />
            <LinkActions link={shownRequest} message={`${t('community.screen.requestSentence', { name })}\n${shownRequest}`} testID="community-map-request-link" />
          </Card>
        )}
        {failed && <Banner tone="warning" testID="community-map-failed">{t('community.createFailed')}</Banner>}
      </Section>

      {authority && !info.gone && (
        <View onLayout={(e) => focusGuest && guestY === null && setGuestY(e.nativeEvent.layout.y)}>
          <GuestSuggestions
            mapId={id}
            {...(focusGuest && { focus: focusGuest })}
            creator={role === 'creator'}
            on={state?.guests.on ?? true}
            tags={state ? communityTagsByUse(state.places.values()) : []}
            hasDrop={(() => {
              const g = svc.local(id)?.guest;
              return g ? !!g.drop : null;
            })()}
          />
        </View>
      )}

      {authority && (
        <Section title={t('community.screen.acceptTitle')}>
          <Muted>{t('community.screen.acceptLead')}</Muted>
          <PasteField label={t('community.screen.acceptTitle')} value={acceptText} onChange={setAcceptText} onSubmit={() => void accept(acceptText)} action={t('community.screen.accept')} busy={busy} testID="community-map-accept" />
          {acceptMsg && <Banner testID="community-map-accept-result">{acceptMsg}</Banner>}
        </Section>
      )}

      <Section title={t('community.screen.people')}>
        {(state?.members ?? []).map((m) => (
          <MemberCard key={m.key} id={id} m={m} me={me} authority={authority} creator={role === 'creator'} />
        ))}
      </Section>

      {role === 'creator' && (
        <Section title={t('community.screen.rename')}>
          <Field label={t('community.name')} value={rename ?? name} onChange={setRename} testID="community-map-rename" />
          <Button
            kind="secondary"
            label={t('community.screen.rename')}
            disabled={!rename?.trim()}
            onPress={() => {
              ctl?.communityEdit((s) => s.rename(id, rename ?? ''));
              setRename(null);
            }}
            testID="community-map-rename-save"
          />
        </Section>
      )}

      {role === 'creator' && (
        <Section title={t('community.screen.delete')}>
          {deleteAsk ? (
            <Card testID="community-map-delete-ask">
              <Strong>{t('community.screen.deleteAsk', { name })}</Strong>
              <Field label={t('community.screen.deleteType')} value={deleteName} onChange={setDeleteName} placeholder={name} testID="community-map-delete-name" />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <Button kind="danger" label={t('community.screen.deleteConfirm')} disabled={busy || !deleteOk} onPress={() => void deleteMap()} testID="community-map-delete-confirm" />
                <Button
                  kind="secondary"
                  label={t('community.screen.deleteCancel')}
                  onPress={() => {
                    setDeleteAsk(false);
                    setDeleteName('');
                  }}
                  testID="community-map-delete-cancel"
                />
              </View>
              {deleteFailed && <Banner tone="warning" testID="community-map-delete-failed">{t('community.screen.deleteFailed')}</Banner>}
            </Card>
          ) : (
            <>
              <Muted>{t('community.screen.deleteHelp')}</Muted>
              <Button kind="danger" label={t('community.screen.delete')} onPress={() => setDeleteAsk(true)} testID="community-map-delete" />
            </>
          )}
        </Section>
      )}

      <Section title={info.hidden ? t('community.screen.resubscribe') : t('community.screen.unsubscribe')}>
        {info.hidden ? (
          <Button
            kind="secondary"
            label={t('community.screen.resubscribe')}
            onPress={() => link && void ctl?.subscribeCommunity(svc.linkOf(id))}
            testID="community-map-resubscribe"
          />
        ) : (
          <>
            <Muted>{t('community.screen.unsubscribeHelp')}</Muted>
            <Button kind="secondary" label={t('community.screen.unsubscribe')} onPress={() => ctl?.communityEdit((s) => s.unsubscribe(id))} testID="community-map-unsubscribe" />
          </>
        )}
      </Section>
    </StorageScreen>
  );
}

export default function CommunityMapRoute() {
  return (
    <DataGate>
      <CommunityMapScreen />
    </DataGate>
  );
}
