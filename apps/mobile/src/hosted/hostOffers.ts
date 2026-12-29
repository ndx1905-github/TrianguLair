/**
 * A space on my Nextcloud for friends I already have (« Offrir un espace sur mon Nextcloud »,
 * hosted/friendHost.ts for new friends): the host mints a hosted-guest invitation (30 days; a
 * hosted guest uses their credits, same rules) and publishes it next to their index, sealed to that
 * friend's sharing key (`offers/<name>.bin`, sync invite-inbox.ts), the channel the friend already
 * reads on every sync pass.
 *
 * The friend's side (HostOffersRunner, hosted/HostOffers.tsx):
 * - no storage: applied by itself (nothing to lose: the space becomes my storage, what is on this
 *   device is published there), the recovery kit reminder follows (GuestKitBanner), and What's new
 *   says « {name} vous héberge sur son Nextcloud »;
 * - a storage already: « À traiter » « {name} vous propose un espace sur son Nextcloud », Accept
 *   (the usual change of storage, copied and verified: app/storage/move.tsx) or Ignore (the space
 *   is given back). Never moved without consent.
 * Unused offers expire (30 days), which gives the credit back on the server.
 *
 * Pure parts here (tested); the store is this device's settings, the handled offers and my offers
 * follow my account (data/accountSettings.ts).
 */
import type { HostOffer, InviteHost } from '@triangulair/sync';

import { getSetting, setSetting } from '../data/deviceSettings';
import { addAccountMarks, hasAccountMark } from '../data/accountSettings';

export const OFFER_DAYS = 30;
const DAY_MS = 86_400_000;

// ------------------------------------------------------------------ host side

/** My offers, per friend (owner id): the space and when it expires. */
export type MyOffers = Record<string, { host: InviteHost; expires: number }>;
const MINE_KEY = 'host-offers-made';

function readJson<T>(key: string, fallback: T): T {
  try {
    const v = JSON.parse(getSetting(key) ?? 'null') as unknown;
    return v && typeof v === 'object' ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

export function myOffers(): MyOffers {
  return readJson<MyOffers>(MINE_KEY, {});
}

export function saveMyOffers(o: MyOffers): void {
  setSetting(MINE_KEY, JSON.stringify(o));
}

export const offerExpiry = (now: number): number => now + OFFER_DAYS * DAY_MS;

/** A live offer to this friend (not expired). */
export function hasLiveOffer(offers: MyOffers, owner: string, now: number): boolean {
  const o = offers[owner];
  return !!o && o.expires > now;
}

/** The friends « À tous mes amis sans stockage » offers a space to: no storage, no live offer, not me. */
export function friendsToHost(contacts: readonly { owner: string; checkable: boolean }[], offers: MyOffers, now: number): string[] {
  return contacts.filter((c) => !c.checkable && !hasLiveOffer(offers, c.owner, now)).map((c) => c.owner);
}

/** Offers to take down: expired, or whose friend now publishes (they took it, or moved elsewhere). */
export function staleOffers(offers: MyOffers, contacts: readonly { owner: string; checkable: boolean }[], now: number, sentToStorageless: Record<string, boolean>): string[] {
  const byOwner = new Map(contacts.map((c) => [c.owner, c] as const));
  return Object.keys(offers).filter((owner) => {
    const c = byOwner.get(owner);
    if (!c) return true; // no longer a friend
    if (offers[owner]!.expires <= now) return true;
    return !!sentToStorageless[owner] && c.checkable;
  });
}

/** The read address of a space on that server (`<server>/index.php/apps/triangulair/hosted/<id>/pub/`): my offer was taken. */
export function isHostedOn(server: string, location: string | undefined): boolean {
  if (!location) return false;
  const base = `${server.replace(/\/+$/, '')}/index.php/apps/triangulair/hosted/`;
  return location.startsWith(base) && /^[a-z0-9]{20}\/pub\/$/.test(location.slice(base.length));
}

/** Friends who took the space I offered (owner → that server), on this device: « Accepté » while they stay there. */
const ACCEPTED_KEY = 'host-offers-accepted';

export function acceptedOffers(): Record<string, string> {
  return readJson<Record<string, string>>(ACCEPTED_KEY, {});
}

export function markOfferAccepted(owner: string, server: string): void {
  setSetting(ACCEPTED_KEY, JSON.stringify({ ...acceptedOffers(), [owner]: server }));
}

/**
 * What a friend's page says of my offer: none (the button), « Offert » (waiting: they had no
 * storage, or they have one and choose), or « Accepté » (they took it: their read address is a
 * space on the server I offered).
 */
export function offerView(o: { owner: string; checkable: boolean; location?: string | undefined; offers: MyOffers; accepted: Record<string, string>; storageless: boolean; now: number }): 'none' | 'sent' | 'sentAsk' | 'accepted' {
  // Only an offer made while they had no storage (`storageless`), or one my app saw taken: a friend
  // who was already on my server (a hosted friend invitation) and gets another offer still chooses.
  const server = o.accepted[o.owner] ?? (o.storageless ? o.offers[o.owner]?.host.server : undefined);
  if (o.checkable && typeof server === 'string' && isHostedOn(server, o.location)) return 'accepted';
  if (hasLiveOffer(o.offers, o.owner, o.now)) return o.checkable ? 'sentAsk' : 'sent';
  return 'none';
}

// ------------------------------------------------------------------ friend side

/** Offers I handled (applied, accepted, ignored), by token: never asked again, on any of my devices (marks in my document). */
const HANDLED_MARK = 'o';
/** Offers waiting for my answer (I have a storage), by friend: this device's copy of what it read. */
const WAITING_KEY = 'host-offers-waiting';

export type WaitingOffers = Record<string, HostOffer>;

export function handledTokens(): Pick<readonly string[], 'includes'> {
  return { includes: (token: string) => hasAccountMark(HANDLED_MARK, token) };
}

export function markHandled(token: string): void {
  addAccountMarks(HANDLED_MARK, [token]);
}

export function waitingOffers(): WaitingOffers {
  return readJson<WaitingOffers>(WAITING_KEY, {});
}

export function saveWaiting(w: WaitingOffers): void {
  setSetting(WAITING_KEY, JSON.stringify(w));
  for (const l of [...waitingListeners]) l();
}

const waitingListeners = new Set<() => void>();
export function onWaitingChanged(l: () => void): () => void {
  waitingListeners.add(l);
  return () => {
    waitingListeners.delete(l);
  };
}

/**
 * What my app does with an offer it read: nothing (handled, expired); apply it (no storage, and not
 * already being hosted: nothing to lose); or ask (I have a storage).
 */
export function offerAction(o: { offer: HostOffer; handled: Pick<readonly string[], 'includes'>; hasStorage: boolean; now: number }): 'none' | 'apply' | 'ask' {
  if (o.handled.includes(o.offer.host.token) || o.offer.expires <= o.now) return 'none';
  return o.hasStorage ? 'ask' : 'apply';
}
