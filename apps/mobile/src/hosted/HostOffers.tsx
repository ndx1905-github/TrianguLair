/**
 * A space on my Nextcloud for friends I already have (hosted/hostOffers.ts):
 *
 * - `useFriendHost()`: can my storage host (hosted/friendHost.ts), with the credits left;
 * - `OfferSpaceButton` (a friend's page) and `OfferAllButton` (Friends, Invite someone on my
 *   server): « Offrir un espace sur mon Nextcloud », « À tous mes amis sans stockage »;
 * - `HostOffersRunner` (mounted once, renders nothing): reads what my friends offer me after the
 *   sync passes, applies it without a question when I have no storage (What's new says so; the kit
 *   reminder follows), keeps it for « À traiter » when I have one; on the host's side, takes down
 *   expired offers and those a friend took;
 * - `HostOfferTodos` (What's new › To handle): Accept (the usual move, verified) or Ignore.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Button } from '../components/ui';
import { useContacts } from '../contacts/ContactsProvider';
import { getSetting, setSetting } from '../data/deviceSettings';
import { useMaybeData } from '../data/DataProvider';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useIdentity } from '../identity/IdentityProvider';
import { useNextcloud } from '../nextcloud/state';
import { Muted } from '../storage/components';
import { useStorage } from '../storage/StorageProvider';
import { useMaybeSync } from '../sync/SyncProvider';
import { fetchHostState, fetchOfferStatus, friendHostTarget, mintHostedInvite, redeemHostedInvite, releaseHostedInvite, type HostState, type HostTarget } from './friendHost';
import { PENDING_KEY, pendingChanged } from './HostedStorage';
import {
  OFFER_DAYS,
  acceptedOffers,
  friendsToHost,
  handledTokens,
  isHostedOn,
  markHandled,
  markOfferAccepted,
  myOffers,
  offerAction,
  offerExpiry,
  offerView,
  onWaitingChanged,
  saveMyOffers,
  saveWaiting,
  staleOffers,
  waitingOffers,
  type WaitingOffers,
} from './hostOffers';

/** My storage's way to host, and what it allows now (null while asking, or when it cannot). */
export function useFriendHost(): { target: HostTarget | null; state: HostState | null; refresh: () => void } {
  const current = useStorage().state.current;
  const nc = useNextcloud();
  const loggedIn = !!nc.config?.user;
  const target = useMemo(() => friendHostTarget(current, { urls: nc.urls, loggedIn }), [current, nc.urls, loggedIn]);
  const [state, setState] = useState<HostState | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!target) return setState(null);
    let live = true;
    void fetchHostState(target).then((s) => live && setState(s));
    return () => {
      live = false;
    };
  }, [target, n]);
  return { target, state, refresh: () => setN((x) => x + 1) };
}

/** Mints a 30-day space and publishes it for `owner`; false when refused (credits, server). */
async function offerTo(ctl: NonNullable<ReturnType<NonNullable<ReturnType<typeof useMaybeSync>>['controller']>>, target: HostTarget, owner: string, checkable: boolean): Promise<boolean> {
  loadSent();
  const host = await mintHostedInvite(target, OFFER_DAYS);
  if (!host) return false;
  const now = Date.now();
  try {
    const old = myOffers()[owner];
    if (!(await ctl.putHostOffer(owner, { host, expires: offerExpiry(now) }))) throw new Error('not published');
    if (old) void releaseHostedInvite(old.host);
    saveMyOffers({ ...myOffers(), [owner]: { host, expires: offerExpiry(now) } });
    sentToStorageless[owner] = !checkable;
    saveSent();
    return true;
  } catch {
    void releaseHostedInvite(host);
    return false;
  }
}

/** Offers made to a friend who had no storage then (taken down once they publish). */
const SENT_KEY = 'host-offers-storageless';
let sentToStorageless: Record<string, boolean> = {};
function loadSent(): void {
  try {
    sentToStorageless = (JSON.parse(getSetting(SENT_KEY) ?? '{}') as Record<string, boolean>) ?? {};
  } catch {
    sentToStorageless = {};
  }
}
function saveSent(): void {
  setSetting(SENT_KEY, JSON.stringify(sentToStorageless));
}

