/**
 * Whether the map (and Settings › Advanced) may offer "Import from Mapstr, Google…" and the example
 * places: only for a genuinely new, empty account. An account that already has places elsewhere
 * (this device joined it: another device, the 12 words, a passkey or the copy kept in Nextcloud;
 * or my storage holds an index or a vault entry of another device of mine) never gets the offer,
 * and never gets example places. While its places may still be on their way (first sync pass not
 * finished), a neutral "Loading your places…" is shown instead.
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
}

export function emptyOffer(i: EmptyOfferInput): EmptyOffer {
  if (i.myPlaces > 0) return 'none';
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
