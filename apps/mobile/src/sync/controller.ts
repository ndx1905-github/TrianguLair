/**
 * The app's sync glue (T-210), without React: builds the `SyncEngine` from my identity's keys, the
 * storage settings (`StorageAccess`) and the local data store; runs it from a `SyncScheduler`
 * (launch, foreground, edits, pull to refresh, a last pass when the app goes to the background,
 * nothing after that); implements the storage screens' `StorageMoveHooks` (publish at the new
 * storage and leave the signed redirect at the old ones) and `republishPending`; records What's
 * new; and carries the remote wipe to the app's hooks (secrets, then the database).
 *
 * It also hands the invitation and contacts screens (T-208/T-209) a `SyncPort` over this same
 * engine (`port()`, registered by the SyncProvider): their publications and reads run inside the
 * controller's lock, so exactly one engine publishes from this database. At every pass, a friend
 * whose invitation link I answered is read with that invitation key too (`friendKeys`), until they
 * accept my answer.
 *
 * `SyncProvider.tsx` is the React side (AppState, network status, screens). Unit-tested with
 * in-memory storages (`sync.test.ts`).
 */
import {
  canonicalize,
  cancelAllInvitations,
  emptyVault,
  fromB64Url,
  openVault,
  packHash,
  parseKey,
  ready,
  toB64Url,
  verifyIndex,
  FormatError,
  RollbackError,
  SignatureError,
  type DeviceCert,
  type DeviceSigner,
  type KeyPair,
  type SharingCert,
  type SharingKey,
  type SignedIndex,
  type VaultRecords,
} from '@triangulair/crypto';
import type { DataStore } from '@triangulair/data';
import { HttpsReadOnlyAdapter, type StorageAdapter } from '@triangulair/storage';
import {
  ContactBook,
  DEVICES_KEY,
  SyncEngine,
  SyncScheduler,
  VAULT_PATH,
  keyPath,
  type DeviceEntry,
  type SharePolicy,
  type SpaceUsed,
  type SyncProblem,
  type SyncReason,
  type SyncReport,
  type SyncStateStore,
  type SyncStatus,
  type FriendReport,
  type Timers,
  type FollowedListInfo,
  type ListDef,
  type TrSuggestion,
  type ListPreview,
  type ListReport,
  heldPublicPlaces,
  clearInviteDrop,
  dropInviteFile,
  inviteDropPath,
  inviteHostPath,
  preAnswerPath,
  hostOfferPath,
  openHostOffer,
  sealHostOffer,
  type HostOffer,
  inviteDropsOf,
  readInviteInbox,
  sealInviteDrop,
  withInviteDrop,
  inboxKeyPair,
  listsReady,
  newLinkId,
  newPersonalSecret,
  parseSuggestionLinkFragment,
  personalLinkFragment,
  type PersonalLinkInfo,
  type ReceivedSuggestion,
  type Suggestion,
  listLinkFragment,
  listSecretOf,
  readOwnItems,
  newListKey,
  publicListUrl,
  SqliteMediaCache,
  type MediaCache,
  type Photos,
  type Communities,
  type CommunityInfo,
  type CommunityPreview,
  type CommunityReport,
  type TranslateShare,
  newGuestInbox,
  communityReady,
  type GuestJoin,
  type GuestPending,
  type GuestDetails,
  NOTIFY_DROPS_PREF,
  PING_DROP_LABEL,
  inboxPrefix,
  newInboxFile,
  parseNotifyDrops,
  pingDecision,
  type NotifyDropEntry,
  type PingState,
  ADDRESS_DROPS_PREF,
  AddressNoteError,
  addressNoteMark,
  addressRequestPath,
  checkAddressNote,
  dropAddressNote,
  openAddressRequest,
  parseAddressDrops,
  planAddressDrops,
  readAddressInbox,
  sealAddressNote,
  sealAddressRequest,
  type AddressDropEntry,
} from '@triangulair/sync';
import { MB, cacheCapMb } from '../photos/model';

import { engineSyncPort, fetchVerifiedIndex, type SyncPort } from '../contacts/port';
import { slotFiles } from '../devices/channel';
import { JOURNAL_KEY, addEntry, diffSaves, markReverted, ownSaves, revertChange, type JournalEntry, type SaveMap } from '../devices/journal';
import { MAX_CONTACT_NAME, VALUE_CONTACT_NAMES, VALUE_FRIENDS_REACH, VALUE_PREVIOUS_SHARING_KEYS, VALUE_PROFILE, VALUE_RECEIVED_INVITATIONS, VALUE_STORAGE } from '../devices/sessions';
import { parseReceived, receivedKeysFor, type ReceivedInvitation } from '../contacts/local';
import { asNextcloud, parseConfig, sameWriteTarget, type StorageConfig } from '../storage/config';
import { keepNextcloudFields } from '../storage/nextcloudDetect';
import { isSessionConfig } from '../nextcloud/storage';
import type { OpenInvitationSummary, StorageAccess, StorageMoveHooks } from '../storage/interfaces';
import type { SyncKeys } from './keys';
import { confirmInFilter } from '../lists/sharing';
import { checkDropHealth, makeDrop, makeDropResult, removeDrop, type DropProblem, type DropResult } from '../lists/drops';
import { invitationsLogLine, logLine } from './problems';
import { uploadToDrop } from '../contacts/dropUpload';
import { NOTIFY_FRIENDS_SETTING, parseChoices, planDrops, storageTakesPings } from '../notify/friendNotify';
import { storeMarks, WhatsNewLog } from './whatsNew';
import { BLOCKED_STATE, BLOCKED_VALUE, REPORTED_STATE, parseBlocked, parseReported, withBlocked, withoutBlocked, type BlockedPerson, type ReportedList } from '../privacy/blocked';
import { deleteAllContent, type DeleteAllSummary, type DeleteStep } from '../privacy/deleteAll';

const INDEX = 'index.json';
/** How often sync passes read my guest inboxes (suggestions without an account, join requests), and how soon after the app comes back to the foreground. */
export const GUEST_READ_MS = 3 * 60_000;
export const GUEST_FOCUS_MS = 20_000;

/** Delays before making my guest inbox's drop again after failures in a row (then the last one). */
const GUEST_DROP_BACKOFF = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3600_000, 6 * 3600_000];
/** How often a working drop is checked (share there, expiry, upload test). */
const GUEST_DROP_CHECK_MS = 12 * 3600_000;
/** The map screen's own requests (each opening, "Retry"): at most one in this time. */
const GUEST_DROP_FORCE_MS = 5_000;
/** An upload test that passed is not repeated before this (the share's own check still runs at each opening). */
const GUEST_DROP_PROBE_MS = 24 * 3600_000;

/**
 * Where my guest inbox's drop stands (community/GuestSuggestions.tsx): ready (with what the server
 * imposed), none or not working (why: lists/drops.ts `DropProblem`), or not checked (no answer).
 */
export type GuestDropStatus =
  /** `expires`: the expiry a Nextcloud enforces on public links (renewed by my app). */
  | { state: 'ready'; passwordEnforced?: boolean; expires?: string }
  | { state: 'none'; problem: DropProblem }
  | { state: 'unchecked'; problem: DropProblem };
const INDEX_MAX = 4 * 1024 * 1024;
const LOG_KEY = 'app:log';
const LOG_MAX = 80;
const OWN_OK_KEY = 'app:own-ok';
/** My storage was seen holding data of another device of mine: an existing account (never the empty-account offer). */
const ACCOUNT_EXISTING_KEY = 'app:account-existing';
/** When I chose to keep the places of a friend whose storage no longer answers (spec "Error cases"). */
const keptKey = (owner: string) => `app:friend-kept:${owner}`;
const SLOTS_KEY = 'app:transfer-slots';
const WRITTEN_KEY = 'app:vault-written';
const RECOVERY_KEY = 'app:recovery-copy';
const SELF_KEY = 'app:device-listed';
/** Something signed into my vault copy that no successful publication has carried yet. */
const PING_DROP_FAILED = 'notify:drop-failed';
const PING_STATE = 'notify:ping:';
/** A friend without storage gets one (sync address-notes.ts): when a drop could not be made, and my notes sent, by friend. */
const ADDRESS_DROP_FAILED = 'address:drop-failed';
const ADDRESS_SENT = 'address:sent:';
/** Friends I answered without storage whose « they see my places » was turned on when I got one (once each). */
const ADDRESS_SHARED = 'address:shared:';
/** My friends' requests are looked for at most this often (and once after each start or change of my certificate). */
const ADDRESS_SCAN_MS = 15 * 60_000;
const UNPUBLISHED_KEY = 'app:vault-unpublished';
/** The sync package's own key for my vault records (SyncEngine BOOK_KEY), reset by an identity change. */
const BOOK_KEY = 'vault:records';

export interface ControllerDeps {
  store: DataStore;
  state: SyncStateStore;
  /** Fresh from the secret store (after a rotation, the new sharing key). */
  loadKeys(): Promise<SyncKeys>;
  /** The engine adopted a new sharing key (rotation made on another device): store it. */
  saveKeys(k: { sharing: SharingKey; previousSharingKeys: SyncKeys['previousSharingKeys']; previousVaultKeys: SyncKeys['previousVaultKeys'] }): Promise<void>;
  access: StorageAccess;
  /** A friend's read address → adapter (default: anonymous HTTPS). */
  readAdapter?: (location: string) => StorageAdapter;
  /** Remote wipe: the keys in the system vault, then the database (and its file). */
  wipe: { secrets(): Promise<void>; data(): Promise<void> };
  /** Data changed outside the screens' edits (friends' cache, my other devices): redraw. */
  onData(): void;
  /** Status, friends or What's new changed. */
  onChange(): void;
  /** My first name, for the public lists file. */
  author?(): string | undefined;
  /** Name the owner gave an invitation (T-208), for "Your pending invitations were cancelled". */
  invitationName?(id: string): string | undefined;
  /** Name I gave a contact (T-208, kept on this device), for their person row when it has none. */
  contactName?(owner: string): string | undefined;
  /** A contact name found in my vault value, for a contact this device has no name for (contacts service). */
  adoptContactName?(owner: string, name: string): void;
  /**
   * Extra keys per friend, loaded before every pass (T-208: the invitation keys of links I
   * answered, `invitations-received`, until my answer is accepted).
   */
  friendKeys?(): Promise<(owner: string) => KeyPair[]>;
  /**
   * The invitation links this device answered (`invitations-received`, unexpired): kept in my vault
   * (`VALUE_RECEIVED_INVITATIONS`) for my other devices, whose passes read with them too.
   */
  receivedInvitations?(): Promise<ReceivedInvitation[]>;
  /** A new engine was built (launch, storage change, move): the contacts screens' port changes too. */
  onEngine?(): void;
  /** This device as listed in Settings › Devices (T-206): its name, when it was added, whether it keeps the master key. */
  device?(): { name: string; added: number; primary: boolean };
  /**
   * My current sharing key `sharing` sealed with the phrase-derived key (b64url TLSK mode 2), kept at
   * keys/<owner>.bin for a restore; null when this device cannot make one without the 12 words
   * (`identity/recovery.ts`: never a copy of an older key).
   */
  recoveryCopy?(sharing: SharingKey): Promise<string | null>;
  /**
   * The vault holds newer settings for my current storage (same read address: the credentials were
   * changed on another device after a declaration of loss). The app stores them and rebuilds.
   */
  onStorageValue?(config: unknown): Promise<void>;
  timers?: Timers;
  now?: () => number;
  intervalMs?: number;
  debounceMs?: number;
}

export interface FriendLine {
  owner: string;
  name: string;
  follow: boolean;
  share: SharePolicy;
  verified: boolean;
  lastSuccess: number | null;
  problem: SyncProblem | null;
  /** Their places in my cache. */
  places: number;
  /** When I chose to keep their places although their storage no longer answers (null: never). */
  keptAt: number | null;
  /** Of the packs their index lists, how many my keys open (null before a first read; reader.ts `access`). */
  access: { packs: number; readable: number } | null;
  /**
   * Another device of mine opens their places (vault value `friends-reach`): its name ('' when it
   * has none), or null. Said when none of their places opens on this device.
   */
  elsewhere: string | null;
}

export interface ControllerSnapshot {
  status: SyncStatus;
  /** A storage of mine where this device publishes (false: local only, or HTTPS-only mode). */
  publishes: boolean;
  /** The engine is built. */
  ready: boolean;
  wiped: boolean;
  friends: FriendLine[];
  unseen: number;
  /** My own What's new entries (places that may no longer exist): the button stays without friends. */
  ownNews: number;
  lastPassAt: number | null;
  /** Last pass where my storage worked (kept across launches; the scheduler's own value is per session). */
  lastOwnSuccess: number | null;
  /** My storage holds an index signed by another device of mine, or the vault lists one (firstLaunch/emptyOffer.ts). */
  accountExisting: boolean;
  /**
   * "Restore with the 12 words" would not find my current key: no phrase copy on this device, and
   * only the 12 words can make one (devices review F-05; Settings › Devices asks for them).
   */
  recoveryCopyMissing: boolean;
}

export interface AddContactInput {
  /** Their certified read address (index.json right under it). */
  location: string;
  /** Their owner id, when known (the invitation or return link carries it). */
  owner?: string;
  name?: string;
  /** "I see their places". */
  follow: boolean;
  /** "They see my places". */
  share: SharePolicy;
  verified?: boolean;
}

/** The storage at `to` holds an index of someone else: never overwrite it. */
export class ForeignIndexError extends Error {
  constructor() {
    super('the storage already holds the index of another identity');
    this.name = 'ForeignIndexError';
  }
}

/** The contact names of the vault value (`VALUE_CONTACT_NAMES`), read defensively: strings only, bounded. */
export function vaultContactNames(engine: Pick<SyncEngine, 'value'>): Record<string, string> {
  const v = engine.value<unknown>(VALUE_CONTACT_NAMES)?.value;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, string> = {};
  for (const [owner, name] of Object.entries(v as Record<string, unknown>)) {
    if (typeof name === 'string' && name.trim() && owner.startsWith('ed25519:')) out[owner] = name.trim().slice(0, MAX_CONTACT_NAME);
  }
  return out;
}

/** Earlier sharing key pairs kept in my vault, at most this many (`VALUE_PREVIOUS_SHARING_KEYS`). */
const MAX_PREVIOUS_KEYS = 8;