export function OfferSpaceButton({ owner, checkable, location, name }: { owner: string; checkable: boolean; location?: string | undefined; name: string }) {
  const { t } = useI18n();
  const { target, state, refresh } = useFriendHost();
  const ctl = useMaybeSync()?.controller() ?? null;
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<'sent' | 'failed' | null>(null);
  // « Accepté » once they took it (their address is a space on my server, or my server said so).
  loadSent();
  const view = offerView({ owner, checkable, location, offers: myOffers(), accepted: acceptedOffers(), storageless: !!sentToStorageless[owner], now: Date.now() });
  const sent = result === 'sent' || view === 'sent' || view === 'sentAsk';
  if (view === 'accepted') return <Muted testID="offer-space-accepted">{t('hostOffer.accepted', { name })}</Muted>;
  // Only the host offers spaces to friends: a hosted guest's server is not theirs to offer.
  if (!target || target.kind === 'guest' || !state || !ctl || (!state.canHost && !sent)) return null;
  return (
    <View style={{ gap: 6 }} testID="offer-space">
      {!sent && (
        <Button
          kind="primary"
          label={t('hostOffer.offer')}
          disabled={busy}
          onPress={() => {
            setBusy(true);
            void offerTo(ctl, target, owner, checkable).then((ok) => {
              setBusy(false);
              setResult(ok ? 'sent' : 'failed');
              refresh();
            });
          }}
          testID="offer-space-button"
        />
      )}
      {sent && <Muted testID="offer-space-sent">{checkable ? t('hostOffer.sentAsk') : t('hostOffer.sent')}</Muted>}
      {result === 'failed' && <Muted testID="offer-space-failed">{t('hostOffer.failed')}</Muted>}
    </View>
  );
}

export function OfferAllButton() {
  const { t } = useI18n();
  const svc = useContacts();
  const { target, state, refresh } = useFriendHost();
  const ctl = useMaybeSync()?.controller() ?? null;
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ sent: number; left: number } | null>(null);
  const contacts = svc?.contacts() ?? [];
  const todo = friendsToHost(contacts, myOffers(), Date.now());
  if (!target || target.kind === 'guest' || !state?.canHost || !ctl || (todo.length === 0 && !done)) return null;
  return (
    <View style={{ gap: 6 }} testID="offer-all">
      {todo.length > 0 && (
        <Button
          kind="primary"
          label={t('hostOffer.all', { count: todo.length })}
          disabled={busy}
          onPress={() => {
            setBusy(true);
            void (async () => {
              let sent = 0;
              for (const owner of todo) if (await offerTo(ctl, target, owner, false)) sent++;
              setDone({ sent, left: todo.length - sent });
              setBusy(false);
              refresh();
            })();
          }}
          testID="offer-all-button"
        />
      )}
      {done && <Muted testID="offer-all-done">{done.left > 0 ? t('hostOffer.allPartial', { sent: done.sent, left: done.left }) : t('hostOffer.allDone', { count: done.sent })}</Muted>}
    </View>
  );
}

const EVERY_MS = 5 * 60_000;
/** The friend whose offered space was applied, until What's new says so. */
const APPLIED_KEY = 'host-offer-applied';
const APPLIED_KEEP_MS = 30 * 60_000;

function readApplied(): { owner?: unknown; at?: unknown } | null {
  try {
    return JSON.parse(getSetting(APPLIED_KEY) || 'null') as { owner?: unknown; at?: unknown } | null;
  } catch {
    return null;
  }
}

