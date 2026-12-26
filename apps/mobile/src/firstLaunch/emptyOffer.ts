/**
 * Whether the map (and Settings › Advanced) may offer "Import from Mapstr, Google…" and the example
 * places: only for a genuinely new, empty account. An account that already has places elsewhere
 * (this device joined it: another device, the 12 words, a passkey or the copy kept in Nextcloud;
 * or my storage holds an index or a vault entry of another device of mine) never gets the offer,
 * and never gets example places. While its places may still be on their way (first sync pass not
 * finished), a neutral "Loading your places…" is shown instead.
 *
 * Someone who came in through an invitation (a friend's link, a hosted space, any join flow) never
 * gets it either: they already see their friend's places. And wherever it shows, "Later" puts it
 * away for good (Settings › Import and export stays).
 */
import { getSetting, setSetting } from '../data/deviceSettings';

/** The owner id of an identity this device joined (storeJoined), never set by a new identity. */
export const ACCOUNT_JOINED_KEY = 'account-joined';

/** Records that this device joined the identity `owner` (it was not created here). */
export function markJoined(owner: string): void {
  setSetting(ACCOUNT_JOINED_KEY, owner);
}

/** Whether this device joined the identity `owner` (a stale mark of another identity does not count). */
export function joinedAccount(owner: string | null | undefined): boolean {
  return !!owner && getSetting(ACCOUNT_JOINED_KEY) === owner;
}

/** The owner id of an identity that came in through an invitation (`pending` until it exists). */
export const ACCOUNT_INVITED_KEY = 'account-invited';
const PENDING = 'pending';

/** Records that this identity (or the one about to be created here) came in through an invitation. */
export function markInvited(owner?: string | null): void {
  setSetting(ACCOUNT_INVITED_KEY, owner || PENDING);
}

/** Whether `owner` came in through an invitation (a mark made just before it existed counts, and is bound to it). */
export function invitedAccount(owner: string | null | undefined): boolean {
  if (!owner) return false;
  const v = getSetting(ACCOUNT_INVITED_KEY);
  if (v === PENDING) {
    setSetting(ACCOUNT_INVITED_KEY, owner);
    return true;
  }
  return v === owner;
}

/** "Later" on the offer: put away for good for this identity. */
export const OFFER_DISMISSED_KEY = 'empty-offer-dismissed';
const dismissListeners = new Set<() => void>();

export function dismissEmptyOffer(owner: string | null | undefined): void {
  if (!owner) return;
  setSetting(OFFER_DISMISSED_KEY, owner);
  for (const l of [...dismissListeners]) l();
}

export function emptyOfferDismissed(owner: string | null | undefined): boolean {
  return !!owner && getSetting(OFFER_DISMISSED_KEY) === owner;
}

export function onEmptyOfferDismissed(l: () => void): () => void {
  dismissListeners.add(l);
  return () => {
    dismissListeners.delete(l);
  };
}

export type EmptyOffer = 'none' | 'loading' | 'offer';

export interface EmptyOfferInput {
  /** My places in the local document. */
  myPlaces: number;
  /** This device joined an existing identity (restored, paired, Nextcloud keys, passkey). */
  joined: boolean;
  /** My storage was seen holding data of another device of mine (index signed by it, or the vault). */
  accountExisting: boolean;
  /** A storage of mine is connected. */
  storageConnected: boolean;
  /** The first sync pass of this launch finished, failed, or cannot run now (offline, blocked). */
  firstPassDone: boolean;
  /** Came in through an invitation (a friend's link, a hosted space): never the offer. */
  invited?: boolean;
  /** "Later" was tapped: never again. */
  dismissed?: boolean;
}

export function emptyOffer(i: EmptyOfferInput): EmptyOffer {
  if (i.myPlaces > 0 || i.invited || i.dismissed) return 'none';
  const waiting = i.storageConnected && !i.firstPassDone;
  if (i.joined || i.accountExisting) return waiting ? 'loading' : 'none';
  return waiting ? 'loading' : 'offer';
}

/** The scheduler states where no pass will finish soon: stop waiting for one. */
export function passSettled(s: { lastPassAt: number | null; status: { state: string; failingSince: number | null; problem: unknown } } | null): boolean {
  if (!s) return false;
  if (s.lastPassAt !== null) return true;
  return s.status.state === 'offline' || s.status.state === 'blocked' || s.status.state === 'wiped' || s.status.failingSince !== null || !!s.status.problem;
}