/** My earlier sharing key pairs of my vault value (`VALUE_PREVIOUS_SHARING_KEYS`), read defensively. */
export function vaultPreviousKeys(engine: Pick<SyncEngine, 'value'>): KeyPair[] {
  const v = engine.value<unknown>(VALUE_PREVIOUS_SHARING_KEYS)?.value;
  if (!Array.isArray(v)) return [];
  const out: KeyPair[] = [];
  for (const x of v.slice(0, MAX_PREVIOUS_KEYS)) {
    if (typeof x !== 'object' || x === null) continue;
    const { pk, sk } = x as Record<string, unknown>;
    if (typeof pk !== 'string' || typeof sk !== 'string') continue;
    try {
      out.push({ publicKey: fromB64Url(pk, 'pk', 32), secretKey: fromB64Url(sk, 'sk', 32) });
    } catch {
      // Damaged: left out.
    }
  }
  return out;
}

export interface FriendsReach {
  /** Friends whose places this device opens. */
  seen: string[];
  /** Friends whose index lists packs none of this device's keys opens. */
  missing: string[];
}

/** My devices' friends reach (`VALUE_FRIENDS_REACH`: device id → owners), read defensively. */
export function vaultFriendsReach(engine: Pick<SyncEngine, 'value'>): Record<string, FriendsReach> {
  const v = engine.value<unknown>(VALUE_FRIENDS_REACH)?.value;
  const out: Record<string, FriendsReach> = {};
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return out;
  const owners = (x: unknown) => (Array.isArray(x) ? x.filter((o): o is string => typeof o === 'string' && o.startsWith('ed25519:') && o.length <= 128).slice(0, 2000) : []);
  for (const [device, r] of Object.entries(v as Record<string, unknown>).slice(0, 64)) {
    if (typeof r !== 'object' || r === null) continue;
    const o = r as Record<string, unknown>;
    out[device] = { seen: owners(o['seen']), missing: owners(o['missing']) };
  }
  return out;
}

/** The answered invitation links of my vault value (`VALUE_RECEIVED_INVITATIONS`), read defensively, unexpired. */
export function vaultReceivedInvitations(engine: Pick<SyncEngine, 'value'>, now: number): ReceivedInvitation[] {
  const v = engine.value<unknown>(VALUE_RECEIVED_INVITATIONS)?.value;
  return Array.isArray(v) ? parseReceived(JSON.stringify(v.slice(0, 200)), now).filter((r) => r.link.length <= 4096 && r.owner.startsWith('ed25519:')) : [];
}

/**
 * A failed publication in a few words, with what the server answered when it did: "unreachable,
 * HTTP 500" or "unreachable, HTTP 503 busy" (hosted storage: its reason), not a bare "unreachable".
 */
export function problemText(p: { kind: string; detail?: string }): string {
  const m = /HTTP (\d{3})(?: \(([A-Za-z]{1,40})\))?/.exec(p.detail ?? '');
  return m ? `${p.kind}, HTTP ${m[1]}${m[2] ? ` ${m[2]}` : ''}` : p.kind;
}

export class SyncController implements StorageMoveHooks {
  readonly whatsNew: WhatsNewLog;
  readonly scheduler: SyncScheduler;
  private engine: SyncEngine | null = null;
  private building: Promise<SyncEngine> | null = null;
  private lock: Promise<unknown> = Promise.resolve();
  private online = true;
  private wiped = false;
  /** An identity change is under way: this controller (old identity) no longer runs. */
  private moving = false;
  private lastPassAt: number | null = null;
  /** No phrase copy of my current key could be written (only the 12 words can make it). */
  private copyMissing = false;
  /** This identity came from a move (F-08): the old identity's index is replaced before publishing. */
  private movedFrom: string | null = null;
  private readonly friendProblems = new Map<string, SyncProblem | null>();
  private keysFor: (owner: string) => KeyPair[] = () => [];
  private portCache: { engine: SyncEngine; port: SyncPort } | null = null;
  /** The keys each engine was built with (the port signs with this device and states my certificate). */
  private readonly built = new WeakMap<SyncEngine, { sharing: SharingKey; device: DeviceSigner }>();

  /** Local copies of photos (my photos and the friends' cache), in the same database (T-111b). */
  readonly media: MediaCache;

  constructor(private readonly d: ControllerDeps) {
    // Read, handled and ignored follow my account (marks in my document, sync/whatsNew.ts).
    this.whatsNew = new WhatsNewLog(d.state, storeMarks(d.store), () => d.store.closureAnswers());
    try {
      this.whatsNew.migrateMarks(Date.now());
    } catch (e) {
      console.warn("What's new marks not migrated", e);
    }
    this.media = new SqliteMediaCache(d.store.repo.db);
    this.scheduler = new SyncScheduler({
      run: (reason, opts) => this.pass(reason, opts),
      onStatus: () => d.onChange(),
      onError: (e) => console.error('[sync] the sync pass failed', e),
      ...(d.timers && { timers: d.timers }),
      ...(d.intervalMs !== undefined && { intervalMs: d.intervalMs }),
      ...(d.debounceMs !== undefined && { debounceMs: d.debounceMs }),
    });
  }

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  /** Runs `fn` alone: passes, rebuilds, moves and contact changes never overlap. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.lock.then(fn, fn);
    this.lock = run.catch(() => {});
    return run;
  }

  // ------------------------------------------------------------------ engine

  private readAdapter(location: string): StorageAdapter {
    return this.d.readAdapter ? this.d.readAdapter(location) : new HttpsReadOnlyAdapter({ baseUrl: location });
  }

  /** `storage`: undefined = the current storage of the settings; null = none. */
  private async build(storage?: StorageAdapter | null): Promise<SyncEngine> {
    await ready();
    const k = await this.d.loadKeys();
    if (k.move) this.migrateMovedBook(k.sharing.cert.owner, k.move);
    this.movedFrom = k.move?.from ?? null;
    const cfg = this.d.access.config();
    const mine = storage !== undefined ? storage : cfg && cfg.kind !== 'https' ? this.d.access.writeAdapter() : null;
    // My storage is used only once its read address is certified (connect / move issue the certificate).
    const write = mine && k.sharing.cert.location ? mine : null;
    const author = this.d.author?.();
    const engine: SyncEngine = new SyncEngine({
      store: this.d.store,
      state: this.d.state,
      sharing: k.sharing,
      previousSharingKeys: k.previousSharingKeys,
      previousVaultKeys: k.previousVaultKeys,
      device: k.device,
      // Keys go to a device once it signed its own entry (approved devices are listed at once, F-04).
      deliverKeysTo: (d) => d.connected,
      ...(write && { storage: write }),
      readAdapter: (loc) => this.readAdapter(loc),
      online: () => this.online,
      // This device's invitation keys, and what my other devices put in the vault (read before my friends in a pass).
      friendKeys: (owner) => this.friendKeysOf(engine, owner),
      media: this.media,
      friendsCacheBytes: cacheCapMb() * MB,
      // A storage hosted by a friend's Nextcloud takes no photos: they stay on this device (src/hosted).
      ...(cfg?.kind === 'hosted' && { localPhotos: true }),
      ...(author && { author }),
      ...(k.move && { move: k.move }),
      onSharingKey: (nk) => {
        void this.d
          .saveKeys({ sharing: nk, previousSharingKeys: engine.own?.previousKeys ?? [], previousVaultKeys: engine.own?.previousVaultKeys ?? [] })
          .catch((e: unknown) => console.warn('Could not store the new sharing key', e));
      },
      wipe: { secrets: () => this.d.wipe.secrets(), data: () => this.d.wipe.data() },
    });
    this.built.set(engine, { sharing: k.sharing, device: k.device });
    return engine;
  }

  private setEngine(e: SyncEngine): void {
    const changed = this.engine !== e;
    this.engine = e;
    if (changed) this.d.onEngine?.();
  }

  /**
   * The extra keys a friend is read with: the invitation keys of links this device answered, those my
   * other devices answered (vault), and my earlier sharing keys from the vault that this engine does
   * not hold (a device added after a key change got only the current one), without duplicates.
   */
  private friendKeysOf(engine: SyncEngine, owner: string, also: readonly KeyPair[] = []): KeyPair[] {
    const now = this.now();
    const seen = new Set(engine.keys().map((k) => toB64Url(k.publicKey)));
    const out: KeyPair[] = [];
    for (const k of [...also, ...this.keysFor(owner), ...receivedKeysFor(vaultReceivedInvitations(engine, now), owner, now), ...vaultPreviousKeys(engine)]) {
      const pk = toB64Url(k.publicKey);
      if (seen.has(pk)) continue;
      seen.add(pk);
      out.push(k);
    }
    return out;
  }

  /** Reloads the per-friend extra keys (a broken source reads with my keys only). */
  private async loadFriendKeys(): Promise<void> {
    if (!this.d.friendKeys) return;
    try {
      this.keysFor = await this.d.friendKeys();
    } catch (e) {
      console.warn('Could not load the invitation keys', e);
    }
  }

  private engineReady(): Promise<SyncEngine> {
    if (this.engine) return Promise.resolve(this.engine);
    this.building ??= this.build().then((e) => {
      this.setEngine(e);
      this.building = null;
      this.d.onChange();
      return e;
    }, (err: unknown) => {
      this.building = null;
      throw err;
    });
    return this.building;
  }

  /** The storage settings or my sharing certificate changed: a new engine for the next pass. */
  rebuild(): Promise<void> {
    return this.exclusive(async () => {
      if (this.wiped) return;
      this.setEngine(await this.build());
      this.d.onChange();
    });
  }

  // ------------------------------------------------------------------ passes

  private pass(_reason: SyncReason, opts: { publish: boolean }): Promise<SyncReport> {
    return this.exclusive(async () => {
      if (this.moving) throw new Error('sync: the identity is changing');
      let engine = await this.engineReady();
      if (opts.publish && engine.own && this.d.access.republishPending()) {
        const to = this.d.access.writeAdapter();
        if (to) {
          const k = await this.d.loadKeys();
          engine = await this.republish(k.sharing.cert, to, this.d.access.redirects().map((r) => r.adapter));
          await this.d.access.markRepublished();
        }
      }
      await this.loadFriendKeys();
      if (opts.publish && engine.own && this.movedFrom) await this.clearMovedIndex(engine, this.movedFrom);
      if (opts.publish && engine.own) await this.beforePublish(engine);
      if (opts.publish && engine.own) await this.reconcileNotifyDrops(engine).catch((e) => console.warn('Ping drops not updated', e));
      // A friend who had no storage told me their address: read in this pass, their drop goes.
      if (engine.own) await this.readAddressNotes(engine).catch((e) => console.warn('Address notes not read', e));
      if (opts.publish && engine.own) await this.reconcileAddressDrops(engine).catch((e) => console.warn('Address drops not updated', e));
      // People (and followed lists) with nothing in my cache yet: their first places are one grouped entry.
      const firstRead = this.unread([...engine.book.following().map((c) => c.owner), ...engine.book.followedLists().map((l) => l.id)]);
      const before = this.journalBase(engine);
      const cfgAtStart = this.d.access.config();
      const report = await engine.sync({ publish: opts.publish });
      // What beforePublish signed is in the vault at my storage now.
      if (opts.publish && report.own && !report.wiped && !report.problems.some((p) => p.about === 'own')) this.d.state.delete(UNPUBLISHED_KEY);
      this.recordJournal(before, report);
      this.afterPass(engine, report, firstRead);
      await this.afterOwn(engine, report, cfgAtStart);
      const published = opts.publish && report.own && !report.wiped && !report.problems.some((p) => p.about === 'own');
      if (published) await this.sendPings(engine).catch((e) => console.warn('Pings not sent', e));
      await this.clearPings(engine).catch(() => undefined);
      // My storage is new (or changed): the friends who still lack my address get it.
      if (engine.own && !report.wiped) await this.sendAddressNotes(engine).catch((e) => console.warn('Address notes not sent', e));
      return report;
    });
  }

  // ------------------------------------------------------------------ « Me prévenir de ses nouveautés » (notify/friendNotify.ts)

  /** My ping drops, one per friend who should ping me (my document: all my devices publish the same). */
  notifyDrops(): Record<string, NotifyDropEntry> {
    return parseNotifyDrops(this.d.store.accountPrefs()[NOTIFY_DROPS_PREF]?.v);
  }

  /**
   * Before a publication: a drop for each friend I want news from (switch on, shared with, my
   * storage a Nextcloud); the others' drops go (their link deleted, no longer published). Without
   * storage settings nothing changes; a drop that cannot be made is tried again after an hour.
   */
  private async reconcileNotifyDrops(engine: SyncEngine): Promise<void> {
    const cfg = this.d.access.config();
    if (!cfg) return;
    const drops = this.notifyDrops();
    const choices = parseChoices(this.d.store.accountPrefs()[NOTIFY_FRIENDS_SETTING]?.v);
    const contacts = engine.book.contacts().map((c) => ({ owner: c.owner, share: c.policy.share, ...(c.policy.removed && { removed: true }) }));
    const plan = planDrops({ choices, contacts, drops, storageOk: storageTakesPings(cfg) });
    const failedAt = this.d.state.get<number>(PING_DROP_FAILED) ?? 0;
    const create = this.now() - failedAt < 3600_000 ? [] : plan.create;
    if (create.length === 0 && plan.remove.length === 0) return;
    const next = { ...drops };
    for (const owner of plan.remove) {
      const e = next[owner]!;
      await removeDrop(cfg, e.drop);
      for (const f of await engine.own!.storage.list(inboxPrefix(e.id)).catch(() => [])) await engine.own!.storage.delete(f.path).catch(() => undefined);
      delete next[owner];
    }
    for (const owner of create) {
      const id = newLinkId();
      const r = await makeDropResult(cfg, id, { label: PING_DROP_LABEL });
      if (!r.ok) {
        this.d.state.set(PING_DROP_FAILED, this.now());
        break;
      }
      next[owner] = { id, drop: r.drop };
    }
    this.d.store.editAccountPrefs({ [NOTIFY_DROPS_PREF]: Object.keys(next).length ? JSON.stringify(next) : null }, this.now());
  }

  /**
   * After a publication: a ping to each friend I share with who asked for them, when what my places
   * show them changed (at most once every 3 hours each, notify-drops.ts `pingDecision`).
   */
  private async sendPings(engine: SyncEngine): Promise<void> {
    const own = engine.own;
    if (!own) return;
    let digests: Map<string, string> | null = null;
    for (const c of engine.book.contacts()) {
      if (c.policy.removed || c.policy.share === false) continue;
      const drop = safe(() => engine.reader.notifyDrop(c.owner), null);
      const key = `${PING_STATE}${c.owner}`;
      if (!drop) {
        this.d.state.delete(key);
        continue;
      }
      digests ??= own.visibleDigests();
      const digest = digests.get(c.owner);
      if (!digest) continue;
      const prev = this.d.state.get<PingState>(key);
      const r = pingDecision(prev, digest, this.now());
      let next = r.next;
      if (r.ping && !(await uploadToDrop(drop, newInboxFile(this.now()), new TextEncoder().encode(newPersonalSecret())))) {
        // Not taken (their server down, the drop gone): tried again at the next pass.
        next = { digest, at: prev?.at ?? 0, pending: true };
      }
      this.d.state.set(key, next);
    }
  }