export function HostOffersRunner() {
  const sync = useMaybeSync();
  const nc = useNextcloud();
  const svc = useContacts();
  const identity = useIdentity();
  const storage = useStorage();
  const busy = useRef(false);
  const last = useRef(0);
  const snapshot = sync?.snapshot ?? null;
  const ready = identity.state.kind === 'ready' && !!identity.state.record.primary && storage.loaded && !!svc;
  // What's new says it once the space is my storage (written after the switch: the switch makes a
  // new sync engine, and a pass running meanwhile must not write over it).
  const cur = storage.state.current;
  useEffect(() => {
    const ctl = sync?.controller();
    const applied = readApplied();
    const owner = typeof applied?.owner === 'string' ? applied.owner : null;
    if (!ctl || !owner || cur?.kind !== 'hosted') return;
    // Written again (once) while it may not be saved yet: the switch replaces the sync engine, and
    // the app may close before its state is written. Forgotten after a while.
    if (Date.now() - Number(applied?.at ?? 0) > APPLIED_KEEP_MS) setSetting(APPLIED_KEY, '');
    else if (!ctl.whatsNew.friendEntries().some((e) => e.kind === 'hostedBy' && e.owner === owner)) ctl.noteHostedBy(owner);
  }, [sync, cur, snapshot]);
  useEffect(() => {
    const ctl = sync?.controller();
    if (!ready || !ctl || busy.current || !snapshot?.lastPassAt || Date.now() - last.current < EVERY_MS) return;
    busy.current = true;
    last.current = Date.now();
    void (async () => {
      try {
        const now = Date.now();
        // Host's side: offers expired, or taken (the friend without storage now publishes).
        loadSent();
        const mine = myOffers();
        // Taken: my server knows it before my friend's note arrives (an older app, a note not yet
        // read): their address there, verified for their key, is adopted; « Accepté » then.
        const target = friendHostTarget(storage.state.current, { urls: nc.urls, loggedIn: !!nc.config?.user });
        for (const [owner, o] of Object.entries(mine)) {
          const c = svc!.contact(owner);
          if (!c) continue;
          if (c.checkable) {
            if (sentToStorageless[owner] && isHostedOn(o.host.server, c.location)) markOfferAccepted(owner, o.host.server);
            continue;
          }
          if (!target || o.expires <= now) continue;
          const st = await fetchOfferStatus(target, o.host.token);
          if (st?.state === 'redeemed' && (await ctl.adoptFriendAddress(owner, st.readUrl).catch(() => false))) markOfferAccepted(owner, o.host.server);
        }
        const stale = staleOffers(mine, svc!.contacts(), now, sentToStorageless);
        for (const owner of stale) {
          await ctl.removeHostOffer(owner);
          delete mine[owner];
          delete sentToStorageless[owner];
        }
        if (stale.length) {
          saveMyOffers(mine);
          saveSent();
        }
        // Friend's side.
        const handled = handledTokens();
        const waiting: WaitingOffers = {};
        for (const { owner, offer } of await ctl.readHostOffers()) {
          const hasStorage = !!storage.state.current || !!storage.state.pendingMove;
          const action = offerAction({ offer, handled, hasStorage, now });
          if (action === 'ask') waiting[owner] = offer;
          if (action !== 'apply') continue;
          markHandled(offer.host.token);
          try {
            const config = await redeemHostedInvite(offer.host, identity.state.kind === 'ready' ? identity.state.profile.name : '');
            await identity.secrets?.set(PENDING_KEY, JSON.stringify(config));
            setSetting(APPLIED_KEY, JSON.stringify({ owner, at: Date.now() }));
            pendingChanged();
          } catch (e) {
            console.warn('Offered space not applied', e);
          }
          break; // one storage
        }
        saveWaiting(waiting);
      } catch (e) {
        console.warn('Offered spaces not read', e);
      } finally {
        busy.current = false;
      }
    })();
  }, [ready, sync, snapshot, svc, storage, identity, nc]);
  return null;
}

export function useWaitingOffers(): WaitingOffers {
  const [w, setW] = useState(waitingOffers);
  useEffect(() => onWaitingChanged(() => setW(waitingOffers())), []);
  const now = Date.now();
  const handled = handledTokens();
  return Object.fromEntries(Object.entries(w).filter(([, o]) => o.expires > now && !handled.includes(o.host.token)));
}

export function HostOfferTodos() {
  const { t } = useI18n();
  const c = useUiColors();
  const router = useRouter();
  const storage = useStorage();
  const data = useMaybeData();
  const waiting = useWaitingOffers();
  const { state } = useIdentity();
  const myName = state.kind === 'ready' ? state.profile.name : '';
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const nameOf = (owner: string) => data?.repo.getPerson(owner)?.displayName || t('card.aFriend');
  const drop = (owner: string) => {
    const w = waitingOffers();
    delete w[owner];
    saveWaiting(w);
  };
  return (
    <>
      {Object.entries(waiting).map(([owner, offer]) => (
        <View key={owner} style={{ gap: 6 }} testID="whatsnew-host-offer">
          <Text style={{ color: c.text, fontSize: 15, fontWeight: '600' }} maxFontSizeMultiplier={2}>
            {t('hostOffer.todo', { name: nameOf(owner) })}
          </Text>
          <Muted>{t('hostOffer.todoHelp')}</Muted>
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <Button
              label={t('hostOffer.accept')}
              disabled={busy !== null}
              onPress={() => {
                setBusy(owner);
                setFailed(null);
                void redeemHostedInvite(offer.host, myName).then(
                  (config) => {
                    markHandled(offer.host.token);
                    drop(owner);
                    setBusy(null);
                    // The usual change of storage: everything copied, verified, then switched.
                    storage.setDraft(config);
                    router.push('/storage/move');
                  },
                  () => {
                    setBusy(null);
                    setFailed(owner);
                  },
                );
              }}
              testID="whatsnew-host-offer-accept"
            />
            <Button
              kind="secondary"
              label={t('hostOffer.ignore')}
              disabled={busy !== null}
              onPress={() => {
                markHandled(offer.host.token);
                drop(owner);
                void releaseHostedInvite(offer.host);
              }}
              testID="whatsnew-host-offer-ignore"
            />
          </View>
          {failed === owner && <Muted testID="whatsnew-host-offer-failed">{t('hostOffer.acceptFailed')}</Muted>}
        </View>
      ))}
    </>
  );
}