  // ------------------------------------------------------------------ a friend without storage gets one (sync address-notes.ts)

  /** My address drops, one per contact without a read address (my document: all my devices read the same). */
  addressDrops(): Record<string, AddressDropEntry> {
    return parseAddressDrops(this.d.store.accountPrefs()[ADDRESS_DROPS_PREF]?.v);
  }

  /**
   * Before a publication: a drop and its request (`addr/<name>.bin`, sealed to them) for each
   * contact without a read address; those of contacts who have one now (or are removed) go. A drop
   * that cannot be made (a storage without drops) is tried again after an hour.
   */
  private async reconcileAddressDrops(engine: SyncEngine): Promise<void> {
    const cfg = this.d.access.config();
    const w = this.d.access.writeAdapter();
    const own = engine.own;
    if (!cfg || !w || !own) return;
    const drops = this.addressDrops();
    const plan = planAddressDrops(engine.book.contacts().map((c) => ({ owner: c.owner, location: c.sharingCert.location })), drops);
    const failedAt = this.d.state.get<number>(ADDRESS_DROP_FAILED) ?? 0;
    const create = this.now() - failedAt < 3600_000 ? [] : plan.create;
    if (create.length === 0 && plan.remove.length === 0) return;
    await listsReady();
    const mine = (await this.d.loadKeys()).sharing.keyPair;
    const keyOf = (owner: string): Uint8Array | null => {
      const r = engine.book.records.contacts.find((c) => c.owner === owner);
      return r ? parseKey('x25519', r.sharing_cert.key) : null;
    };
    const next = { ...drops };
    for (const owner of plan.remove) {
      const e = next[owner]!;
      await removeDrop(cfg, e.drop);
      for (const f of await own.storage.list(inboxPrefix(e.id)).catch(() => [])) await own.storage.delete(f.path).catch(() => undefined);
      const k = keyOf(owner);
      if (k) await w.delete(addressRequestPath(mine, k)).catch(() => undefined);
      delete next[owner];
    }
    for (const owner of create) {
      const k = keyOf(owner);
      if (!k) continue;
      const id = newLinkId();
      const r = await makeDropResult(cfg, id, { quiet: true });
      if (!r.ok) {
        this.d.state.set(ADDRESS_DROP_FAILED, this.now());
        break;
      }
      try {
        await w.put(addressRequestPath(mine, k), sealAddressRequest(r.drop, k), { contentType: 'application/octet-stream' });
      } catch {
        await removeDrop(cfg, r.drop);
        break;
      }
      next[owner] = { id, drop: r.drop };
    }
    this.d.store.editAccountPrefs({ [ADDRESS_DROPS_PREF]: Object.keys(next).length ? JSON.stringify(next) : null }, this.now());
  }

  /**
   * The notes in my address drops: a friend's certificate (theirs, newer, with an address), then
   * their index read and verified at that address, which becomes their anchor (they are followed).
   * A note that does not verify goes; one whose address does not answer yet is read again later.
   * Returns the friends whose address I adopted.
   */
  private async readAddressNotes(engine: SyncEngine): Promise<string[]> {
    const own = engine.own;
    const drops = Object.entries(this.addressDrops());
    if (!own || drops.length === 0) return [];
    await listsReady();
    const mine = (await this.d.loadKeys()).sharing.keyPair;
    const adopted: string[] = [];
    for (const [owner, e] of drops) {
      const c = engine.book.contact(owner);
      if (!c || c.sharingCert.location) continue;
      let notes;
      try {
        notes = await readAddressInbox(own.storage, e.id, mine);
      } catch {
        continue; // my storage does not answer now
      }
      for (const n of notes) {
        let handled = true;
        try {
          const cert = checkAddressNote(n.cert, c, engine.book.retiredOwners());
          const index = await fetchVerifiedIndex((l) => this.readAdapter(l), cert.location, owner);
          if (engine.adoptContactAddress(index)) adopted.push(owner);
        } catch (err) {
          // Not theirs, older, forged: dropped. Their storage unreachable or not published yet: later.
          handled = err instanceof AddressNoteError || err instanceof SignatureError || err instanceof FormatError || err instanceof RollbackError;
        }
        if (handled) await dropAddressNote(own.storage, e.id, n.file).catch(() => undefined);
        if (adopted.includes(owner)) break;
      }
    }
    if (adopted.length) this.d.onChange();
    return adopted;
  }

  private addressScan: { at: number; rotation: number } | null = null;

  /**
   * After a pass, once I have a read address: each friend whose index holds a request for me
   * (`addr/<name>.bin`: they accepted me without storage) gets my current certificate in their
   * drop, once per drop and certificate (a marker on this device), until an upload is taken.
   */
  private async sendAddressNotes(engine: SyncEngine): Promise<void> {
    const k = await this.d.loadKeys();
    const cert = k.sharing.cert;
    if (cert.location === undefined) return;
    const now = this.now();
    if (this.addressScan && this.addressScan.rotation === cert.rotation && now - this.addressScan.at < ADDRESS_SCAN_MS) return;
    this.addressScan = { at: now, rotation: cert.rotation };
    await listsReady();
    const mine = k.sharing.keyPair;
    for (const c of engine.book.contacts()) {
      const location = c.sharingCert.location;
      if (!location) continue;
      const key = `${ADDRESS_SENT}${c.owner}`;
      let drop;
      let theirs: Uint8Array;
      try {
        theirs = parseKey('x25519', c.sharingCert.key);
        const file = (await this.readAdapter(location).get(addressRequestPath(mine, theirs), { maxBytes: 4096 }))?.data;
        if (!file) {
          this.d.state.delete(key);
          continue;
        }
        drop = openAddressRequest(file, mine);
      } catch {
        continue; // none for me, unreachable now
      }
      // They accepted me while I had no storage: my answer promised they would see my places once I
      // had one, but apps before 0.9.0-beta.68 recorded « they see my places » off. Turned on once,
      // and published before the note goes (the next pass, right after).
      if (c.policy.share === false && c.policy.follow && !this.d.state.get<boolean>(`${ADDRESS_SHARED}${c.owner}`)) {
        this.d.state.set(`${ADDRESS_SHARED}${c.owner}`, true);
        engine.setPolicy(c.owner, { share: true });
        this.addressScan = null;
        this.scheduler.localChange();
        continue;
      }
      const mark = addressNoteMark(drop, cert);
      if (this.d.state.get<string>(key) === mark) continue;
      const up = await uploadToDrop(drop, newInboxFile(now), sealAddressNote(cert, theirs));
      if (up) this.d.state.set(key, mark);
      else this.addressScan = null; // not taken: again at the next pass
    }
  }

  /**
   * A friend I offered a space to took it (my server says so, hosted/HostOffers.tsx): their index
   * at that space's read address, verified for them, becomes their anchor; then a pass reads them.
   */
  async adoptFriendAddress(owner: string, location: string): Promise<boolean> {
    const ok = await this.exclusive(async () => {
      const engine = await this.engineReady();
      const c = engine.book.contact(owner);
      if (!c || c.sharingCert.location) return false;
      const index = await fetchVerifiedIndex((l) => this.readAdapter(l), location, owner);
      return engine.adoptContactAddress(index);
    });
    if (ok) {
      this.d.onChange();
      void this.refresh().catch(() => undefined);
    }
    return ok;
  }

  /** Pings in my drops are read by my opening the app: they go. */
  private async clearPings(engine: SyncEngine): Promise<void> {
    const own = engine.own;
    if (!own) return;
    for (const e of Object.values(this.notifyDrops())) {
      for (const f of await own.storage.list(inboxPrefix(e.id)).catch(() => [])) await own.storage.delete(f.path).catch(() => undefined);
    }
  }

  // ------------------------------------------------------------------ my devices (T-206, T-207)

  /**
   * Before a publication: list this device in the vault (Settings › Devices on every device), keep
   * the storage settings and my first name there for a new device, the phrase-protected copy of my
   * sharing key at keys/<owner>.bin, and delete the files of transfers that expired.
   */
  private async beforePublish(engine: SyncEngine): Promise<void> {
    const own = engine.own!;
    let signed = false;
    const me = this.d.device?.();
    if (me) {
      // This device's own display entry (signed by it; devices.ts): written once, again when it is
      // missing from the vault, and when its primary mark changes.
      const self = () => engine.devices().find((d) => d.cert.device === own.device.keys.id);
      const cur = self();
      const listed = this.d.state.get<boolean>(SELF_KEY) === true;
      if (!cur || !cur.connected || !listed) {
        engine.putDevice(own.device.cert, { name: cur?.name || me.name, added: me.added, primary: me.primary });
        // Marked only once signed (an entry that could not be signed is written at the next pass).
        if (self()?.connected) {
          this.d.state.set(SELF_KEY, true);
          signed = true;
        }
      } else if (!!cur.primary !== me.primary) engine.updateDevice(cur.cert.device, { primary: me.primary });
    }
    const written = this.d.state.get<Record<string, string>>(WRITTEN_KEY) ?? {};
    const put = (key: string, value: unknown) => {
      const c = canonicalize(value as never);
      // Unchanged here since I wrote it: a newer value in the vault wins. Missing from the vault
      // (a write that never reached it): written again.
      if (written[key] === c && engine.value(key)) return;
      engine.setValue(key, value);
      const now = engine.value(key);
      // Marked only once the signed value is the vault's (otherwise tried again at the next pass).
      if (!now || canonicalize(now.value as never) !== c) return;
      written[key] = c;
      signed = true;
    };
    const cfg = this.d.access.config();
    // Settings that write with the browser's Nextcloud session hold no credentials for other devices.
    if (cfg && !isSessionConfig(cfg)) put(VALUE_STORAGE, cfg);
    const name = this.d.author?.();
    if (name) put(VALUE_PROFILE, { name });
    const names = this.contactNames(engine);
    if (Object.keys(names).length) put(VALUE_CONTACT_NAMES, names);
    // Values that gather what each of my devices holds: written whenever the vault's differs from
    // the union (another device may have written its own view over this one's: what is missing goes
    // out again at this device's next pass, the self-heal of a device that cannot open a friend).
    const merged = (key: string, value: unknown) => {
      const c = canonicalize(value as never);
      const cur = engine.value(key);
      if (cur && canonicalize(cur.value as never) === c) {
        written[key] = c;
        return;
      }
      engine.setValue(key, value);
      const now = engine.value(key);
      if (!now || canonicalize(now.value as never) !== c) return;
      written[key] = c;
      signed = true;
    };
    // Answered invitations: this device's and those already in the vault (another device's), unexpired.
    if (this.d.receivedInvitations) {
      const now = this.now();
      const all = new Map<string, ReceivedInvitation>();
      for (const r of [...vaultReceivedInvitations(engine, now), ...(await this.d.receivedInvitations().catch(() => []))]) if (r.expires > now) all.set(r.link, r);
      const list = [...all.values()].sort((a, b) => (a.link < b.link ? -1 : 1));
      if (list.length || engine.value(VALUE_RECEIVED_INVITATIONS)) merged(VALUE_RECEIVED_INVITATIONS, list);
    }
    // Never in the way of the publication: these only help my other devices read my friends.
    try {
      // My earlier sharing keys (this device's and those already in the vault), not the current one.
      const current = toB64Url(own.sharing.keyPair.publicKey);
      const previous = new Map<string, { pk: string; sk: string }>();
      for (const k of [...own.previousKeys, ...vaultPreviousKeys(engine)]) {
        const pk = toB64Url(k.publicKey);
        if (pk !== current && !previous.has(pk)) previous.set(pk, { pk, sk: toB64Url(k.secretKey) });
      }
      const keptKeys = [...previous.values()].slice(0, MAX_PREVIOUS_KEYS).sort((a, b) => (a.pk < b.pk ? -1 : 1));
      if (keptKeys.length || engine.value(VALUE_PREVIOUS_SHARING_KEYS)) merged(VALUE_PREVIOUS_SHARING_KEYS, keptKeys);
      // Which friends this device opens, and which it cannot (the others' entries kept, those of devices no longer listed dropped).
      const myId = own.device.keys.id;
      const listed = new Set(safe(() => engine.devices().map((x) => x.cert.device), [] as string[]));
      const reach: Record<string, FriendsReach> = {};
      for (const [dev, r] of Object.entries(vaultFriendsReach(engine))) if (dev !== myId && listed.has(dev)) reach[dev] = r;
      const mine: FriendsReach = { seen: [], missing: [] };
      for (const c of engine.book.following()) {
        const a = safe(() => engine.reader.access(c.owner), null);
        if (!a || a.packs === 0) continue;
        (a.readable > 0 ? mine.seen : mine.missing).push(c.owner);
      }
      mine.seen.sort();
      mine.missing.sort();
      if (mine.seen.length || mine.missing.length) reach[myId] = mine;
      if (Object.keys(reach).length || engine.value(VALUE_FRIENDS_REACH)) merged(VALUE_FRIENDS_REACH, Object.fromEntries(Object.entries(reach).sort(([a], [b]) => (a < b ? -1 : 1))));
    } catch (e) {
      console.warn('Earlier keys and friends reach not kept in the vault', e);
    }
    this.d.state.set(WRITTEN_KEY, written);
    // Until a publication succeeds, the vault goes out at every pass: the engine's "vault changed"
    // mark lives in memory only, so a failed pass followed by a restart would otherwise never send
    // what was signed into the local copy.
    if (signed) this.d.state.set(UNPUBLISHED_KEY, true);
    if (this.d.state.get<boolean>(UNPUBLISHED_KEY)) own.touchVault();
    try {
      const rc = this.d.recoveryCopy ? await this.d.recoveryCopy(own.sharing) : undefined;
      this.copyMissing = rc === null;
      if (rc) {
        const bytes = fromB64Url(rc, 'recovery copy');
        const h = packHash(bytes);
        if (this.d.state.get<string>(RECOVERY_KEY) !== h) {
          await own.storage.put(keyPath(engine.owner), bytes, { contentType: 'application/octet-stream' });
          this.d.state.set(RECOVERY_KEY, h);
        }
      }
    } catch (e) {
      console.warn('Could not keep the recovery copy of the sharing key', e);
    }
    const slots = this.d.state.get<{ slot: string; expiresAt: number }[]>(SLOTS_KEY) ?? [];
    const now = this.now();
    const left: typeof slots = [];
    for (const s of slots) {
      if (s.expiresAt > now) {
        left.push(s);
        continue;
      }
      for (const p of Object.values(slotFiles(s.slot))) await own.storage.delete(p).catch(() => {});
    }
    if (left.length !== slots.length) this.d.state.set(SLOTS_KEY, left);
  }

  /**
   * After a pass: newer storage settings in the vault (changed on another device) are taken here.
   * When my storage refuses my credentials, the vault is read at the read address (anonymous), so
   * a device whose password was changed elsewhere picks the new one up by itself.
   *
   * Devices review F-01: only a value signed by my master key or by a certified device that my
   * current certificate does not revoke counts (`engine.value`, devices.ts), and only **new
   * credentials for the same storage** are taken (`sameWriteTarget`: same kind, read address and
   * write endpoint). A value naming another write endpoint is never adopted automatically: a
   * storage move goes through the move screens and a new certificate.
   */
  private async afterOwn(engine: SyncEngine, report: SyncReport, cfgAtStart: StorageConfig | null): Promise<void> {
    const own = engine.own;
    const cfg = this.d.access.config();
    // The browser's Nextcloud session needs no credentials from the vault (src/nextcloud/storage.ts).
    if (!own || !cfg || !this.d.onStorageValue || report.wiped || isSessionConfig(cfg)) return;
    let value: unknown;
    const auth = report.problems.some((p) => p.about === 'own' && p.problem.kind === 'auth');
    // Refused with settings replaced during the pass (« Use my Nextcloud account », a new password):
    // the refusal was for the old ones, the vault's copy must not undo the new ones.
    if (auth && cfg !== cfgAtStart) return;
    if (auth) {
      try {
        const g = await this.d.access.readAdapter()?.get(VAULT_PATH, { maxBytes: 16 * 1024 * 1024 });
        if (!g) return;
        const trust = { revoked: own.sharing.cert.revoked_devices, now: this.now() };
        value = new ContactBook(openVault(g.data, engine.owner, own.sharing.vaultDataKey)).value(VALUE_STORAGE, trust)?.value;
      } catch {
        return;
      }
    } else value = engine.value(VALUE_STORAGE)?.value;
    if (!value || typeof value !== 'object') return;
    let next: StorageConfig;
    try {
      next = asNextcloud(keepNextcloudFields(parseConfig(value), cfg));
    } catch {
      return;
    }
    if (isSessionConfig(next) || !sameWriteTarget(next, cfg) || canonicalize(next as never) === canonicalize(cfg as never)) return;
    const written = this.d.state.get<Record<string, string>>(WRITTEN_KEY) ?? {};
    if (!auth && written[VALUE_STORAGE] !== canonicalize(cfg as never)) return; // my own change, not written yet
    try {
      await this.d.onStorageValue(next);
      this.d.state.set(WRITTEN_KEY, { ...written, [VALUE_STORAGE]: canonicalize(next as never) });
    } catch (e) {
      console.warn('Could not take the storage settings from the vault', e);
    }
  }

  /**
   * My saves before the pass, when another device of mine can change them (for the changes since a
   * theft): whenever a device other than this one holds a master-signed certificate in the vault
   * (devices review F-02: certificates cannot be hidden by a stolen device).
   */
  private journalBase(engine: SyncEngine): SaveMap | null {
    if (!engine.own) return null;
    try {
      const me = engine.own.device.keys.id;
      return engine.devices().some((d) => d.cert.device !== me) ? ownSaves(this.d.store) : null;
    } catch {
      return null;
    }
  }

  private recordJournal(before: SaveMap | null, report: SyncReport): void {
    if (!before || report.wiped) return;
    if (!ownImported(report)) return;
    try {
      const changes = diffSaves(before, ownSaves(this.d.store));
      if (!changes.length) return;
      const device = report.pulled?.importedFrom ?? report.own?.pull.importedFrom ?? null;
      this.d.state.set(JOURNAL_KEY, addEntry(this.journal(), { at: this.now(), device, changes }, this.now()));
    } catch (e) {
      console.warn('Could not record the changes from my other devices', e);
    }
  }

  /** What my other devices changed in my places (newest first), for "changes since the theft". */
  journal(): JournalEntry[] {
    const v = this.d.state.get<JournalEntry[]>(JOURNAL_KEY);
    return Array.isArray(v) ? v : [];
  }

  /** Puts one change back from the local copy (a new edit, published like any other). */
  revert(entryAt: number, placeId: string): void {
    const e = this.journal().find((x) => x.at === entryAt);
    const c = e?.changes.find((x) => x.placeId === placeId);
    if (!c) throw new Error('unknown change');
    revertChange(this.d.store, c);
    this.d.state.set(JOURNAL_KEY, markReverted(this.journal(), entryAt, placeId));
    this.d.onData();
    this.d.onChange();
    this.localChange();
  }

  /** My devices listed in the vault (empty until the engine is built or without a storage). */
  devices(): DeviceEntry[] {
    if (!this.engine || this.wiped) return [];
    try {
      return this.engine.devices();
    } catch {
      return [];
    }
  }

  /** A transfer slot to clean up at expiry, even if its screen was closed. */
  trackSlot(slot: string, expiresAt: number): void {
    const slots = this.d.state.get<{ slot: string; expiresAt: number }[]>(SLOTS_KEY) ?? [];
    this.d.state.set(SLOTS_KEY, [...slots.filter((s) => s.slot !== slot), { slot, expiresAt }]);
  }

  /** A new device of mine, certified by the master key: listed in the vault, which is published now. */
  addDevice(cert: DeviceCert, name: string): Promise<void> {
    return this.exclusive(async () => {
      const engine = await this.engineReady();
      if (!engine.own) throw new Error('sync: no storage to publish to');
      engine.putDevice(cert, { name, added: this.now() });
      // The new device reads my storage settings (and my first name, the invitation keys) in this
      // vault right after its approval: signed here, not only at the next regular pass (a hosted
      // guest paired soon after joining got no storage, « Local uniquement »).
      await this.beforePublish(engine);
      const report = await engine.sync({ readFriends: false });
      if (report.own && !report.wiped && !report.problems.some((p) => p.about === 'own')) this.d.state.delete(UNPUBLISHED_KEY);
      this.afterPass(engine, report, new Set());
      const own = report.problems.find((p) => p.about === 'own');
      if (own) throw new Error(`sync: ${problemText(own.problem)}`);
    });
  }

  renameDevice(id: string, name: string): Promise<void> {
    return this.exclusive(async () => {
      const engine = await this.engineReady();
      engine.updateDevice(id, { name });
      this.d.onChange();
    }).then(() => this.localChange());
  }

  /**
   * "Declare a device lost" / remove a device (T-207), after the master key issued the new
   * certificate (new sharing key and vault data key, the device revoked): every open invitation is
   * cancelled (declaration of loss), the key goes to my remaining devices, everything is
   * re-encrypted and the index published with the new certificate (the lost device reads its
   * revocation there and erases itself). Returns the people invited who had not answered.
   *
   * A declaration of loss (`cancelInvitations`) also draws a new key for every link-only list of
   * mine (devices review, "Declaration completeness"): the lost device holds their keys (my Yjs
   * document), so it could keep reading them through the old links. The publication that follows
   * seals them to the new keys and deletes the old files (the old links say "This link no longer
   * works"); the lists are returned so the screen asks to share the new links again. "Remove a
   * device" (a device erased and given away) keeps the links.
   */
  declareLost(
    r: { sharing: SharingKey; vaultCopy: Uint8Array; previous: SharingCert },
    opts: { cancelInvitations: boolean },
  ): Promise<{ cancelled: OpenInvitationSummary[]; delivered: string[]; renewedLinks: { id: string; name: string }[] }> {
    return this.exclusive(async () => {
      await ready();
      const engine = await this.engineReady();
      if (!engine.own) throw new Error('sync: no storage to publish to');
      const open = this.openNow(engine, r.previous);
      const renewedLinks = opts.cancelInvitations ? this.renewListLinks() : [];
      // The app values are reset to this device's (devices review F-01): what a lost device planted goes.
      const values: Record<string, unknown> = {};
      const cfg = this.d.access.config();
      if (cfg && !isSessionConfig(cfg)) values[VALUE_STORAGE] = cfg;
      const name = this.d.author?.();
      if (name) values[VALUE_PROFILE] = { name };
      const names = this.contactNames(engine);
      if (Object.keys(names).length) values[VALUE_CONTACT_NAMES] = names;
      const res = await engine.rotateKey(r.sharing, { cancelInvitations: opts.cancelInvitations, recoveryCopy: r.vaultCopy, values });
      this.d.state.set(WRITTEN_KEY, Object.fromEntries(Object.entries(values).map(([k, v]) => [k, canonicalize(v as never)])));
      this.d.state.set(RECOVERY_KEY, packHash(r.vaultCopy));
      const report = await engine.sync({ readFriends: false });
      this.afterPass(engine, report, new Set());
      const own = report.problems.find((p) => p.about === 'own');
      if (own) throw new Error(`sync: ${problemText(own.problem)}`);
      return { cancelled: open, delivered: res.delivered, renewedLinks };
    });
  }

  /** New keys for my link-only lists (a declaration of loss): the old links stop working at the next publication. */
  private renewListLinks(): { id: string; name: string }[] {
    const lists = this.d.store.repo.lists().filter((l) => l.visibility === 'link' && l.linkKey && l.deletedAt === null);
    for (const l of lists) this.d.store.updateList(l.id, { linkKey: newListKey() });
    if (lists.length) this.d.onData();
    return lists.map((l) => ({ id: l.id, name: l.name }));
  }

  private openNow(engine: SyncEngine, previous: SharingCert): OpenInvitationSummary[] {
    const now = this.now();
    return engine.book
      .invitations()
      .filter((i) => i.accepted === undefined && i.invitation.rotation === previous.rotation && Date.parse(i.invitation.expires) > now)
      .map((i) => ({ name: this.d.invitationName?.(i.invitation.id) ?? '', createdAt: Date.parse(i.invitation.created) }));
  }

  /** "Lock or wipe after N days without sync", wipe chosen: erase this device now. */
  wipeNow(): Promise<void> {
    return this.exclusive(async () => {
      if (this.wiped) return;
      const engine = await this.engineReady().catch(() => null);
      this.wiped = true;
      this.scheduler.stop();
      if (engine) await engine.wipe();
      else {
        await this.d.wipe.secrets();
        await this.d.wipe.data();
      }
      this.d.onChange();
    });
  }

  // ------------------------------------------------------------------ store rules (gap #6)

  /**
   * "Delete all my content" (privacy/deleteAll.ts): my document emptied, contacts removed, invitations cancelled,
   * followed lists unfollowed, an index listing nothing published (the signed "content deleted" marker), every other
   * file of my storage deleted, then this device erased. A storage failure stops before anything local is erased.
   */
  deleteAllContent(onStep?: (s: DeleteStep) => void): Promise<DeleteAllSummary> {
    return this.exclusive(async () => {
      if (this.wiped) throw new Error('sync: this device was erased');
      await ready();
      const engine = await this.engineReady();
      this.scheduler.stop();
      const own = engine.own;
      const storage = own ? this.d.access.writeAdapter() : null;
      return deleteAllContent({
        store: this.d.store,
        contacts: () => engine.contacts().map((c) => c.owner),
        removeContact: (o) => {
          engine.removeContact(o);
          this.whatsNew.forget(o);
          this.friendProblems.delete(o);
        },
        cancelInvitations: () => {
          const r = cancelAllInvitations(engine.book.records);
          engine.book.records = r.records;
          this.d.state.set(BOOK_KEY, engine.book.records);
          own?.touchVault();
          return r.cancelled.length;
        },
        followedLists: () => engine.followedLists().map((l) => l.id),
        unfollowList: (id) => engine.unfollowList(id),
        publish:
          own && storage
            ? async () => {
                await this.loadFriendKeys();
                for (let attempt = 0; ; attempt++) {
                  const r = await engine.sync({ publish: true, readFriends: false });
                  const p = r.problems.find((x) => x.about === 'own');
                  if (!p) break;
                  if (attempt === 0 && p.problem.retryable) continue;
                  throw new Error(`sync: publishing failed (${problemText(p.problem)})`);
                }
                const index = own.index;
                return { listed: [...(index?.packs.map((x) => x.file) ?? []), ...(index?.public ? [index.public.file] : [])] };
              }
            : null,
        storage,
        wipe: async () => {
          this.wiped = true;
          await engine.wipe();
        },
        ...(onStep && { onStep }),
      });
    }).catch((e: unknown) => {
      // Nothing local was erased: the app goes on (the user can try again).
      if (!this.wiped) void this.foreground();
      throw e;
    }).finally(() => this.d.onChange());
  }

  /** People I blocked (vault value, so on all my devices; the local copy in local-only mode). */
  blocked(): BlockedPerson[] {
    const v = this.engine?.value<unknown>(BLOCKED_VALUE)?.value;
    return parseBlocked(v !== undefined ? v : this.d.state.get<unknown>(BLOCKED_STATE));
  }

  /**
   * Blocks someone (spec "Moderation": their key and places leave the app, they lose every access): removed as a
   * contact (my next publication drops their wraps), their cache forgotten, their lists unfollowed; the contacts
   * service then refuses their invitations and answers (`isBlocked`).
   */
  block(owner: string, name: string): Promise<void> {
    return this.exclusive(async () => {
      const engine = await this.engineReady();
      const next = withBlocked(this.blocked(), { owner, name, at: this.now() });
      this.d.state.set(BLOCKED_STATE, next);
      engine.setValue(BLOCKED_VALUE, next);
      if (engine.book.contact(owner)) engine.removeContact(owner);
      else engine.reader.forget(owner);
      for (const l of engine.followedLists()) if (l.owner === owner) engine.unfollowList(l.id);
      this.whatsNew.forget(owner);
      this.friendProblems.delete(owner);
      this.d.store.repo.upsertPerson({ id: owner, iFollow: false });
      this.d.onData();
      this.d.onChange();
    }).then(() => this.localChange());
  }

  unblock(owner: string): Promise<void> {
    return this.exclusive(async () => {
      const engine = await this.engineReady();
      const next = withoutBlocked(this.blocked(), owner);
      this.d.state.set(BLOCKED_STATE, next);
      engine.setValue(BLOCKED_VALUE, next);
      this.d.onChange();
    }).then(() => this.localChange());
  }

  /** Public lists I reported (hidden on this device). */
  reportedLists(): ReportedList[] {
    return parseReported(this.d.state.get<unknown>(REPORTED_STATE));
  }

  /** Reports a list: kept here as reported, and unfollowed (it leaves the map). */
  hideReportedList(list: { id: string; name: string; owner: string; location: string }): Promise<void> {
    return this.exclusive(async () => {
      const engine = await this.engineReady();
      const next = [{ ...list, at: this.now() }, ...this.reportedLists().filter((r) => r.id !== list.id)];
      this.d.state.set(REPORTED_STATE, next);
      if (engine.followedLists().some((l) => l.id === list.id)) engine.unfollowList(list.id);
      this.whatsNew.forget(list.id);
      this.d.onData();
      this.d.onChange();
    }).then(() => this.localChange());
  }

  /**
   * "Declare the primary device lost" (T-207), before this device switches to the new identity:
   * this controller (old identity) stops; nothing is deleted yet (devices review F-08: the old
   * index stays until the new identity is stored). The new identity's controller carries the vault
   * records over (`migrateMovedBook`) and replaces the old identity's index at its first pass
   * (`clearMovedIndex`); both are resumable.
   */
  prepareIdentityMove(_next?: { owner: string; deviceCert: DeviceCert; deviceName: string; added: number }): Promise<void> {
    return this.exclusive(async () => {
      this.scheduler.stop();
      this.engine = null;
      this.moving = true;
    });
  }

  /**
   * After an identity move (this device's identity carries `move`): the vault records kept for the
   * old owner continue under the new one (friends, their switches, app values; no invitation: the
   * identity change cancels them all; no device list: this device lists itself at its first pass),
   * and the old identity's sync state is dropped. Runs once, at the first build.
   */
  private migrateMovedBook(owner: string, move: { from: string }): void {
    const old = this.d.state.get<VaultRecords>(BOOK_KEY);
    if (!old || old.owner !== move.from) return;
    const app = { ...(old.app ?? {}) } as Record<string, unknown>;
    delete app[DEVICES_KEY];
    const part = app['triangulair_sync'] as Record<string, unknown> | undefined;
    if (part && typeof part === 'object') {
      const rest = { ...part };
      delete rest['own'];
      app['triangulair_sync'] = rest;
    }
    const records = JSON.parse(JSON.stringify({ ...emptyVault(owner), contacts: old.contacts, retired_owners: old.retired_owners, app })) as VaultRecords;
    for (const k of this.d.state.keys('own:')) this.d.state.delete(k);
    for (const k of [RECOVERY_KEY, WRITTEN_KEY, SELF_KEY, UNPUBLISHED_KEY]) this.d.state.delete(k);
    this.d.state.set(BOOK_KEY, new ContactBook(records).records);
  }

  /**
   * After an identity move: an index of the old identity at my storage (left by the move, or put
   * back by whoever still has the storage access) is removed with its files before the new identity
   * publishes there. At every publishing pass, so a stale one never stays.
   */
  private async clearMovedIndex(engine: SyncEngine, from: string): Promise<void> {
    const own = engine.own!;
    const g = await own.storage.get(INDEX, { maxBytes: INDEX_MAX }).catch(() => null);
    if (!g) return;
    let files: string[];
    try {
      files = verifyIndex(g.data, { expectedOwner: from }).packs.map((p) => p.file);
    } catch {
      return; // the new identity's index (or not mine): nothing to do
    }
    await own.storage.delete(INDEX);
    for (const f of files) await own.storage.delete(f).catch(() => {});
    await own.storage.delete(keyPath(from)).catch(() => {});
    this.d.state.delete('own:index');
  }

  private afterPass(engine: SyncEngine, report: SyncReport, firstRead: ReadonlySet<string>): void {
    this.lastPassAt = this.now();
    if (!report.wiped && engine.own && engine.personalLinks().length) void this.refreshSuggestions().catch(() => undefined);
    // Suggestions without an account and join requests on the maps I created or moderate (What's
    // new « À traiter », the bell, the app's icon): read in the background, at most every
    // GUEST_READ_MS (or sooner after the app comes back to the foreground), not only when the map's
    // screen opens. Maps with admission tickets I gave: every pass (their join requests are admitted
    // without waiting for a screen).
    if (!report.wiped && engine.own) void this.refreshAllGuestSuggestions(engine).catch(() => undefined);
    // My guest inboxes' drops: made again when missing, checked now and then (each at most once per pass, with a delay after failures).
    if (!report.wiped && engine.own) for (const m of safe(() => engine.communities.guestInboxMaps(), [])) void this.ensureGuestInbox(m).catch(() => undefined);
    // Community maps deleted by their creator (a verified tombstone): one What's new entry each, then
    // my guest inbox of them (files, drop) leaves my storage.
    if (!report.wiped) {
      for (const c of report.communities ?? []) if (c.status === 'deleted') this.whatsNew.mapDeleted(c.id, c.name ?? '', this.now());
      if (engine.own && engine.communities.deletedCleanups().length) void this.cleanDeletedMaps(engine);
    }
    if (report.wiped) {
      this.wiped = true;
      this.d.onChange();
      return;
    }
    if (engine.own && !report.problems.some((p) => p.about === 'own')) {
      this.d.state.set(OWN_OK_KEY, report.startedAt);
      if (!this.d.state.get<boolean>(ACCOUNT_EXISTING_KEY) && this.otherDeviceSeen(engine, report)) this.d.state.set(ACCOUNT_EXISTING_KEY, true);
    }
    for (const f of report.friends) this.friendProblems.set(f.owner, f.problem ?? null);
    // A friend who changed identity keeps the name I gave them.
    for (const f of report.friends) {
      const m = f.identityMove;
      if (!m?.followed) continue;
      const before = this.d.store.repo.getPerson(m.from);
      if (before?.displayName && !this.d.store.repo.getPerson(m.to)?.displayName) this.d.store.repo.upsertPerson({ id: m.to, publicKey: m.to, displayName: before.displayName });
    }
    this.recordNews([...report.friends, ...(report.lists ?? []).map(asFriendReport)], firstRead);
    this.syncPeople(engine);
    const dropped = report.invitationsDropped ? [invitationsLogLine(report.invitationsDropped, report.startedAt)] : [];
    if (report.problems.length || dropped.length) {
      const log = this.d.state.get<string[]>(LOG_KEY) ?? [];
      this.d.state.set(LOG_KEY, [...dropped, ...report.problems.map((p) => logLine(p.about, p.problem, report.startedAt)), ...log].slice(0, LOG_MAX));
    }
    const changed =
      report.friends.some((f) => f.status === 'updated') ||
      (report.lists ?? []).some((l) => l.status === 'updated' || (l.status === 'gone' && l.whatsNew.removed.length > 0)) ||
      ownImported(report) > 0;
    if (changed) this.d.onData();
    this.d.onChange();
  }

  /** My index was signed by another device of mine, or the vault lists one: the account existed before this device. */
  private otherDeviceSeen(engine: SyncEngine, report: SyncReport): boolean {
    const me = engine.own?.device.keys.id;
    if (!me) return false;
    const index = report.pulled?.index ?? report.own?.pull.index ?? null;
    if (index && index.device_cert.device !== me) return true;
    return safe(() => engine.devices().some((d) => d.cert.device !== me), false);
  }

  /** Of these owners, those with nothing in my cache yet. */
  private unread(owners: readonly string[]): Set<string> {
    const db = this.d.store.repo.db;
    return new Set(owners.filter((o) => !db.get(`SELECT 1 AS x FROM saves WHERE owner_id = ? LIMIT 1`, [o])));
  }

  private recordNews(friends: FriendReport[], firstRead: ReadonlySet<string>): void {
    const repo = this.d.store.repo;
    // Photos gone since they were announced leave What's new (no empty strip, no broken tile).
    this.whatsNew.prunePhotos((id) => !!repo.mediaById(id));
    this.whatsNew.record(friends, {
      now: this.now(),
      firstRead,
      placeName: (id) => repo.getPlace(id)?.name,
      theirSave: (owner, placeId) => {
        const s = repo.savesForPlace(placeId).find((x) => x.ownerId === owner);
        return s ? { comment: s.commentVisibility === 'private' ? '' : s.comment, status: s.status } : undefined;
      },
    });
  }

  /**
   * Every contact gets a person row (contacts added on my other devices come through the vault)
   * with the name I gave them on this device when the row has none, so that their places, What's
   * new and the sync status show it rather than "A friend".
   */
  private syncPeople(engine: SyncEngine): void {
    const repo = this.d.store.repo;
    const fromVault = vaultContactNames(engine);
    for (const c of engine.contacts()) {
      const p = repo.getPerson(c.owner);
      if (fromVault[c.owner] && !this.d.contactName?.(c.owner)) this.d.adoptContactName?.(c.owner, fromVault[c.owner]);
      const name = p?.displayName ? undefined : this.d.contactName?.(c.owner) || fromVault[c.owner] || undefined;
      if (!p || p.iFollow !== c.policy.follow || name) {
        repo.upsertPerson({ id: c.owner, publicKey: c.owner, readUrl: c.sharingCert.location ?? null, iFollow: c.policy.follow, ...(name && { displayName: name }) });
      }
    }
  }

  /**
   * The names of my current contacts for the vault value: those of the vault (written by my other
   * devices), then the names given on this device (person rows), which win.
   */
  private contactNames(engine: SyncEngine): Record<string, string> {
    const repo = this.d.store.repo;
    const fromVault = vaultContactNames(engine);
    const out: Record<string, string> = {};
    for (const c of [...engine.contacts()].sort((a, b) => (a.owner < b.owner ? -1 : a.owner > b.owner ? 1 : 0))) {
      const here = repo.getPerson(c.owner)?.displayName?.trim() || this.d.contactName?.(c.owner)?.trim();
      const name = (here || fromVault[c.owner] || '').slice(0, MAX_CONTACT_NAME);
      if (name) out[c.owner] = name;
    }
    return out;
  }

  /** A name given on the contacts screens (invitation, answer, rename): their person row. */
  nameContact(owner: string, name: string): void {
    if (this.wiped || !name) return;
    this.d.store.repo.upsertPerson({ id: owner, displayName: name, publicKey: owner });
    this.d.onData();
    this.d.onChange();
  }

  /**
   * Publishes my index, signed with `cert`, at `to`, then puts the same index at every redirect
   * storage (the signed redirect friends follow). The packs were copied by the move. An index of
   * mine left at `to` under an older certificate (the copy the move made) is removed first: it
   * certifies the old address, which my own pull would refuse to read there.
   */
  private async republish(cert: SharingCert, to: StorageAdapter, redirects: readonly StorageAdapter[]): Promise<SyncEngine> {
    await ready();
    await clearStaleIndex(to, cert);
    const engine = await this.build(to);
    if (!engine.own) throw new Error('sync: no storage to publish to');
    const report = await engine.sync({ readFriends: false });
    const own = report.problems.find((p) => p.about === 'own');
    if (report.wiped) {
      this.wiped = true;
      throw new Error('this device was declared lost');
    }
    if (own) throw new Error(`sync: publishing at the new storage failed (${problemText(own.problem)})`);
    const g = await to.get(INDEX, { maxBytes: INDEX_MAX });
    if (!g) throw new Error('sync: the new index is missing');
    for (const r of redirects) await r.put(INDEX, g.data, { contentType: 'application/json' });
    this.setEngine(engine);
    return engine;
  }

  // ------------------------------------------------------------------ StorageMoveHooks

  publishAfterMove(args: { cert: SharingCert; to: StorageAdapter; redirects: StorageAdapter[] }): Promise<void> {
    return this.exclusive(async () => {
      await this.republish(args.cert, args.to, args.redirects);
      this.d.onChange();
    });
  }

  async openInvitations(previous: SharingCert): Promise<OpenInvitationSummary[]> {
    const engine = await this.engineReady();
    const now = this.now();
    return engine.book
      .invitations()
      .filter((i) => i.accepted === undefined && i.invitation.rotation === previous.rotation && Date.parse(i.invitation.expires) > now)
      .map((i) => ({ name: this.d.invitationName?.(i.invitation.id) ?? '', createdAt: Date.parse(i.invitation.created) }));
  }

  // ------------------------------------------------------------------ lifecycle

  foreground(reason: 'launch' | 'foreground' = 'foreground'): Promise<void> {
    // Back in the foreground: my guest inboxes are read at the next pass (GUEST_FOCUS_MS after the last read at the soonest).
    this.guestReadFocus = true;
    return this.scheduler.appForeground(reason);
  }

  background(): Promise<void> {
    return this.scheduler.appBackground();
  }

  localChange(): void {
    this.scheduler.localChange();
  }

  refresh(): Promise<void> {
    return this.scheduler.pullToRefresh();
  }

  resume(): Promise<void> {
    return this.scheduler.resume();
  }

  setOnline(online: boolean): void {
    this.online = online;
    this.scheduler.setOnline(online);
  }

  stop(): void {
    this.scheduler.stop();
  }

  // ------------------------------------------------------------------ contacts

  /**
   * Adds someone from their verified index, read at their certified address. The app's screens go
   * through the invitation and return link flows instead (ContactsService on `port()`, which
   * checks the link against the index); this direct path is kept for the unit tests and tools.
   * Returns their owner id.
   */
  addContact(input: AddContactInput): Promise<string> {
    return this.exclusive(async () => {
      await ready();
      const engine = await this.engineReady();
      const g = await this.readAdapter(input.location).get(INDEX, { maxBytes: INDEX_MAX });
      if (!g) throw new Error('sync: nothing published at this address');
      const index: SignedIndex = verifyIndex(g.data, { location: input.location, ...(input.owner && { expectedOwner: input.owner }) });
      if (index.owner === engine.owner) throw new Error('sync: this is my own address');
      engine.addContact(index, { follow: input.follow, share: input.share, ...(input.verified !== undefined && { verified: input.verified }) });
      const repo = this.d.store.repo;
      const cur = repo.getPerson(index.owner);
      repo.upsertPerson({
        id: index.owner,
        displayName: input.name ?? cur?.displayName ?? '',
        publicKey: index.owner,
        readUrl: input.location,
        iFollow: input.follow,
      });
      this.d.onData();
      this.d.onChange();
      return index.owner;
    }).then((owner) => {
      // Publish (wraps for them) and read them now.
      void this.refresh();
      return owner;
    });
  }

  /** "I see their places" / "they see my places" (spec "Asymmetric relationships"). */
  setPolicy(owner: string, patch: { share?: SharePolicy; follow?: boolean }): Promise<void> {
    return this.exclusive(async () => {
      const engine = await this.engineReady();
      engine.setPolicy(owner, patch);
      if (patch.follow !== undefined) this.d.store.repo.upsertPerson({ id: owner, iFollow: patch.follow });
      if (patch.follow === false) {
        this.whatsNew.forget(owner);
        this.friendProblems.delete(owner);
      }
      this.d.onData();
      this.d.onChange();
    }).then(() => this.localChange());
  }

  removeContact(owner: string): Promise<void> {
    return this.exclusive(async () => {
      const engine = await this.engineReady();
      engine.removeContact(owner);
      this.whatsNew.forget(owner);
      this.friendProblems.delete(owner);
      this.d.store.repo.upsertPerson({ id: owner, iFollow: false });
      this.d.onData();
      this.d.onChange();
    }).then(() => this.localChange());
  }

  /** My owner id. */
  owner(): string | null {
    return this.engine?.owner ?? null;
  }

  // ------------------------------------------------------------------ lists (T-211, T-212)

  /** My certified read address (null before a storage is connected and certified). */
  readAddress(): string | null {
    const e = this.engine;
    if (!e) return null;
    return e.own?.sharing.cert.location ?? this.built.get(e)?.sharing.cert.location ?? null;
  }

  /** The fragment of a link-only list's link (null: no link yet, or no storage). */
  listLink(listId: string): string | null {
    const owner = this.owner();
    const location = this.readAddress();
    const secret = listSecretOf(this.d.store.repo.getList(listId)?.linkKey);
    if (!owner || !location || !secret) return null;
    return listLinkFragment({ kind: 'link', owner, location, secret });
  }

  /**
   * The fragment of a public list's link (followed in the app), and the list's own file (its public
   * page and uMap): one file per list, so a link shows that list only (0.9.0-beta.49).
   */
  publicList(listId: string): { fragment: string; file: string } | null {
    const owner = this.owner();
    const location = this.readAddress();
    if (!owner || !location) return null;
    return { fragment: listLinkFragment({ kind: 'public', owner, location, listId }), file: publicListUrl(location, owner, listId) };
  }

  /** Whether this public list's file shows my name ("Show my first name", off by default). */
  publicAuthorShown(listId: string): boolean {
    return this.engine && !this.wiped ? this.engine.book.publicAuthorShown(listId) : false;
  }

  /** "Show my first name" on one public list, then publishes (best effort). */
  setPublicAuthorShown(listId: string, on: boolean): Promise<void> {
    return this.exclusive(async () => {
      const engine = await this.engineReady();
      engine.setPublicAuthorShown(listId, on);
      this.d.onChange();
    }).then(() => this.publishNow().catch(() => this.localChange()));
  }

  /** Publishes now (vault, packs, index), without reading friends; throws when my storage failed. */
  publishNow(): Promise<void> {
    return this.exclusive(async () => {
      const engine = await this.engineReady();
      if (!engine.own) throw new Error('sync: no storage to publish to');
      await this.loadFriendKeys();
      const report = await engine.sync({ readFriends: false });
      this.afterPass(engine, report, new Set());
      const own = report.problems.find((p) => p.about === 'own');
      if (own) throw new Error(`sync: publishing failed (${problemText(own.problem)})`);
    });
  }

  /**
   * Makes (or renews: "New link") a link-only list's link, then publishes so the link works the
   * moment it is handed out. A new key cuts the previous link (its pack is re-sealed and deleted).
   */
  async newListLink(listId: string): Promise<string> {
    const list = this.d.store.repo.getList(listId);
    if (!list) throw new Error('lists: no such list');
    this.d.store.updateList(listId, { linkKey: newListKey(), ...(list.visibility !== 'link' && { visibility: 'link' as const }) });
    this.d.onData();
    try {
      await this.publishNow();
    } catch (e) {
      // Not published (offline, storage down): never show a link that does not work yet (review
      // Info 7). Back to what is published; the user tries again.
      this.d.store.updateList(listId, { linkKey: list.linkKey, ...(list.visibility !== 'link' && { visibility: list.visibility }) });
      this.d.onData();
      throw e;
    }
    const f = this.listLink(listId);
    if (!f) throw new Error('lists: no link');
    return f;
  }

  /** Stops sharing a list by link (holders get "This link no longer works"). */
  async removeListLink(listId: string): Promise<void> {
    this.d.store.updateList(listId, { linkKey: null });
    this.d.onData();
    await this.publishNow();
  }

  /**
   * Public or link-only; publishes (the public file appears or goes). Leaving link-only drops the
   * list key (data package), so coming back needs "Create the link": the old link stays dead.
   */
  async setListVisibility(listId: string, visibility: 'link' | 'public'): Promise<void> {
    this.d.store.updateList(listId, { visibility });
    this.d.onData();
    await this.publishNow();
  }

  /**
   * Places that a public filter list of mine keeps out of the public file because they look like a
   * home, until I decide (sync package `heldPublicPlaces`, review M-02).
   */
  heldPublic(listId: string): { id: string; name: string }[] {
    const repo = this.d.store.repo;
    return safe(() => (heldPublicPlaces(repo, readOwnItems(repo)).get(listId) ?? []).map((i) => ({ id: i.placeId, name: i.name })), []);
  }

  /**
   * Decides about places a public filter list holds back: publish them (an explicit "include" of
   * the filter) or leave them out ("exclude"); then publishes.
   */
  async decideHeld(listId: string, placeIds: readonly string[], publish: boolean): Promise<void> {
    const list = this.d.store.repo.getList(listId);
    if (!list || placeIds.length === 0) return;
    this.d.store.setListFilter(listId, confirmInFilter(list.filter, placeIds, publish));
    this.d.onData();
    await this.publishNow();
  }

  /** Whether my link-only lists and public file carry my tag names (opt-in, kept in my vault). */
  publicTagNames(): boolean {
    return this.engine && !this.wiped ? this.engine.book.publicTagNames() : false;
  }

  /** Opt in or out of publishing my tag names in forwardable lists, then publishes (best effort). */
  setPublicTagNames(on: boolean): Promise<void> {
    return this.exclusive(async () => {
      const engine = await this.engineReady();
      engine.setPublicTagNames(on);
      this.d.onChange();
    }).then(() => this.publishNow().catch(() => this.localChange()));
  }

  /** "Share my Ollama with my friends": the endpoint and token my packs give my friends (vault). */
  translationShare(): TranslateShare | null {
    return this.engine && !this.wiped ? this.engine.translationShare() : null;
  }

  /** Sets (after a new token from my Nextcloud) or removes it, then publishes (best effort). */
  setTranslationShare(share: TranslateShare | null): Promise<void> {
    return this.exclusive(async () => {
      const engine = await this.engineReady();
      engine.setTranslationShare(share);
      this.d.onChange();
    }).then(() => this.publishNow().catch(() => this.localChange()));
  }

  /** A friend's translation share (their server translates the comments they wrote), or null. */
  friendTranslate(owner: string): TranslateShare | null {
    const e = this.engine;
    if (!e || this.wiped || !e.book.following().some((c) => c.owner === owner)) return null;
    return safe(() => e.reader.friendTranslate(owner), null);
  }

  /** Owners of my contacts who see this list (its name, description and places). */
  listViewers(listId: string): string[] {
    return this.engine && !this.wiped ? this.engine.book.listViewers(listId) : [];
  }

  /** "Pick who": gives or takes a contact's access to one list, then publishes (best effort). */
  setListAccess(listId: string, owner: string, on: boolean): Promise<void> {
    return this.exclusive(async () => {
      const engine = await this.engineReady();
      engine.setListAccess(owner, listId, on);
      this.d.onChange();
    }).then(() => this.publishNow().catch(() => this.localChange()));
  }

  // ------------------------------------------------------------------ personal links and suggestions

  private inbox: ReceivedSuggestion[] = [];

  /** The page fragment (`p.…`, after `/v#`) of one of my personal links, or null without a read address. */
  personalFragment(l: PersonalLinkInfo): string | null {
    const owner = this.owner();
    const location = this.readAddress();
    if (!owner || !location) return null;
    const { share: _share, ...drop } = l.drop ?? ({} as NonNullable<PersonalLinkInfo['drop']>);
    return personalLinkFragment({
      owner,
      location,
      secret: fromB64Url(l.key, 'link key', 32),
      inbox: inboxKeyPair(l.inbox).publicKey,
      ...(l.drop && { drop: drop as NonNullable<PersonalLinkInfo['drop']> }),
    });
  }

  /** My personal links of a list (oldest first). */
  personalLinks(listId: string): PersonalLinkInfo[] {
    return this.engine && !this.wiped ? safe(() => this.engine!.personalLinks(listId), []) : [];
  }

  /**
   * "New link for…": a personal link named `name`, with a drop when my storage can make one
   * (lists/drops.ts), kept in my vault, then published so that it works when handed out. Returns
   * its page fragment.
   */
  async newPersonalLink(listId: string, name: string): Promise<string> {
    await ready();
    await listsReady();
    const list = this.d.store.repo.getList(listId);
    if (!list) throw new Error('lists: no such list');
    const engine = await this.engineReady();
    const id = newLinkId();
    const drop = await makeDrop(this.d.access.config(), id);
    const entry = { list: listId, name: name.trim(), key: newPersonalSecret(), inbox: newPersonalSecret(), created: this.now(), ...(drop && { drop }) };
    if (list.visibility !== 'link') this.d.store.updateList(listId, { visibility: 'link' });
    engine.putPersonalLink(id, entry);
    this.d.onData();
    try {
      await this.publishNow();
    } catch (e) {
      await engine.revokePersonalLink(id).catch(() => undefined);
      await removeDrop(this.d.access.config(), drop ?? undefined);
      this.d.onData();
      throw e;
    }
    const f = this.personalFragment({ id, ...entry });
    if (!f) throw new Error('lists: no link');
    return f;
  }

  /**
   * Revokes one personal link: its drop goes, its pending suggestions too, and the publication
   * re-seals the list's packs (a new content key) for the links that remain, which keep working.
   */
  async revokePersonalLink(id: string): Promise<void> {
    const engine = await this.engineReady();
    const l = engine.personalLinks().find((x) => x.id === id);
    await removeDrop(this.d.access.config(), l?.drop);
    await engine.revokePersonalLink(id);
    this.inbox = this.inbox.filter((s) => s.link !== id);
    this.d.onData();
    await this.publishNow();
  }

  /** Suggestions read at the last pass (of `listId`, or all). */
  pendingSuggestions(listId?: string): ReceivedSuggestion[] {
    return listId === undefined ? this.inbox : this.inbox.filter((s) => s.list === listId);
  }

  /** Reads my personal links' inboxes now. */
  async refreshSuggestions(): Promise<ReceivedSuggestion[]> {
    await ready();
    await listsReady();
    const engine = await this.engineReady();
    this.inbox = await engine.readSuggestions();
    this.d.onChange();
    return this.inbox;
  }

  /** A suggestion added to my list or refused: its file goes from the inbox. */
  async dropSuggestion(link: string, file: string): Promise<void> {
    const engine = await this.engineReady();
    await engine.dropSuggestion(link, file);
    this.inbox = this.inbox.filter((s) => !(s.link === link && s.file === file));
    this.d.onChange();
  }

  /** A suggestion link (`/s#…`) opened here: stored in its link's inbox. Throws SuggestionError('notForMe'). */
  async importSuggestion(fragment: string): Promise<{ list: string; linkName: string; suggestion: Suggestion }> {
    await ready();
    await listsReady();
    const sealed = parseSuggestionLinkFragment(fragment);
    if (!sealed) throw new Error('not a suggestion link');
    const engine = await this.engineReady();
    const r = await engine.storeSuggestion(sealed);
    await this.refreshSuggestions().catch(() => undefined);
    return { list: r.link.list, linkName: r.link.name, suggestion: r.suggestion };
  }

  // ------------------------------------------------------------------ community maps: suggestions without an account

  private guestPending = new Map<string, GuestPending[]>();
  private guestJoins = new Map<string, GuestJoin[]>();

  /** Where my guest inbox's drop stands, per map (this session): shown in the map screen. */
  private guestDropState = new Map<string, GuestDropStatus>();
  /** Retries and checks of my guest inboxes' drops: when the next may run, failures in a row, last check. */
  private guestDropTimes = new Map<string, { next: number; fails: number; checked: number; forced: number; probed: number }>();
  private guestDropBusy = new Map<string, Promise<boolean>>();

  /**
   * My storage settings changed (« Use my Nextcloud account », recognized as a Nextcloud): what was
   * known of my drops is forgotten (no waiting after earlier failures) and every guest inbox is
   * checked again now (its drop made when it has none).
   */
  async recheckGuestDrops(): Promise<void> {
    this.guestDropState.clear();
    this.guestDropTimes.clear();
    const svc = this.communityService();
    const maps = svc ? safe(() => svc.guestInboxMaps(), [] as string[]) : [];
    await Promise.all(maps.map((m) => this.ensureGuestInbox(m, { force: true }).catch(() => false)));
  }

  /** Where my guest inbox's drop of this map stands (null: nothing known yet this session). */
  guestDropStatus(mapId: string): GuestDropStatus | null {
    return this.guestDropState.get(mapId) ?? null;
  }

  /**
   * My guest inbox of a map, when I am its creator or a moderator: made when I have none (a new key
   * and a drop on my storage: lists/drops.ts, Nextcloud upload-only share or S3 POST policy; none on
   * other storages, visitors then send a suggestion link), and kept working:
   * - **no drop** (my storage refused or did not answer when it was made, e.g. the web app on
   *   another origin than my Nextcloud): made again when the map screen opens (`force`) and at
   *   most once per sync pass, with a growing delay after each failure (GUEST_DROP_BACKOFF);
   * - **a drop**: checked (its share still there and upload-only, an enforced expiry pushed back, an
   *   upload test, at most once per GUEST_DROP_PROBE_MS while it passes) when the map screen opens
   *   and every GUEST_DROP_CHECK_MS; one that no longer
   *   works is removed and made again.
   * What changes is published at the next pass. Returns whether my inbox changed.
   */
  async ensureGuestInbox(mapId: string, opts: { force?: boolean } = {}): Promise<boolean> {
    const busy = this.guestDropBusy.get(mapId);
    if (busy) return busy;
    const p = this.keepGuestInbox(mapId, opts.force === true).finally(() => this.guestDropBusy.delete(mapId));
    this.guestDropBusy.set(mapId, p);
    return p;
  }

  private async keepGuestInbox(mapId: string, force: boolean): Promise<boolean> {
    await ready();
    await communityReady();
    const svc = this.communityService();
    const c = this.d.access.config();
    if (!svc || !c) return false;
    const now = this.now();
    const times = this.guestDropTimes.get(mapId) ?? { next: 0, fails: 0, checked: 0, forced: 0, probed: 0 };
    this.guestDropTimes.set(mapId, times);
    const failed = (problem: DropProblem) => {
      this.guestDropState.set(mapId, { state: 'none', problem });
      times.next = now + GUEST_DROP_BACKOFF[Math.min(times.fails, GUEST_DROP_BACKOFF.length - 1)]!;
      times.fails++;
    };
    const made = (r: Extract<DropResult, { ok: true }>) => {
      this.guestDropState.set(mapId, { state: 'ready', ...(r.drop.kind === 'webdav' && r.drop.password && { passwordEnforced: true }), ...(r.drop.kind === 'webdav' && r.expires && { expires: r.expires }) });
      times.fails = 0;
      times.next = 0;
      times.checked = now;
    };
    const changed = () => {
      this.d.onData();
      this.localChange();
      return true;
    };
    // A new drop gets its upload test at once: what the server refuses is said now, not in 12 hours.
    const tested = async (inbox: string, r: Extract<DropResult, { ok: true }>) => {
      made(r);
      const h = await checkDropHealth(c, inbox, r.drop, { probe: true });
      if (h.state === 'refused') this.guestDropState.set(mapId, { state: 'none', problem: h.problem });
      else if (h.state === 'ok' || h.state === 'renewed') times.probed = now;
    };
    if (svc.needsGuestInbox(mapId)) {
      const g = newGuestInbox();
      const r = await makeDropResult(c, g.id);
      if (!svc.needsGuestInbox(mapId)) {
        if (r.ok) await removeDrop(c, r.drop);
        return false;
      }
      svc.setGuestInbox(mapId, { ...g, ...(r.ok && { drop: r.drop }) });
      changed();
      if (r.ok) await tested(g.id, r);
      else failed(r.problem);
      return true;
    }
    const g = svc.myGuestInbox(mapId);
    if (!g) return false;
    // The map screen asks at each opening (and "Retry"): not more than once in a few seconds.
    if (force && now - times.forced < GUEST_DROP_FORCE_MS) return false;
    if (force) times.forced = now;
    if (!g.drop) {
      if (!force && now < times.next) return false;
      const r = await makeDropResult(c, g.id);
      if (!r.ok) {
        failed(r.problem);
        return false;
      }
      if (svc.myGuestInbox(mapId)?.id !== g.id) {
        await removeDrop(c, r.drop);
        return false;
      }
      svc.setGuestInbox(mapId, { ...g, drop: r.drop });
      changed();
      await tested(g.id, r);
      return true;
    }
    if (!force && now - times.checked < GUEST_DROP_CHECK_MS) return false;
    // The upload test at most once a day while it passes (each one is a file through the drop);
    // again at once after a failure.
    const probe = this.guestDropState.get(mapId)?.state !== 'ready' || now - times.probed >= GUEST_DROP_PROBE_MS;
    const h = await checkDropHealth(c, g.id, g.drop, { probe });
    if (h.state === 'unknown') {
      // No answer: try again later, keep what is published.
      if (h.problem) this.guestDropState.set(mapId, { state: 'unchecked', problem: h.problem });
      times.checked = now - GUEST_DROP_CHECK_MS + GUEST_DROP_BACKOFF[0]!;
      return false;
    }
    if (h.state === 'ok' || h.state === 'renewed') {
      times.checked = now;
      times.fails = 0;
      if (probe) times.probed = now;
      this.guestDropState.set(mapId, { state: 'ready', ...(g.drop.kind === 'webdav' && g.drop.password && { passwordEnforced: true }), ...(g.drop.kind === 'webdav' && h.expires && { expires: h.expires }) });
      return false;
    }
    if (h.state === 'refused') {
      // The share is there but the upload test failed: the server's doing, a new share would fare no
      // better. Kept published (the page then says the storage refused), checked again later.
      this.guestDropState.set(mapId, { state: 'none', problem: h.problem });
      times.checked = now - GUEST_DROP_CHECK_MS + GUEST_DROP_BACKOFF[Math.min(times.fails, GUEST_DROP_BACKOFF.length - 1)]!;
      times.fails++;
      return false;
    }
    // Gone (deleted in Files, expired, changed, or its renewal refused): a new one, or none until a retry works.
    await removeDrop(c, g.drop);
    const r = await makeDropResult(c, g.id);
    if (svc.myGuestInbox(mapId)?.id !== g.id) {
      if (r.ok) await removeDrop(c, r.drop);
      return false;
    }
    const { drop: _dead, ...bare } = g;
    if (r.ok) {
      svc.setGuestInbox(mapId, { ...bare, drop: r.drop });
      changed();
      await tested(g.id, r);
      return true;
    }
    svc.setGuestInbox(mapId, bare);
    failed(r.problem);
    return changed();
  }

  /** When my guest inboxes were last read by a sync pass (ms), and whether the app came back to the foreground since. */
  private guestReadAt = 0;
  private guestReadFocus = false;
  private guestReadBusy: Promise<void> | null = null;

  /**
   * A sync pass reads my guest inboxes (suggestions without an account, join requests) of every map
   * I created or moderate: at most every GUEST_READ_MS, or GUEST_FOCUS_MS after the app came back to
   * the foreground; maps with an admission ticket at every pass. Returns once read.
   */
  async refreshAllGuestSuggestions(engine?: SyncEngine): Promise<void> {
    if (this.guestReadBusy) return this.guestReadBusy;
    const e = engine ?? (await this.engineReady());
    if (!e.own) return;
    const now = this.now();
    const due = now - this.guestReadAt >= (this.guestReadFocus ? GUEST_FOCUS_MS : GUEST_READ_MS);
    const maps = new Set(safe(() => e.communities.ticketMaps(), [] as string[]));
    if (due) for (const m of safe(() => e.communities.guestInboxMaps(), [] as string[])) maps.add(m);
    if (!maps.size) return;
    if (due) {
      this.guestReadAt = now;
      this.guestReadFocus = false;
    }
    this.guestReadBusy = (async () => {
      for (const m of maps) await this.refreshGuestSuggestions(m).catch(() => undefined);
    })().finally(() => (this.guestReadBusy = null));
    return this.guestReadBusy;
  }

  /** Resolves once the guest inbox read a sync pass started (if any) is done. */
  guestReadIdle(): Promise<void> {
    return this.guestReadBusy ?? Promise.resolve();
  }

  /** Suggestions without an account read last for this map. */
  pendingGuestSuggestions(mapId: string): GuestPending[] {
    return this.guestPending.get(mapId) ?? [];
  }

  /** Join requests of visitors who made an account (sent to my guest inbox), not admitted by a ticket. */
  // ------------------------------------------------------------------ spaces offered to friends (hosted/hostOffers.ts)

  /** Publishes a space on my server for a friend I have, sealed to their sharing key (`offers/<name>.bin`). */
  async putHostOffer(owner: string, offer: HostOffer): Promise<boolean> {
    await listsReady();
    const engine = await this.engineReady();
    const c = engine.book.contacts().find((x) => x.owner === owner);
    const w = this.d.access.writeAdapter();
    if (!c || !w) return false;
    const mine = (await this.d.loadKeys()).sharing.keyPair;
    const theirs = parseKey('x25519', c.sharingCert.key);
    await w.put(hostOfferPath(mine, theirs), sealHostOffer(offer, theirs), { contentType: 'application/octet-stream' });
    return true;
  }

  async removeHostOffer(owner: string): Promise<void> {
    await listsReady();
    const engine = await this.engineReady();
    const c = engine.book.contacts().find((x) => x.owner === owner);
    const w = this.d.access.writeAdapter();
    if (!c || !w) return;
    const mine = (await this.d.loadKeys()).sharing.keyPair;
    await w.delete(hostOfferPath(mine, parseKey('x25519', c.sharingCert.key))).catch(() => undefined);
  }

  /** The spaces my friends offer me: read at each followed friend's certified address. */
  async readHostOffers(): Promise<{ owner: string; offer: HostOffer }[]> {
    await listsReady();
    const engine = await this.engineReady();
    const mine = (await this.d.loadKeys()).sharing.keyPair;
    const out: { owner: string; offer: HostOffer }[] = [];
    for (const c of engine.book.contacts()) {
      const location = c.sharingCert.location;
      if (!c.policy.follow || !location) continue;
      try {
        const path = hostOfferPath(mine, parseKey('x25519', c.sharingCert.key));
        const file = (await this.readAdapter(location).get(path, { maxBytes: 4096 }))?.data;
        if (file) out.push({ owner: c.owner, offer: openHostOffer(file, mine) });
      } catch {
        // None for me, unreachable now, or not readable: none.
      }
    }
    return out;
  }

  /** What's new: « {name} hosts you on their Nextcloud » (an offered space applied by itself). */
  noteHostedBy(owner: string): void {
    this.whatsNew.hostedBy(owner, this.now());
    this.d.onChange();
  }

  /** What's new: « {name} joined with your link » (a pre-accepted link of mine redeemed, contacts/service.ts). */
  noteJoined(owner: string): void {
    this.whatsNew.joined(owner, this.now());
    this.d.onChange();
  }

  pendingGuestJoins(mapId: string): GuestJoin[] {
    return this.guestJoins.get(mapId) ?? [];
  }

  async refreshGuestSuggestions(mapId: string): Promise<GuestPending[]> {
    await ready();
    await communityReady();
    const engine = await this.engineReady();
    const r = await engine.readGuestSuggestions(mapId);
    const mine = r.find((x) => x.map === mapId);
    this.guestPending.set(mapId, mine?.pending ?? []);
    // Join requests: one with an admission ticket I gave is admitted now; one of someone already
    // admitted goes; the others wait for "Admit" (GuestSuggestions.tsx).
    const waiting: GuestJoin[] = [];
    let admitted = false;
    for (const j of mine?.joins ?? []) {
      const svc = engine.communities;
      let handled = false;
      try {
        if (j.adm && svc.hasTicket(mapId, j.adm)) {
          await this.exclusive(() => svc.admitWithTicket(mapId, j.fragment, j.adm!));
          this.d.onData();
          admitted = true;
          handled = true;
        } else {
          const req = svc.parse(j.fragment);
          handled = req.kind !== 'join' || svc.view(mapId).members.some((m) => m.key === req.member && m.role !== 'pending');
        }
      } catch (e) {
        // A request made with an old link, an index that is not theirs…: dropped.
        console.warn('Join request not admitted', e);
        handled = true;
      }
      if (handled) await engine.dropGuestSuggestion(mapId, j.files).catch(() => undefined);
      else waiting.push(j);
    }
    this.guestJoins.set(mapId, waiting);
    if (admitted) await this.publishNow().catch(() => undefined);
    this.d.onChange();
    return this.pendingGuestSuggestions(mapId);
  }

  /** Admits (or ignores) a join request received in my guest inbox; its file goes. */
  async processGuestJoin(mapId: string, j: GuestJoin, admit: boolean): Promise<void> {
    const engine = await this.engineReady();
    if (admit) await this.acceptCommunityJoin(j.fragment);
    await engine.dropGuestSuggestion(mapId, j.files).catch(() => undefined);
    this.guestJoins.set(mapId, this.pendingGuestJoins(mapId).filter((x) => x.sid !== j.sid));
    this.d.onChange();
  }

  /** Accepts (possibly edited) or refuses a suggestion without an account; its files go from my inbox. */
  async processGuestSuggestion(mapId: string, g: GuestPending, accept: Suggestion | null, details?: GuestDetails | null): Promise<{ p: string; merged: boolean } | null> {
    const engine = await this.engineReady();
    const out = this.communityEdit((svc) => {
      if (accept) return svc.acceptGuest(mapId, g.sid, accept, details === undefined ? (g.details ?? null) : details, g.tok);
      svc.guestDone(mapId, g.sid);
      return null;
    });
    await engine.dropGuestSuggestion(mapId, g.files).catch(() => undefined);
    this.guestPending.set(mapId, this.pendingGuestSuggestions(mapId).filter((x) => x.sid !== g.sid));
    this.d.onChange();
    return out;
  }

  /** A suggestion link for one of my community maps' guest inboxes: stored there. Throws SuggestionError('notForMe'). */
  async importGuestSuggestion(fragment: string): Promise<string> {
    await ready();
    await communityReady();
    const sealed = parseSuggestionLinkFragment(fragment);
    if (!sealed) throw new Error('not a suggestion link');
    const engine = await this.engineReady();
    const r = await engine.storeGuestSuggestion(sealed);
    await this.refreshGuestSuggestions(r.map).catch(() => undefined);
    return r.map;
  }

  /** Reads a list from its link, without following it (throws ListGoneError when it is gone). */
  async previewList(fragment: string): Promise<ListPreview> {
    await ready();
    const engine = await this.engineReady();
    return engine.previewList(fragment);
  }

  /** Follows a list by link: kept in my vault (all my devices), read now; its places show like friends'. */
  followList(fragment: string): Promise<ListReport> {
    return this.exclusive(async () => {
      await ready();
      const engine = await this.engineReady();
      const r = await engine.followList(fragment);
      this.recordNews([asFriendReport(r)], new Set([r.id]));
      this.d.onData();
      this.d.onChange();
      return r;
    }).then((r) => {
      this.localChange(); // the vault (followed lists) goes to my storage
      return r;
    });
  }

  unfollowList(id: string): Promise<void> {
    return this.exclusive(async () => {
      const engine = await this.engineReady();
      engine.unfollowList(id);
      this.whatsNew.forget(id);
      this.d.onData();
      this.d.onChange();
    }).then(() => this.localChange());
  }

  followedLists(): FollowedListInfo[] {
    if (!this.engine || this.wiped) return [];
    return safe(() => this.engine!.followedLists(), []);
  }

  // ------------------------------------------------------------------ community maps

  /** The community maps service of the current engine (null until it is built, and after a wipe). */
  communityService(): Communities | null {
    if (!this.engine || this.wiped) return null;
    return this.engine.communities;
  }

  communities(): CommunityInfo[] {
    const c = this.communityService();
    // No community map met on this device: do not load my document for nothing (launch speed).
    return c && c.any() ? safe(() => c.list(), []) : [];
  }

  /** A new community map (needs a storage); published at once so that its link works. Returns its id. */
  async createCommunity(name: string, pseudo: string): Promise<string> {
    const id = await this.exclusive(async () => {
      await ready();
      const engine = await this.engineReady();
      if (!engine.own) throw new Error('community: no storage');
      const r = await engine.communities.create(name, pseudo);
      this.d.onData();
      this.d.onChange();
      return r;
    });
    await this.publishNow();
    return id;
  }

  async previewCommunity(fragment: string): Promise<CommunityPreview> {
    await ready();
    const engine = await this.engineReady();
    return engine.communities.preview(fragment);
  }

  /** Subscribes to a map by its link (kept in my document: all my devices); read now. */
  subscribeCommunity(fragment: string): Promise<CommunityReport> {
    return this.exclusive(async () => {
      await ready();
      const engine = await this.engineReady();
      const r = await engine.communities.subscribe(fragment);
      this.d.onData();
      this.d.onChange();
      return r;
    }).then((r) => {
      this.localChange();
      return r;
    });
  }

  /** Reads one map now (pull to refresh on its screen). */
  refreshCommunity(id: string): Promise<CommunityReport> {
    return this.exclusive(async () => {
      await ready();
      const engine = await this.engineReady();
      const r = await engine.communities.read(id);
      this.d.onData();
      this.d.onChange();
      return r;
    });
  }

  /** Contribute: my pseudonym; publishes my feed so the creator finds it; returns my join request fragment. */
  async joinCommunity(id: string, pseudo: string): Promise<string> {
    const fragment = await this.exclusive(async () => {
      await ready();
      const engine = await this.engineReady();
      const f = await engine.communities.join(id, pseudo);
      this.d.onData();
      this.d.onChange();
      return f;
    });
    await this.publishNow();
    return fragment;
  }

  /** Opens a join request (creator or moderator): admits the contributor, then publishes. */
  async acceptCommunityJoin(fragment: string): Promise<{ id: string; member: string; already: boolean }> {
    const r = await this.exclusive(async () => {
      await ready();
      const engine = await this.engineReady();
      const out = await engine.communities.acceptJoin(fragment);
      this.d.onData();
      this.d.onChange();
      return out;
    });
    if (!r.already) await this.publishNow();
    return r;
  }

  /** "New invitation link" (creator): published at once; the old link stops working. */
  async newCommunityLink(id: string): Promise<string> {
    const svc = this.communityService();
    if (!svc) throw new Error('community: not ready');
    await svc.newInviteLink(id);
    this.d.onData();
    await this.publishNow();
    return svc.linkOf(id);
  }

  /**
   * "Delete the map" (creator only): my feed of it becomes a signed tombstone, published at once;
   * the map leaves my app, and my guest inbox of it (pending suggestions, drop) leaves my storage.
   */
  async deleteCommunity(id: string): Promise<void> {
    const engine = await this.exclusive(async () => {
      await ready();
      const e = await this.engineReady();
      e.communities.deleteMap(id);
      this.d.onData();
      this.d.onChange();
      return e;
    });
    await this.publishNow();
    await this.cleanDeletedMaps(engine);
  }

  private async cleanDeletedMaps(engine: SyncEngine): Promise<void> {
    const removed = await engine.cleanDeletedMaps((drop) => removeDrop(this.d.access.config(), drop)).catch(() => [] as string[]);
    if (removed.length) this.localChange();
  }

  /**
   * A local community edit (a contribution, a moderation decision, unsubscribing): applied to my
   * document and to the cache at once, published by the next pass.
   */
  communityEdit<T>(fn: (c: Communities) => T): T {
    const svc = this.communityService();
    if (!svc) throw new Error('community: not ready');
    const out = fn(svc);
    this.d.onData();
    this.d.onChange();
    this.localChange();
    return out;
  }

  /** Lists my friends shared with me, per friend (as of their last read). */
  friendLists(): { owner: string; lists: ListDef[] }[] {
    const e = this.engine;
    if (!e || this.wiped) return [];
    return e.book
      .following()
      .map((c) => ({ owner: c.owner, lists: safe(() => e.reader.friendLists(c.owner), []) }))
      .filter((x) => x.lists.length > 0);
  }

  /** Translations my friends propose for my comments, per friend (as of their last read). */
  trSuggestions(): { from: string; s: TrSuggestion }[] {
    const e = this.engine;
    if (!e || this.wiped) return [];
    return e.book.following().flatMap((c) => safe(() => e.reader.trSuggestions(c.owner), [] as TrSuggestion[]).map((s) => ({ from: c.owner, s })));
  }

  // ------------------------------------------------------------------ port for the contacts screens

  /**
   * The contacts service's `SyncPort` over the current engine (null until it is built, and after
   * a wipe). A new engine (storage change, move) gives a new port (`onEngine`). Its publications
   * and friend reads run inside the controller's lock, and every change redraws the screens.
   */
  port(): SyncPort | null {
    const engine = this.engine;
    if (!engine || this.wiped) return null;
    if (this.portCache?.engine === engine) return this.portCache.port;
    const keys = this.built.get(engine);
    if (!keys) return null;
    const base = engineSyncPort({
      engine,
      state: this.d.state,
      // A rotation adopted by the engine (made on another device) shows in `own.sharing`.
      sharing: () => engine.own?.sharing.cert ?? keys.sharing.cert,
      device: () => engine.own?.device ?? keys.device,
      readAdapter: (loc) => this.readAdapter(loc),
    });
    const changed = (data: boolean) => {
      this.syncPeople(engine);
      if (data) this.d.onData();
      this.d.onChange();
    };
    const port: SyncPort = {
      owner: engine.owner,
      sharingCert: base.sharingCert,
      device: base.device,
      canPublish: base.canPublish,
      addContact: (index, policy) => {
        base.addContact(index, policy);
        changed(false);
      },
      setPolicy: (owner, patch) => {
        base.setPolicy(owner, patch);
        if (patch.follow === false) {
          this.whatsNew.forget(owner);
          this.friendProblems.delete(owner);
        }
        changed(true);
      },
      removeContact: (owner) => {
        base.removeContact(owner);
        this.whatsNew.forget(owner);
        this.friendProblems.delete(owner);
        this.d.store.repo.upsertPerson({ id: owner, iFollow: false });
        changed(true);
      },
      addInvitation: base.addInvitation,
      contacts: base.contacts,
      records: base.records,
      updateRecords: base.updateRecords,
      publish: () =>
        this.exclusive(async () => {
          if (this.engine !== engine) throw new Error('sync: the engine changed, try again');
          await this.loadFriendKeys();
          await base.publish();
          if (engine.own) this.d.state.set(OWN_OK_KEY, this.now());
          changed(false);
        }),
      fetchIndex: base.fetchIndex,
      readFriend: (target) =>
        this.exclusive(async () => {
          const firstRead = this.unread([target.owner]);
          // With the keys a pass reads them with (my other devices' invitation keys, my earlier keys).
          await this.loadFriendKeys();
          const r = await base.readFriend({ ...target, extraKeys: this.friendKeysOf(engine, target.owner, target.extraKeys ?? []) });
          this.friendProblems.set(target.owner, r.problem ?? null);
          // Read right after answering an invitation: their first places are in What's new too.
          if (engine.book.contact(target.owner)?.policy.follow) this.recordNews([r], firstRead);
          changed(true);
          return r;
        }),
      lastSuccess: base.lastSuccess,
      // Friend requests dropped in my storage (sync invite-inbox.ts): a drop per invitation (lists/drops.ts).
      makeInviteDrop: async (id, publicKey, expires) => {
        await listsReady();
        const w = this.d.access.writeAdapter();
        const days = Math.max(1, Math.ceil((expires - this.now()) / 86_400_000) + 1);
        const drop = await makeDrop(this.d.access.config(), id, { ttlDays: days });
        if (!w || !drop) return false;
        try {
          await w.put(inviteDropPath(id), sealInviteDrop(drop, publicKey), { contentType: 'application/octet-stream' });
        } catch {
          await removeDrop(this.d.access.config(), drop);
          return false;
        }
        base.updateRecords((r) => withInviteDrop(r, id, { drop, expires }, this.now()));
        return true;
      },
      removeInviteDrop: async (id) => {
        const e = inviteDropsOf(engine.book.records)[id];
        if (!e || 'removed' in e) return;
        await removeDrop(this.d.access.config(), e.drop);
        const w = this.d.access.writeAdapter();
        if (w) await clearInviteDrop(w, id).catch(() => undefined);
        base.updateRecords((r) => withInviteDrop(r, id, null, this.now()));
      },
      inviteDropIds: () =>
        Object.entries(inviteDropsOf(engine.book.records))
          .filter(([, e]) => !('removed' in e) && e.expires + 7 * 86_400_000 > this.now())
          .map(([id]) => id),
      readInviteInbox: async (id, keyPair) => {
        await listsReady();
        const w = this.d.access.writeAdapter();
        return w ? readInviteInbox(w, id, keyPair) : [];
      },
      dropInviteFile: async (id, file) => {
        const w = this.d.access.writeAdapter();
        if (w) await dropInviteFile(w, id, file);
      },
      putInviteHost: async (id, sealed) => {
        const w = this.d.access.writeAdapter();
        if (!w) throw new Error('no storage');
        await w.put(inviteHostPath(id), sealed, { contentType: 'application/octet-stream' });
      },
      removeInviteHost: async (id) => {
        const w = this.d.access.writeAdapter();
        if (w) await w.delete(inviteHostPath(id)).catch(() => undefined);
      },
      readFile: async (location, path, maxBytes) => {
        await listsReady();
        return (await this.readAdapter(location).get(path, { maxBytes }))?.data ?? null;
      },
      putPreAnswer: async (id, sealed) => {
        const w = this.d.access.writeAdapter();
        if (!w) throw new Error('no storage');
        await w.put(preAnswerPath(id), sealed, { contentType: 'application/octet-stream' });
      },
      removePreAnswer: async (id) => {
        const w = this.d.access.writeAdapter();
        if (w) await w.delete(preAnswerPath(id)).catch(() => undefined);
      },
    };
    this.portCache = { engine, port };
    return port;
  }


  // ------------------------------------------------------------------ photos (T-111b)

  /** The photos service (add, remove, gallery, images); built with the engine, which works without a storage too. */
  async photos(): Promise<Photos | null> {
    if (this.wiped) return null;
    return (await this.engineReady()).photos;
  }

  // ------------------------------------------------------------------ state for the screens

  log(): string[] {
    return this.d.state.get<string[]>(LOG_KEY) ?? [];
  }

  /** Adds a line to the technical log, newest first (error names and steps only: never content, keys or positions). */
  note(line: string): void {
    const log = this.d.state.get<string[]>(LOG_KEY) ?? [];
    this.d.state.set(LOG_KEY, [line.slice(0, 600), ...log].slice(0, LOG_MAX));
  }

  /** Space used on my storage by content type (sync status screen; null without a storage I write to, or when it cannot list). */
  async spaceUsed(): Promise<SpaceUsed | null> {
    const own = this.wiped ? null : this.engine?.own;
    if (!own) return null;
    try {
      return await own.spaceUsed();
    } catch {
      return null;
    }
  }

  /**
   * "Keep" on a friend whose storage has not answered for months: their places stay, and the offer
   * comes back only after as long again ("Remove" is `setPolicy(owner, { follow: false })`).
   */
  keepFriend(owner: string): void {
    if (this.wiped) return;
    this.d.state.set(keptKey(owner), this.now());
    this.d.onChange();
  }

  snapshot(): ControllerSnapshot {
    const e = this.engine;
    const repo = this.d.store.repo;
    let friends: FriendLine[] = [];
    if (e && !this.wiped) {
      try {
        const me = e.own?.device.keys.id ?? this.built.get(e)?.device.keys.id;
        const names = new Map(safe(() => e.devices(), [] as DeviceEntry[]).map((x) => [x.cert.device, x.name] as const));
        const reach = Object.entries(safe(() => vaultFriendsReach(e), {} as Record<string, FriendsReach>)).filter(([dev]) => dev !== me && names.has(dev));
        const elsewhere = (owner: string): string | null => {
          const hit = reach.find(([, r]) => r.seen.includes(owner));
          return hit ? (names.get(hit[0]) ?? '') : null;
        };
        friends = e.contacts().map((c) => ({
          owner: c.owner,
          name: repo.getPerson(c.owner)?.displayName ?? '',
          follow: c.policy.follow,
          share: c.policy.share,
          verified: c.verified,
          lastSuccess: e.reader.lastSuccess(c.owner),
          problem: this.friendProblems.get(c.owner) ?? null,
          places: repo.db.get<{ n: number }>(`SELECT count(*) AS n FROM saves WHERE owner_id = ? AND deleted_at IS NULL`, [c.owner])?.n ?? 0,
          keptAt: this.d.state.get<number>(keptKey(c.owner)) ?? null,
          access: e.reader.access(c.owner),
          elsewhere: elsewhere(c.owner),
        }));
      } catch {
        friends = [];
      }
    }
    return {
      status: this.scheduler.getStatus(),
      publishes: !!e?.own,
      ready: !!e,
      wiped: this.wiped || this.scheduler.getStatus().state === 'wiped',
      friends,
      unseen: this.wiped ? 0 : safe(() => this.whatsNew.unseen(), 0),
      ownNews: this.wiped ? 0 : safe(() => this.whatsNew.closures.entries().length, 0),
      lastPassAt: this.lastPassAt,
      lastOwnSuccess: this.wiped ? null : safe(() => this.d.state.get<number>(OWN_OK_KEY) ?? null, null),
      accountExisting: !this.wiped && safe(() => this.d.state.get<boolean>(ACCOUNT_EXISTING_KEY) === true, false),
      recoveryCopyMissing: !this.wiped && !!e?.own && this.copyMissing,
    };
  }
}

/** A followed list's report, in the shape What's new records (its places' owner is the list's id). */
/**
 * Changes of my other devices merged into my document during a pass: by its first pull (most of
 * them) and by the pull before publishing (those that arrived meanwhile, or after a lost race).
 */
export function ownImported(report: Pick<SyncReport, 'pulled' | 'own'>): number {
  return (report.pulled?.imported ?? 0) + (report.own?.pull.imported ?? 0);
}

function asFriendReport(l: ListReport): FriendReport {
  return { owner: l.id, status: l.status === 'gone' ? 'updated' : l.status, whatsNew: l.whatsNew, downloaded: { packs: 0, bytes: 0 }, ...(l.problem && { problem: l.problem }) };
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

/**
 * Before publishing at `to` under `cert`: an index of mine certifying another address (the copy a
 * move made) is deleted; one of someone else stops everything.
 */
export async function clearStaleIndex(to: StorageAdapter, cert: SharingCert): Promise<void> {
  const g = await to.get(INDEX, { maxBytes: INDEX_MAX });
  if (!g) return;
  let idx: SignedIndex;
  try {
    idx = verifyIndex(g.data, { expectedOwner: cert.owner });
  } catch {
    throw new ForeignIndexError();
  }
  if (idx.sharing_cert.location !== cert.location || idx.sharing_cert.rotation < cert.rotation) await to.delete(INDEX);
}
