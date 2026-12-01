// SPDX-License-Identifier: MPL-2.0
/**
 * My side of the sync: publishing my packs and syncing my own devices
 * through my storage.
 *
 * Storage layout (see README):
 *
 *   index.json                  signed index (crypto), written last, conditionally (ETag)
 *   packs/b2b256-<hash>.bin     places packs (GeoJSON), one or more per recipient set, my own key always
 *                               included; content-addressed, never modified; and lists packs (lists.ts:
 *                               list definitions for friends with access, link-only lists sealed to
 *                               their list key, tombstones of deleted link-only lists)
 *   media/b2b256-<hash>.bin     my own Yjs document (a full snapshot + incremental deltas) and a manifest
 *                               (logical pack id → recipient-set fingerprint), my key only; under media/
 *                               so that friends, who fetch media/ only on demand (photos), never download them
 *   public/lists.geojson        public lists in plaintext (listed in the index with its hash)
 *   vault.bin                   recovery vault (TLVD, vault data key), conditionally written
 *   keys/<device>.bin           the current sharing key sealed to each of my devices (TLSK), after a rotation
 *
 * Publication order: vault (when it changed: it decides the audiences of
 * my other devices too), packs, public file, a content check of the index
 * (coarse-ETag servers), the index (with If-Match), then the index is read
 * back: storage compare-and-swap is best effort on some servers (T-202), so
 * the publication counts only if the storage now holds our exact index
 * (without native conditional writes: read once more after a short random
 * delay); otherwise we pull (a full GET), merge and publish again. Unused
 * files are deleted only after a successful publication, my document's own
 * files one publication later (another device's index may still list them).
 * A lost update no check can see (the other device's PUT lands after all of
 * them) shows up as a fork at the overwritten device's next pass, which reads
 * the index in full after a publication: it merges the fork and republishes.
 *
 * Trust in my own index (T-204 review R-01): an index of mine is imported
 * (its own-document updates merged, its packs reused) only when it is at or
 * after my anchor and under my current sharing certificate (not an older
 * rotation, not signed by a device my certificate revokes). A fork of my
 * anchor (same seq) meeting the same rules is merged too. A rolled-back,
 * untrusted fork or older-rotation index only triggers a republication from
 * the local state; nothing it lists is fetched. The anchor is local, or, on a device
 * that has none yet (restored from the recovery kit), the one recorded in the
 * vault (sealed with the current vault data key, which a revoked device does
 * not have); the certificate rule holds without any anchor.
 */
import {
  DecryptionError,
  RollbackError,
  SignatureError,
  indexAnchor,
  openPack,
  openSharingKey,
  openVault,
  packEntry,
  publicEntry,
  sealPack,
  sealSharingKey,
  sealVault,
  serialize,
  signIndex,
  verifyIndex,
  type DeviceCert,
  type DeviceSigner,
  type IndexAnchor,
  type IdentityMove,
  type IndexPackEntry,
  type KeyPair,
  type SharingKey,
  type SignedIndex,
} from '@triangulair/crypto';
import { snapshotOfUpdates, type DataStore, type MediaRecord } from '@triangulair/data';
import type { MediaCache } from './media-cache.ts';
import { imageHash, isPhotoType, mediaFileBytes, mediaPath, newPhotoKey, openPhoto, photoKeyPair, sealPhoto, MAX_PHOTO_SIDE, type PhotoRef } from './photos.ts';
import type { OwnItem } from './features.ts';
import { packHash } from '@triangulair/crypto';
import { INDEX_PATH, NotFound, PUBLIC_LISTS_PATH, PreconditionFailed, fetchSnapshot, inventoryOwnedFiles, type OwnedInventory, type StorageAdapter } from '@triangulair/storage';
import { audienceOf, computeAudiences, fingerprint, recipientBytes, type Audience } from './audience.ts';
import { OWN_ANCHOR_STEP, laterAnchor, mergeBooks, sameRecords, type ContactBook } from './contacts.ts';
import { DeviceRevokedError, NeedsKeyError, PayloadError, classifyError } from './errors.ts';
import { MAX_FEATURES_PER_PACK, featureFor, featureHash, parsePlaces, placesCollection, readOwnItems, zOrder, type PlaceFeature } from './features.ts';
import { resolveLimits, type SyncLimits } from './limits.ts';
import { planPacks, type DesiredItem, type ExistingPack } from './planner.ts';
import { decodePayload, encodePayload, jsonBytes, parseJsonBody, utf8 } from './payload.ts';
import { desiredListPacks, type DesiredListPack } from './list-packs.ts';
import { isTombstone, listsReady, parseLists } from './lists.ts';
import { PUBLIC_LISTS_NAME, buildPublicLists } from './public-lists.ts';
import type { SyncStateStore } from './state.ts';
import { b64, bytesEqual, mapLimit, randomLogicalId, unb64, LimitError } from './util.ts';

export const VAULT_PATH = 'vault.bin';
export const keyPath = (deviceId: string): string => `keys/${deviceId.replace(/^ed25519:/, '')}.bin`;

type PackInfo =
  | { k: 'places'; id: string; rot: number; items: Record<string, string> }
  | { k: 'own-doc'; id: string; rot: number; mode: 'full' | 'delta'; size: number }
  | { k: 'manifest'; id: string; rot: number; fps: Record<string, string>; aud?: Record<string, string[]> }
  /** A media file none of my keys opens: a photo (sealed to its own photo key, photos.ts). */
  | { k: 'photo' }
  /** A lists pack (lists.ts): `h` = hash of its body; a tombstone is kept until `until`. */
  | { k: 'lists'; id: string; rot: number; h: string; tomb?: { list: string; until: number } }
  | { k: 'other' };

/** OwnSync.spaceUsed(): bytes on my storage by content type. */
export interface SpaceUsed {
  /** Places shared with friends and lists (places packs and their manifest). */
  places: number;
  /** My own document (every place, comment and list, for my devices): snapshots and deltas. */
  document: number;
  /** List definitions and link-only lists. */
  lists: number;
  /** The public lists file (plain GeoJSON). */
  public: number;
  /** Personal photos (listed media/ files that are not packs of a known kind). */
  photos: number;
  /** Index, vault and sealed keys. */
  keys: number;
  /** Files no index lists (an interrupted write, garbage not deleted yet) and anything else. */
  other: number;
  total: number;
  files: number;
}

export type SpaceKind = Exclude<keyof SpaceUsed, 'total' | 'files'>;

function spaceKind(path: string, byFile: ReadonlyMap<string, string>, cache: Record<string, PackInfo>): SpaceKind {
  if (path === VAULT_PATH || path.startsWith('keys/') || /^index(\.v[0-9]+)?\.json$/.test(path)) return 'keys';
  if (path === PUBLIC_LISTS_PATH) return 'public';
  const hash = byFile.get(path);
  const k = hash !== undefined ? cache[hash]?.k : undefined;
  if (k === 'places' || k === 'manifest') return 'places';
  if (k === 'own-doc') return 'document';
  if (k === 'lists') return 'lists';
  if (k === 'photo') return 'photos';
  // The own document and the manifest are stored under media/ too (same look as photos): only a
  // listed media file of no known pack kind is a photo.
  if (hash !== undefined && path.startsWith('media/')) return 'photos';
  return 'other';
}

interface IndexState {
  text: string;
  etag: string | null;
  checkedAt: number;
  /**
   * Set by a publication: the next pull downloads the index even if its ETag is unchanged. On a
   * coarse-ETag server another device's index written in the same second with the same size has
   * our ETag, and a lost update would stay hidden until the next full check.
   */
  recheck?: boolean;
}

/** A vault data key this device used before a rotation (R-10), with the revocations known then. */
export interface PreviousVaultKey {
  key: Uint8Array;
  rotation: number;
  revoked: string[];
}

/** Locally persisted receipt created only after both write and public-read verification. */
export interface OwnershipReservationReceipt {
  owner: string;
  location: string;
  markerHash: string;
}

export interface OwnSyncOptions {
  store: DataStore;
  storage: StorageAdapter;
  device: DeviceSigner;
  sharing: SharingKey;
  /** Earlier sharing key pairs (friends may still wrap to them until they read my new certificate). */
  previousSharingKeys?: KeyPair[];
  /**
   * Earlier vault data keys (persist `OwnSync.previousVaultKeys` with the sharing keys): a vault my
   * other device sealed just before it adopted the new key is still merged, but only when the newer
   * certificate revoked no device since (otherwise it may come from the revoked device).
   */
  previousVaultKeys?: PreviousVaultKey[];
  /** Size limits (downloads before verification, decompression per kind). */
  limits?: Partial<SyncLimits>;
  state: SyncStateStore;
  book: ContactBook;
  /** Persists the book after a change (the engine stores it in the state). */
  saveBook?: () => void;
  now?: () => Date;
  /** Max places per pack (default 200, about 20 KB compressed). */
  capacity?: number;
  /** Own-document deltas before a new full snapshot is written (default 8). */
  maxOwnDeltas?: number;
  /** Parallel uploads and downloads (default 6; a real Nextcloud takes ~0.4 s per request). */
  concurrency?: number;
  /** See PlanOptions.blur (default true). */
  blur?: boolean;
  /** Re-read the index even when its ETag is unchanged after this long (coarse ETags; default 10 min). */
  fullCheckMs?: number;
  /**
   * Storage without native conditional writes (`capabilities.conditionalWrites === false`: WsgiDAV,
   * SFTP; emulated HEAD + PUT): after the read-back, wait about this long (randomised between half and
   * all of it), then read the index once more before the publication counts; also the upper bound of
   * the random pause before retrying a lost race on such a storage. 0 turns both off. Default 500 ms.
   */
  raceCheckMs?: number;
  /** Author name written in the public lists file. */
  author?: string;
  /** Called when this device adopts a new sharing key (persist it in the system vault). */
  onSharingKey?: (key: SharingKey) => void;
  /**
   * After an identity change (theft of the primary device): the move from my old identity, signed
   * by both masters. Written in every index I publish (app rule R-11: friends who were offline need it).
   */
  move?: IdentityMove;
  newId?: () => string;
  random?: () => number;
  /**
   * Local copies of photos (media-cache.ts): my photos are read from it to be sealed and uploaded,
   * and the photos my other devices uploaded are stored in it when a pull meets them.
   */
  media?: MediaCache;
  /** Injectable anonymous GET for the public-origin confirmation flow. */
  publicFetch?: typeof fetch;
}

/** What a publication did with my photos (T-111b). */
export interface PhotosReport {
  /** Photos sealed and uploaded (new, or re-sealed under a new key). */
  uploaded: number;
  /** Photos re-sealed under a new key because someone lost access to them. */
  renewed: number;
  /** Photos waiting: not uploaded (storage full, or this device does not have the image). Text went first. */
  waiting: number;
  /**
   * Photos removed from my document because they had to be re-sealed and no image could be had here
   * (review photos F-07: privacy wins). They leave every device and every friend as if they had never
   * been added; nothing retries them.
   */
  dropped: number;
  /** The storage refused a photo for lack of space (`quota`): photos wait, the text was published. */
  quota?: unknown;
}

interface PhotoPlan extends PhotosReport {
  /** Media files to list (both files of each published photo), by path. */
  files: Map<string, IndexPackEntry>;
  /** Place id → photos for friends' places packs. */
  refs: Map<string, PhotoRef[]>;
  /** Recipient sets the photo keys were given to (fingerprint → keys), for the manifest. */
  aud: Record<string, string[]>;
}

export interface PullResult {
  /** My verified current index (null before the first publication, or when the storage holds a stale one). */
  index: SignedIndex | null;
  etag: string | null;
  /** The index text was taken from the local copy (HEAD ETag unchanged), not downloaded. */
  cached: boolean;
  /** Files listed by a stale index found on the storage (deleted after the next publication). */
  staleFiles: string[];
  /**
   * The storage served an index older than one we had seen, of an older rotation, or signed by a
   * device my certificate revokes: nothing it lists was imported; republished from the local state.
   */
  rolledBack: boolean;
  /**
   * The storage holds another index with the seq we published that cannot be trusted as mine now
   * (another certificate of my current rotation): not imported, republished from the local state.
   */
  forked: boolean;
  /**
   * The storage holds another index with the seq we published, signed under my current certificate
   * by a device it does not revoke (a lost update on a non-atomic server): merged and built upon.
   */
  forkMerged?: boolean;
  /** Own-document updates merged into the local store. */
  imported: number;
  /** Listed packs missing from the storage (healed by the next publication). */
  missing: string[];
  /** A new sharing key was adopted from `keys/`. */
  adoptedKey: boolean;
  /** Device id that signed the index whose own-document updates were imported (when `imported > 0`). */
  importedFrom?: string;
}

export interface PublishReport {
  published: boolean;
  seq: number | null;
  attempts: number;
  /** Lost compare-and-swap races (PreconditionFailed or read-back mismatch). */
  conflicts: number;
  packsWritten: number;
  packsKept: number;
  bytesUploaded: number;
  filesDeleted: number;
  ownDoc: 'none' | 'delta' | 'full';
  pull: PullResult;
  photos: PhotosReport;
  /** Public-list raw-file work is intentionally manual on current adapters. */
  publicActionRequired?: 'publish' | 'withdraw' | 'uncertain';
}

const MANIFEST = 'manifest';

/** My index on the storage is not even JSON (a truncated upload). */
class DamagedIndex extends Error {}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Anonymous links are derived only from the master-certified read location. */
function certifiedPublicUrl(location: string): string | null {
  try {
    const base = new URL(location);
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) return null;
    if (!base.pathname.endsWith('/')) base.pathname += '/';
    return new URL(PUBLIC_LISTS_PATH, base).href;
  } catch {
    return null;
  }
}

function signedIndexDigest(index: SignedIndex): string {
  return packHash(utf8(serialize(index)));
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

export class OwnSync {
  readonly store: DataStore;
  readonly storage: StorageAdapter;
  readonly device: DeviceSigner;
  sharing: SharingKey;
  previousKeys: KeyPair[];
  private readonly st: SyncStateStore;
  readonly book: ContactBook;
  private readonly o: OwnSyncOptions;
  private current: { text: string; index: SignedIndex | null; rolledBack?: boolean; forked?: boolean } | null = null;
  private vaultDirty = false;
  private checkedFiles = false;
  private vaultChecked = false;
  /** Photo files uploaded and not listed by a committed index yet. */
  private readonly pendingPhotos = new Set<string>();
  readonly limits: SyncLimits;
  /** Earlier vault data keys (persist them with the sharing keys). */
  previousVaultKeys: PreviousVaultKey[];

  constructor(o: OwnSyncOptions) {
    this.o = o;
    this.store = o.store;
    this.storage = o.storage;
    this.device = o.device;
    this.sharing = o.sharing;
    this.previousKeys = [...(o.previousSharingKeys ?? [])];
    this.previousVaultKeys = [...(o.previousVaultKeys ?? [])];
    this.st = o.state;
    this.book = o.book;
    this.limits = resolveLimits(o.limits);
    if ((o.capacity ?? 200) > MAX_FEATURES_PER_PACK) throw new RangeError(`capacity must be at most ${MAX_FEATURES_PER_PACK}`);
  }

  get owner(): string {
    return this.sharing.cert.owner;
  }
  private now(): Date {
    return this.o.now?.() ?? new Date();
  }
  private nowMs(): number {
    return this.now().getTime();
  }
  /** Every key pair that may open my packs (current first). */
  keys(): KeyPair[] {
    return [this.sharing.keyPair, ...this.previousKeys];
  }
  private get rot(): number {
    return this.sharing.cert.rotation;
  }
  private packs(): Record<string, PackInfo> {
    return this.st.get<Record<string, PackInfo>>('own:packs') ?? {};
  }
  /** My anchor: the local one, or the vault's (a device restored from the recovery kit), whichever is later. */
  private anchor(): IndexAnchor | undefined {
    return laterAnchor(this.st.get<IndexAnchor>('own:anchor'), this.book.ownAnchor());
  }
  /** A fork of my anchor as trusted as a newer index would be: my current certificate, a signer it does not revoke. */
  private mergeableFork(index: SignedIndex): boolean {
    return (
      index.sharing_cert.rotation === this.rot &&
      index.sharing_cert.signature === this.sharing.cert.signature &&
      !this.sharing.cert.revoked_devices.includes(index.device_cert.device)
    );
  }

  /** The last verified index of mine on the storage (null before the first publication). */
  get index(): SignedIndex | null {
    return this.current?.rolledBack || this.current?.forked ? null : (this.current?.index ?? null);
  }

  /** True only when the current local audience matches a manually read-back, committed index reference. */
  publicPublicationConfirmed(): boolean {
    let index = this.index;
    if (!index && !this.current?.rolledBack && !this.current?.forked) {
      // On a fresh engine the last index is durable locally but `current` is
      // populated only by the first remote pull. Re-verify that cached signed
      // index against the owner, certified origin and local rollback anchor so
      // a reload does not temporarily hide an already-confirmed public link.
      const cached = this.st.get<{ text: string }>('own:index');
      if (cached?.text) {
        try {
          index = verifyIndex(cached.text, {
            expectedOwner: this.owner,
            location: this.sharing.cert.location!,
            now: this.now(),
            ...(this.anchor() && { lastSeen: this.anchor()! }),
          });
        } catch {
          index = null;
        }
      }
    }
    if (!index?.public) return false;
    const desired = buildPublicLists(this.store.repo, readOwnItems(this.store.repo), {
      owner: this.owner, tagNames: this.book.publicTagNames(), ...(this.o.author && { author: this.o.author }),
    });
    const receipt = this.st.get<{ owner: string; location: string; hash: string }>('own:public-verified-origin');
    return !!desired && publicEntry(desired, PUBLIC_LISTS_NAME).hash === index.public.hash &&
      receipt?.owner === this.owner && receipt.location === this.sharing.cert.location && receipt.hash === index.public.hash;
  }

  /** Read-only preflight. Never pull/merge a document or publish while deciding ownership. */
  async ownershipInventory(reservation?: OwnershipReservationReceipt): Promise<OwnedInventory> {
    const blocked = (reason: string): OwnedInventory => ({
      status: 'incomplete', currentStatus: 'incomplete', historyComplete: false,
      owner: this.owner, adapterScope: '', entries: [], deletionCapability: 'unsupported', revision: 'unavailable', reason,
    });
    const location = this.sharing.cert.location;
    const anchor = this.anchor();
    if (!this.storage.capabilities.list || !location || !anchor) return blocked('verified-scope-unavailable');
    const listing = await this.storage.list('');
    const raw = await this.storage.get(INDEX_PATH, { maxBytes: this.limits.indexBytes });
    if (!raw) return blocked('missing-index');
    // Verification errors (including wrong owner, address or rollback) abort preflight.
    const index = verifyIndex(raw.data, { expectedOwner: this.owner, location, lastSeen: anchor, now: this.now() });
    if (!this.mergeableFork(index) || index.revoked_devices.includes(this.device.keys.id)) return blocked('certificate-changed');
    const references = new Map(index.packs.map(({ file, hash }) => [file, hash]));
    if (index.public) references.set(index.public.file, index.public.hash);
    const authenticatedRecords = new Map([[INDEX_PATH, packHash(raw.data)]]);
    const observed = new Map(authenticatedRecords);
    const listed = new Set(listing.map(({ path }) => path));
    if (reservation) {
      if (reservation.owner !== this.owner || reservation.location !== location || !/^b2b256:[A-Za-z0-9_-]{43}$/.test(reservation.markerHash)) {
        return blocked('reservation-receipt-mismatch');
      }
      if (!listing.some(({ path }) => path === 'owner.json')) return blocked('owner-reservation-missing');
      const marker = await this.storage.get('owner.json', { maxBytes: 1024 });
      if (!marker || packHash(marker.data) !== reservation.markerHash) return blocked('owner-reservation-changed');
      let body: unknown;
      try {
        body = JSON.parse(new TextDecoder().decode(marker.data));
      } catch {
        return blocked('owner-reservation-damaged');
      }
      const reservationBody = body as { version?: unknown; owner?: unknown; nonce?: unknown } | null;
      if (!reservationBody || reservationBody.version !== 1 || reservationBody.owner !== this.owner ||
        typeof reservationBody.nonce !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reservationBody.nonce)) {
        return blocked('owner-reservation-owner-mismatch');
      }
      authenticatedRecords.set('owner.json', reservation.markerHash);
      observed.set('owner.json', packHash(marker.data));
    }
    // Read only paths named by the signed index or authenticated at a known protocol path.
    // Unknown files, including legacy transfer files, are never downloaded for inspection.
    for (const path of references.keys()) {
      if (!listed.has(path)) continue;
      const maxBytes = path.startsWith('media/') ? this.limits.ownFileBytes : this.limits.packBytes;
      const file = await this.storage.get(path, { maxBytes });
      if (file) observed.set(path, packHash(file.data));
    }
    if (listed.has(VAULT_PATH)) {
      const vault = await this.storage.get(VAULT_PATH, { maxBytes: 16 * 1024 * 1024 });
      if (!vault) return blocked('vault-disappeared');
      openVault(vault.data, this.owner, this.sharing.vaultDataKey);
      const hash = packHash(vault.data);
      authenticatedRecords.set(VAULT_PATH, hash);
      observed.set(VAULT_PATH, hash);
    }
    const latest = await this.storage.get(INDEX_PATH, { maxBytes: this.limits.indexBytes });
    if (!latest || !bytesEqual(raw.data, latest.data)) return blocked('index-changed');
    // A legacy anchor records the latest revision, not an exhaustive publication journal.
    // Only the locally verified reservation proves this namespace started empty
    // before publication; an old location remains incomplete without that receipt.
    return inventoryOwnedFiles(listing, {
      owner: this.owner, adapterScope: '', references, authenticatedRecords, foreignPaths: new Set(),
      // The setup receipt authenticates the reservation, not every publication
      // or auxiliary object written afterwards. No exhaustive verified journal
      // is currently maintained, so history remains explicitly incomplete.
      completeHistory: false,
    }, observed);
  }

  /**
   * Space my storage holds, by content type (spec "Error cases", quota full: "Space used by content
   * type"). Lists the storage (null when it cannot list, e.g. plain HTTPS); packs are typed from the
   * last verified index and this device's pack cache; files no index lists (left by an interrupted
   * write, or garbage not deleted yet) count as `other`. Sizes in bytes.
   */
  async spaceUsed(): Promise<SpaceUsed | null> {
    if (!this.storage.capabilities.list) return null;
    const files = await this.storage.list('');
    const byFile = new Map((this.index?.packs ?? []).map((p) => [p.file, p.hash]));
    const cache = this.packs();
    const out: SpaceUsed = { places: 0, document: 0, lists: 0, public: 0, photos: 0, keys: 0, other: 0, total: 0, files: files.length };
    for (const f of files) {
      out.total += f.size;
      out[spaceKind(f.path, byFile, cache)] += f.size;
    }
    return out;
  }

  // ------------------------------------------------------------------ pull

  /**
   * Reads my index, merges my other devices' document changes, adopts a new sharing key, merges the
   * vault. `full`: download the index even if its ETag is unchanged (coarse ETags), and list the files.
   */
  async pull(opts: { full?: boolean } = {}): Promise<PullResult> {
    const res: PullResult = {
      index: null, etag: null, cached: false, staleFiles: [], rolledBack: false, forked: false, imported: 0, missing: [], adoptedKey: false,
    };
    const prev = this.st.get<IndexState>('own:index');
    const fresh = !opts.full && !!prev && this.nowMs() - prev.checkedAt < (this.o.fullCheckMs ?? 600_000);
    let text: string;
    let etag: string;
    try {
      const f = await fetchSnapshot(this.storage, fresh && prev.etag && !prev.recheck ? prev.etag : null, { maxBytes: this.limits.indexBytes });
      if (!f.changed && prev) {
        text = prev.text;
        etag = f.etag;
        res.cached = true;
      } else if (f.changed) {
        text = new TextDecoder().decode(f.index);
        etag = f.etag;
      } else throw new NotFound(INDEX_PATH);
    } catch (e) {
      if (!(e instanceof NotFound)) throw e;
      this.current = null;
      await this.pullVault();
      return res;
    }
    // A device without a local anchor yet (restored from the recovery kit): the vault's anchor first.
    if (!this.st.get('own:anchor') && !this.vaultChecked) await this.pullVault();

    let index: SignedIndex | null;
    let stale: 'rolledBack' | 'forked' | null = null;
    if (this.current?.text === text) {
      index = this.current.index;
      if (this.current.rolledBack) stale = 'rolledBack';
      if (this.current.forked) stale = 'forked';
    } else {
      const anchor = this.anchor();
      const vo = { expectedOwner: this.owner, location: this.sharing.cert.location!, now: this.now(), retiredOwners: this.book.retiredOwners() };
      try {
        if (!isJson(text)) throw new DamagedIndex();
        index = verifyIndex(text, anchor ? { ...vo, lastSeen: anchor } : vo);
      } catch (e) {
        if (e instanceof DamagedIndex) {
          // Not even JSON: an index upload cut in the middle on a server that streams PUT bodies
          // into the target file (WsgiDAV, Nephele: T-202 fault tests). Nothing in it can be
          // trusted or used; publish again above the anchor, as for a stale index (my other
          // devices merge their own changes back from their local state when they next publish).
          stale = 'rolledBack';
          index = null;
        } else if (e instanceof RollbackError) {
          // An older index of mine (a restored backup, a stale copy, an index of an older rotation
          // signed by a device declared lost): it only tells us to publish again above our anchor.
          // Still check it is mine.
          stale = e.fork ? 'forked' : 'rolledBack';
          try {
            index = verifyIndex(text, vo);
          } catch {
            index = null;
          }
          // A fork: another index with the seq of our anchor, the other side of a compare-and-swap the
          // server did not make atomic (emulated HEAD + PUT, coarse ETags): both devices read back their
          // own index, and the one that was overwritten finds the other here. Signed under my current
          // certificate by a device it does not revoke, it is as trusted as the next index that device
          // would publish: merge it and build on it. Republishing from the local state alone would
          // delete the other device's changes from the storage until that device publishes again.
          if (stale === 'forked' && index && this.mergeableFork(index)) {
            stale = null;
            res.forkMerged = true;
          }
        } else if (e instanceof SignatureError && e.code === 'REVOKED') {
          // Signed by a device my certificate (the one in that index) revokes: overwrite it.
          stale = 'rolledBack';
          index = null;
        } else throw e;
      }
      if (index && !stale) {
        // Independently of the anchor: never trust an index of an older rotation than my
        // certificate, or one signed by a device my certificate revokes.
        if (index.sharing_cert.rotation < this.rot || this.sharing.cert.revoked_devices.includes(index.device_cert.device)) stale = 'rolledBack';
      }
    }
    // A revocation is master-signed: it counts whatever the index (a stale one cannot hold a newer one).
    if (index?.revoked_devices.includes(this.device.keys.id)) throw new DeviceRevokedError();
    res.etag = etag;
    if (stale) {
      res[stale] = true;
      res.staleFiles = index ? index.packs.map((p) => p.file) : [];
      this.current = { text, index, rolledBack: stale === 'rolledBack', forked: stale === 'forked' };
      this.st.set('own:index', { text, etag, checkedAt: this.nowMs() } satisfies IndexState);
      await this.pullVault();
      return res;
    }
    index = index!;
    if (index.sharing_cert.rotation > this.rot) {
      await this.fetchNewKey(index);
      res.adoptedKey = true;
    }
    res.index = index;

    // Packs I do not know yet (written by another device): open them with my keys.
    const cache = this.packs();
    // packs/: places packs; media/: my own document and manifest (friends never fetch media/ at sync) and photos.
    const listed = index.packs;
    const unknown = listed.filter((p) => {
      const info = cache[p.hash];
      return !info || (info.k === 'own-doc' && !this.st.getBytes(`own:doc:${p.hash}`));
    });
    // On a full check (and the first pull of a session), make sure the files I wrote are still there
    // (one listing per directory): a damaged storage is healed by the next publication.
    if ((!fresh || !this.checkedFiles) && this.storage.capabilities.list) {
      this.checkedFiles = true;
      const present = new Set<string>();
      for (const dir of ['packs/', 'media/']) for (const e of await this.storage.list(dir)) present.add(e.path);
      for (const p of listed) if (cache[p.hash] && !present.has(p.file)) res.missing.push(p.file);
    }
    const opened = await mapLimit(unknown, this.o.concurrency ?? 6, async (p) => {
      const max = p.file.startsWith('media/') ? this.limits.ownFileBytes : this.limits.packBytes;
      const g = await this.storage.get(p.file, { maxBytes: max });
      if (!g) return { p, info: null as PackInfo | null, update: null as Uint8Array | null };
      const c = this.classify(g.data, index, p);
      if (c.info?.k === 'photo' && this.o.media) {
        // A photo another device of mine uploaded: keep the file until my document (imported below)
        // gives its key; own devices sync photos, so it is not downloaded twice.
        this.o.media.put(p.hash, g.data, { owner: this.owner, kind: 'enc', mine: true });
      }
      return { p, ...c };
    });
    const updates: Uint8Array[] = [];
    for (const { p, info, update } of opened) {
      if (!info) {
        res.missing.push(p.file);
        continue;
      }
      cache[p.hash] = info;
      if (update) {
        this.st.setBytes(`own:doc:${p.hash}`, update);
        updates.push(update);
      }
    }
    // Merge my other devices' changes (Yjs updates commute; duplicates are no-ops).
    for (const u of updates) this.store.importChanges(u);
    res.imported = updates.length;
    if (updates.length) res.importedFrom = index.device_cert.device;
    if (this.o.media) {
      await listsReady();
      this.importOwnPhotos(index);
    }

    // Forget packs that are no longer listed.
    const listedHashes = new Set(listed.map((p) => p.hash));
    for (const h of Object.keys(cache)) {
      if (!listedHashes.has(h)) {
        delete cache[h];
        this.st.delete(`own:doc:${h}`);
      }
    }
    this.st.set('own:packs', cache);
    this.st.set('own:index', { text, etag, checkedAt: this.nowMs() } satisfies IndexState);
    this.current = { text, index };
    this.st.set('own:anchor', laterAnchor(this.st.get<IndexAnchor>('own:anchor'), indexAnchor(index)));
    this.remoteSnapshot(index, cache);
    await this.pullVault();
    return res;
  }

  /**
   * What a listed file of mine holds. `info: null` = treat it as missing (rewritten by the next
   * publication): served at the path of ANOTHER listed file (R-03). An unreadable pack (bad payload,
   * over a limit) is `other`: `build()` rewrites or drops it (R-12); only a newer payload version stops
   * the pull (another device of mine runs a newer app: do not overwrite what it wrote).
   */
  private classify(bytes: Uint8Array, index: SignedIndex, entry: IndexPackEntry): { info: PackInfo | null; update: Uint8Array | null } {
    let opened;
    try {
      opened = openPack(bytes, index, this.keys());
    } catch (e) {
      if (e instanceof DecryptionError && e.code === 'NO_MATCHING_KEY') return { info: entry.file.startsWith('media/') ? { k: 'photo' } : { k: 'other' }, update: null };
      throw e;
    }
    if (opened.file !== entry.file) return { info: null, update: null };
    // Opened with an older key: sealed before a rotation, rewrite it.
    const rot = this.sealedForCurrentKey(bytes, index) ? this.rot : -1;
    try {
      const { kind, body } = decodePayload(opened.payload, {
        maxBytes: { places: this.limits.placesPayloadBytes, lists: this.limits.placesPayloadBytes, manifest: this.limits.manifestPayloadBytes, 'own-doc': this.limits.ownDocPayloadBytes },
      });
      if (kind === 'lists') {
        const l = parseLists(body);
        const t = l.lists.length === 1 && isTombstone(l.lists[0]!) ? l.lists[0] : null;
        return { info: { k: 'lists', id: opened.id, rot, h: packHash(body), ...(t && isTombstone(t) && { tomb: { list: t.id, until: Date.parse(t.until) } }) }, update: null };
      }
      if (kind === 'places') {
        const items: Record<string, string> = {};
        for (const f of parsePlaces(body)) items[f.feature.id] = f.hash;
        return { info: { k: 'places', id: opened.id, rot, items }, update: null };
      }
      if (kind === 'own-doc') {
        if (body.length < 1 || (body[0] !== 1 && body[0] !== 2)) throw new PayloadError('own-doc: bad mode');
        return { info: { k: 'own-doc', id: opened.id, rot, mode: body[0] === 1 ? 'full' : 'delta', size: body.length - 1 }, update: body.subarray(1) };
      }
      const m = parseJsonBody(body) as { kind?: string; version?: number; packs?: Record<string, string>; aud?: unknown };
      if (m?.kind !== MANIFEST || m.version !== 1 || typeof m.packs !== 'object' || m.packs === null) throw new PayloadError('manifest: malformed');
      const aud: Record<string, string[]> = {};
      if (typeof m.aud === 'object' && m.aud !== null && !Array.isArray(m.aud)) {
        for (const [fp, keys] of Object.entries(m.aud as Record<string, unknown>)) {
          if (Array.isArray(keys) && keys.every((k) => typeof k === 'string') && fingerprint(keys as string[]) === fp) aud[fp] = keys as string[];
        }
      }
      return { info: { k: 'manifest', id: opened.id, rot, fps: m.packs, ...(Object.keys(aud).length && { aud }) }, update: null };
    } catch (e) {
      if (e instanceof PayloadError && e.unsupported) throw e;
      if (e instanceof PayloadError || e instanceof LimitError) return { info: { k: 'other' }, update: null };
      throw e;
    }
  }

  private sealedForCurrentKey(bytes: Uint8Array, index: SignedIndex): boolean {
    if (this.previousKeys.length === 0) return true;
    try {
      openPack(bytes, index, [this.sharing.keyPair]);
      return true;
    } catch {
      return false;
    }
  }

  /** Snapshot of what my listed own-document packs hold (cached per set of files). */
  private remoteSnapshot(index: SignedIndex, cache: Record<string, PackInfo>): Uint8Array | null {
    const docs = index.packs.filter((p) => cache[p.hash]?.k === 'own-doc').map((p) => p.hash).sort();
    if (docs.length === 0) return null;
    const set = fingerprint(docs);
    const cur = this.st.get<{ set: string; snapshot: string }>('own:remote');
    if (cur?.set === set) return unb64(cur.snapshot);
    const updates = docs.map((h) => this.st.getBytes(`own:doc:${h}`)).filter((u): u is Uint8Array => !!u);
    if (updates.length !== docs.length) return null;
    const snapshot = snapshotOfUpdates(updates);
    this.st.set('own:remote', { set, snapshot: b64(snapshot) });
    return snapshot;
  }

  private async fetchNewKey(index: SignedIndex): Promise<void> {
    const g = await this.storage.get(keyPath(this.device.keys.id), { maxBytes: 64 * 1024 });
    if (!g) throw new NeedsKeyError(index.sharing_cert.rotation);
    let k: SharingKey;
    try {
      k = openSharingKey(g.data, this.device.keys, { expectedOwner: this.owner, lastSeen: this.sharing.cert });
    } catch {
      throw new NeedsKeyError(index.sharing_cert.rotation);
    }
    if (k.cert.rotation < index.sharing_cert.rotation || k.cert.key !== index.sharing_cert.key) throw new NeedsKeyError(index.sharing_cert.rotation);
    this.adopt(k);
  }

  private adopt(k: SharingKey): void {
    if (k.cert.key !== this.sharing.cert.key) this.previousKeys = [this.sharing.keyPair, ...this.previousKeys].slice(0, 4);
    if (!bytesEqual(k.vaultDataKey, this.sharing.vaultDataKey)) {
      const old: PreviousVaultKey = { key: this.sharing.vaultDataKey, rotation: this.rot, revoked: [...this.sharing.cert.revoked_devices] };
      this.previousVaultKeys = [old, ...this.previousVaultKeys].slice(0, 4);
    }
    this.sharing = k;
    this.vaultDirty = true; // re-sealed with the new vault data key
    this.o.onSharingKey?.(k);
  }

  /**
   * Adopts a new sharing key (and vault data key), as the primary device does
   * after `issueSharingCert(…, { rotation: r + 1 })`, and seals it to my other
   * devices (`keys/<device>.bin`) so they pick it up at their next sync. The
   * next publication re-encrypts everything for the new key.
   */
  async rotate(k: SharingKey, devices: readonly DeviceCert[] = []): Promise<void> {
    for (const cert of devices) {
      if (cert.device === this.device.keys.id) continue;
      await this.storage.put(keyPath(cert.device), sealSharingKey(k, cert));
    }
    this.adopt(k);
  }

  // ------------------------------------------------------------------ vault

  private async pullVault(): Promise<void> {
    this.vaultChecked = true;
    const vs = this.st.get<{ etag: string | null; key: string }>('own:vault');
    const keyFp = fingerprint([b64(this.sharing.vaultDataKey)]);
    if (vs && vs.key !== keyFp) this.vaultDirty = true;
    const h = await this.storage.head(VAULT_PATH);
    if (!h) {
      this.st.set('own:vault', { etag: null, key: keyFp });
      this.vaultDirty = true;
      return;
    }
    if (vs?.etag === h.etag && vs.key === keyFp) return;
    const g = await this.storage.get(VAULT_PATH, { maxBytes: 16 * 1024 * 1024 });
    if (!g) return;
    let remote;
    let current = true;
    try {
      remote = openVault(g.data, this.owner, this.sharing.vaultDataKey);
    } catch {
      // Sealed with a vault data key I had before a rotation (R-10: another device of mine wrote it
      // before adopting the new one): merge it, but only when no device was revoked since, otherwise
      // it may come from the revoked device (spec "Loss and theft" step 1: start from our copy).
      const revoked = new Set(this.sharing.cert.revoked_devices);
      for (const pk of this.previousVaultKeys) {
        if (revoked.size !== pk.revoked.length || pk.revoked.some((d) => !revoked.has(d))) continue;
        try {
          remote = openVault(g.data, this.owner, pk.key);
          current = false;
          break;
        } catch {
          // next key
        }
      }
    }
    if (!remote) {
      // Sealed with another vault data key (a device that has not adopted the
      // current one, or damaged): start from our copy (spec "Loss and theft" step 1).
      this.st.set('own:vault', { etag: g.etag, key: keyFp });
      this.vaultDirty = true;
      return;
    }
    const merged = mergeBooks(this.book.records, remote, { revoked: this.sharing.cert.revoked_devices, now: this.nowMs() });
    this.book.records = merged;
    this.o.saveBook?.();
    this.vaultDirty ||= !current || !sameRecords(merged, remote);
    this.st.set('own:vault', { etag: g.etag, key: keyFp });
  }

  /** Marks the vault as changed locally (a contact added or edited). */
  touchVault(): void {
    this.vaultDirty = true;
  }

  async pushVault(): Promise<boolean> {
    if (!this.vaultDirty) return false;
    for (let attempt = 0; attempt < 4; attempt++) {
      const vs = this.st.get<{ etag: string | null; key: string }>('own:vault');
      const bytes = sealVault(this.book.records, this.sharing.vaultDataKey);
      try {
        const r = await this.storage.put(VAULT_PATH, bytes, vs?.etag ? { ifMatch: vs.etag } : { ifNoneMatch: '*' });
        this.st.set('own:vault', { etag: r.etag, key: fingerprint([b64(this.sharing.vaultDataKey)]) });
        this.vaultDirty = false;
        return true;
      } catch (e) {
        if (!(e instanceof PreconditionFailed)) throw e;
        this.st.set('own:vault', { etag: null, key: '' });
        await this.pullVault();
        this.vaultDirty = true;
      }
    }
    throw new PreconditionFailed(VAULT_PATH);
  }

  // ------------------------------------------------------------------ publish

  /** Pulls, then publishes what changed. Retries lost races (re-read in full, merge, republish). */
  async publish(opts: { force?: boolean } = {}): Promise<PublishReport> {
    await listsReady();
    let conflicts = 0;
    const orphans = new Set<string>(this.st.get<string[]>('own:garbage') ?? []);
    const raceCheck = this.storage.capabilities.conditionalWrites ? 0 : Math.max(0, this.o.raceCheckMs ?? 500);
    // Why each attempt was lost, for the error a stuck device shows ("412", "content", "read-back").
    const lost: string[] = [];
    for (let attempt = 1; attempt <= 5; attempt++) {
      // After a lost race, never trust an unchanged ETag (coarse ETags: the winner's index may have the same one).
      const pull = await this.pull({ full: attempt > 1 });
      // The vault first (R-09): my other devices compute their audiences from it, so a removed
      // contact must reach it before anything else is published.
      await this.pushVault();
      const items = readOwnItems(this.store.repo);
      const audiences = this.audiences(items);
      // Photos first (they must be uploaded before the packs that reference them are sealed); a full
      // storage only makes them wait: the text is published anyway (spec "Error cases", quota full).
      const photos = await this.preparePhotos(pull, items, audiences, (paths) => {
        for (const p of paths) orphans.add(p);
        this.st.set('own:garbage', [...orphans]);
      });
      const b = this.build(pull, items, audiences, photos);
      this.reconcilePublicAction(b.desiredPublicFile, pull.index, pull.index?.public?.hash ?? null);
      const verified = this.st.get<{ hash: string; location: string; owner: string; revision: number; indexDigest: string | null }>('own:public-verified');
      const photoReport: PhotosReport = { uploaded: photos.uploaded, renewed: photos.renewed, waiting: photos.waiting, dropped: photos.dropped, ...(photos.quota !== undefined && { quota: photos.quota }) };
      const report: PublishReport = {
        published: false, seq: pull.index?.seq ?? null, attempts: attempt, conflicts, packsWritten: b.writes.size,
        packsKept: b.kept, bytesUploaded: 0, filesDeleted: 0, ownDoc: b.ownDoc, pull, photos: photoReport,
      };
      if (!b.changed && !opts.force && pull.index) {
        const pending = this.st.get<{ action: 'publish' | 'withdraw' | 'uncertain' }>('own:public-pending');
        if (pending) report.publicActionRequired = pending.action;
        if (verified?.owner === this.owner && verified.location === this.sharing.cert.location &&
            verified.hash === pull.index.public?.hash && verified.indexDigest === signedIndexDigest(pull.index)) {
          this.st.set('own:public-verified-origin', { owner: this.owner, location: verified.location, hash: verified.hash });
          this.st.delete('own:public-verified');
          this.st.delete('own:public-pending');
          this.st.delete('own:public-pending:bytes');
          delete report.publicActionRequired;
        }
        return report;
      }
      // Interrupted write (spec "Error cases"): packs first, the index last. Until an index lists
      // them, the packs written now are garbage of this attempt, recorded before writing so that a
      // pass cut in the middle (network, quota) deletes them later instead of leaving them behind.
      for (const p of b.writes.keys()) orphans.add(p);
      this.st.set('own:garbage', [...orphans]);
      await mapLimit([...b.writes], this.o.concurrency ?? 6, async ([path, bytes]) => {
        report.bytesUploaded += bytes.length;
        try {
          await this.storage.put(path, bytes, { ifNoneMatch: '*' });
        } catch (e) {
          if (!(e instanceof PreconditionFailed)) throw e; // content-addressed: same name, same bytes
        }
      });
      const text = serialize(b.index);
      const bytes = utf8(text);
      let ok = true;
      try {
        // R-08: on servers with coarse ETags (Nextcloud, WsgiDAV: mtime in seconds + size) another
        // device's index can carry the ETag we based this attempt on, and If-Match would let us
        // overwrite it. Compare the content right before writing.
        const base = this.current?.text ?? null;
        if (pull.etag) {
          const cur = await this.storage.get(INDEX_PATH, { maxBytes: this.limits.indexBytes });
          if (!cur || base === null || new TextDecoder().decode(cur.data) !== base) {
            lost.push(!cur ? 'content:gone' : base === null ? 'content:no-base' : 'content');
            throw new PreconditionFailed(INDEX_PATH, { detail: 'index changed (content check)' });
          }
        }
        await this.storage.put(INDEX_PATH, bytes, pull.etag ? { ifMatch: pull.etag, contentType: 'application/json' } : { ifNoneMatch: '*', contentType: 'application/json' });
        let back = await this.storage.get(INDEX_PATH, { maxBytes: this.limits.indexBytes });
        ok = !!back && bytesEqual(back.data, bytes);
        if (!ok) lost.push(back ? 'read-back' : 'read-back:gone');
        if (ok && raceCheck > 0) {
          // Emulated conditions (HEAD, then PUT): a device whose check passed before our PUT can still
          // overwrite our index after our read-back. Most such writes land within a request or two;
          // read once more before anything is committed or deleted.
          await sleep(raceCheck * (0.5 + 0.5 * Math.random()));
          back = await this.storage.get(INDEX_PATH, { maxBytes: this.limits.indexBytes });
          ok = !!back && bytesEqual(back.data, bytes);
          if (!ok) lost.push('recheck');
        }
        if (ok) {
          // The next pull reads the index in full once (a later lost update may carry our ETag).
          this.st.set('own:index', { text, etag: back!.etag, checkedAt: this.nowMs(), recheck: true } satisfies IndexState);
        }
      } catch (e) {
        if (!(e instanceof PreconditionFailed)) throw e;
        if (lost.length < attempt) {
          // The ETag we sent and the one the server has now (shapes only: a proxy may rewrite them).
          let now = '?';
          if (pull.etag) {
            try {
              now = etagShape((await this.storage.head(INDEX_PATH))?.etag);
            } catch {
              // diagnostics only
            }
          }
          lost.push(pull.etag ? `412 sent=${etagShape(pull.etag)} now=${now}` : 'exists');
        }
        ok = false;
      }
      if (!ok) {
        conflicts++;
        for (const p of b.writes.keys()) orphans.add(p);
        this.st.set('own:garbage', [...orphans]);
        // Two devices retrying in step would meet again: a random pause on non-atomic storages.
        if (raceCheck > 0) await sleep(raceCheck * Math.random());
        continue;
      }
      // Committed.
      // Files of my document listed by the index this attempt was built on, and by my previous
      // publication, under my current key (after a rotation the old files go at once).
      const before = this.packs();
      const docFiles = (packs: readonly IndexPackEntry[], cache: Record<string, PackInfo>) => packs.filter((p) => cache[p.hash]?.k === 'own-doc').map((p) => p.file);
      const lastDocs = this.st.get<{ rot: number; files: string[] }>('own:docs');
      const priorDocs = new Set([
        ...(pull.index?.sharing_cert.rotation === this.rot ? docFiles(pull.index.packs, before) : []),
        ...(lastDocs?.rot === this.rot ? lastDocs.files : []),
      ]);
      this.current = { text, index: b.index };
      const currentPublicAction = this.st.get<Record<string, unknown>>('own:public-pending');
      if (currentPublicAction) this.st.set('own:public-pending', {
        ...currentPublicAction, revision: b.index.seq, indexDigest: packHash(bytes),
      });
      const anchor = indexAnchor(b.index);
      this.st.set('own:anchor', anchor);
      const inVault = this.book.ownAnchor();
      this.book.noteOwnAnchor(anchor);
      this.o.saveBook?.();
      if (!inVault || inVault.sharing_cert.rotation !== anchor.sharing_cert.rotation || anchor.seq - inVault.seq >= OWN_ANCHOR_STEP) this.vaultDirty = true;
      this.st.set('own:packs', b.cache);
      for (const [h, u] of b.docBytes) this.st.setBytes(`own:doc:${h}`, u);
      if (b.snapshot) {
        const docs = b.index.packs.filter((p) => b.cache[p.hash]?.k === 'own-doc').map((p) => p.hash).sort();
        this.st.set('own:remote', { set: fingerprint(docs), snapshot: b64(b.snapshot) });
      }
      const listed = new Set(b.index.packs.map((p) => p.file));
      const last = this.st.get<string[]>('own:published') ?? [];
      // Files of a stale index (a rolled-back copy, a fork, a revoked device's) are superseded too.
      const garbage = [...new Set([...b.drop, ...last, ...orphans, ...pull.staleFiles])]
        .filter((f) => f !== PUBLIC_LISTS_PATH && !listed.has(f));
      // Files of my document that this publication supersedes are deleted by the next one, not now:
      // on a server without atomic compare-and-swap another device's index built on the same base can
      // still replace ours after every check we can make, and it lists them (the storage alone must
      // always hold my whole document). They are sealed to my key only, so keeping them one more
      // publication shows nothing to anyone; everything else (friends' packs, photos re-sealed because
      // someone lost access) is deleted at once.
      const deferred = garbage.filter((f) => priorDocs.has(f));
      // Older versions could put the raw fixed path in the ordinary garbage
      // queue. Never let a generic retry delete it: it may contain other
      // public lists, and old devices may still write it.
      const left: string[] = [...deferred, ...(orphans.has(PUBLIC_LISTS_PATH) ? [PUBLIC_LISTS_PATH] : [])];
      await mapLimit(garbage.filter((f) => !priorDocs.has(f)), this.o.concurrency ?? 6, async (f) => {
        try {
          await this.storage.delete(f);
          report.filesDeleted++;
        } catch {
          left.push(f);
        }
      });
      this.st.set('own:garbage', left);
      this.st.set('own:published', [...listed]);
      this.st.set('own:docs', { rot: this.rot, files: docFiles(b.index.packs, b.cache) });
      for (const f of listed) this.pendingPhotos.delete(f);
      for (const h of Object.keys(b.cache)) if (!b.index.packs.some((p) => p.hash === h)) this.st.delete(`own:doc:${h}`);
      await this.pushVault();
      report.published = true;
      report.seq = b.index.seq;
      report.conflicts = conflicts;
      const publicPending = this.st.get<{ action: 'publish' | 'withdraw'; state: string }>('own:public-pending');
      if (publicPending?.state === 'action-required') {
        report.publicActionRequired = publicPending.action;
      }
      if (verified?.hash === (b.index.public?.hash ?? '') && verified.owner === this.owner &&
          verified.location === this.sharing.cert.location) {
        this.st.set('own:public-verified-origin', { owner: this.owner, location: verified.location, hash: verified.hash });
        this.st.set('own:public-last-origin', {
          owner: this.owner, location: verified.location, url: certifiedPublicUrl(verified.location), hash: verified.hash,
        });
        this.st.delete('own:public-verified');
        this.st.delete('own:public-pending');
        this.st.delete('own:public-pending:bytes');
      }
      return report;
    }
    throw new PreconditionFailed(INDEX_PATH, { detail: `lost the race too many times: ${lost.join(', ')}` });
  }

  /** Durable manual-publication payload and current origin URL, if configured. */
  pendingPublicPublication(): {
    id: string;
    action: 'publish' | 'withdraw' | 'uncertain';
    state: 'action-required' | 'verified' | 'origin-confirmed' | 'uncertain';
    hash: string | null;
    path: string;
    url: string | null;
    bytes: Uint8Array;
  } | null {
    const pending = this.st.get<{
      id: string;
      owner: string;
      location: string;
      action: 'publish' | 'withdraw' | 'uncertain';
      state: 'action-required' | 'verified' | 'origin-confirmed' | 'uncertain';
      hash: string | null;
      path: string;
      url: string | null;
      bytesHash: string | null;
      exposed?: boolean;
    }>('own:public-pending');
    if (!pending) return null;
    const bytes = this.st.getBytes('own:public-pending:bytes') ?? new Uint8Array();
    if (pending.bytesHash !== (bytes.length ? publicEntry(bytes, PUBLIC_LISTS_NAME).hash : null)) {
      return { ...pending, action: 'uncertain', state: 'uncertain', bytes: new Uint8Array(), url: pending.url };
    }
    if (pending.owner !== this.owner || !pending.location || pending.action === 'publish' && pending.location !== this.sharing.cert.location) {
      return { ...pending, action: 'uncertain', state: 'uncertain', bytes: new Uint8Array(), url: pending.url };
    }
    return {
      ...pending,
      bytes,
    };
  }

  /** Explicit user export; marks the fixed-path payload as possibly escaped. */
  exportPendingPublicFile(id: string): Uint8Array {
    const pending = this.pendingPublicPublication();
    if (!pending || pending.id !== id || pending.action !== 'publish' || pending.state === 'uncertain') {
      throw new Error('Public export is stale; synchronize and review the current action.');
    }
    const desired = buildPublicLists(this.store.repo, readOwnItems(this.store.repo), {
      owner: this.owner, tagNames: this.book.publicTagNames(), ...(this.o.author && { author: this.o.author }),
    });
    if (!desired || !bytesEqual(desired, pending.bytes) || publicEntry(desired, PUBLIC_LISTS_NAME).hash !== pending.hash) {
      throw new Error('Public audience changed; synchronize before exporting.');
    }
    const record = this.st.get<Record<string, unknown>>('own:public-pending');
    this.st.set('own:public-pending', { ...record, exposed: true });
    return pending.bytes.slice();
  }

  /** Verify manually uploaded GeoJSON at its anonymous origin, bounded and cache-bypassed. */
  async verifyPendingPublicAction(id: string, fetcher: typeof fetch = this.o.publicFetch ?? fetch): Promise<'verified' | 'origin-confirmed'> {
    const pending = this.st.get<{
      id: string; owner: string; location: string; url: string | null; indexDigest: string | null;
      action: 'publish' | 'withdraw'; state: string; hash: string | null;
      bytesHash: string | null; exposed?: boolean; revision?: number;
    }>('own:public-pending');
    if (!pending || pending.id !== id || !pending.url || pending.owner !== this.owner) throw new Error('Public action is stale; synchronize and review the current action.');
    if (pending.url !== certifiedPublicUrl(pending.location)) throw new Error('Public action URL does not match the certified origin.');
    if (pending.action === 'publish' && pending.location !== this.sharing.cert.location) throw new Error('Storage location changed; synchronize before verifying publication.');
    const desiredBefore = buildPublicLists(this.store.repo, readOwnItems(this.store.repo), {
      owner: this.owner, tagNames: this.book.publicTagNames(), ...(this.o.author && { author: this.o.author }),
    });
    if (pending.action === 'withdraw' && desiredBefore) throw new Error('A public list is still in the desired audience; synchronize before verifying withdrawal.');
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12_000);
    try {
      const response = await fetcher(pending.url, {
        method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'manual',
        referrerPolicy: 'no-referrer', headers: { Accept: 'application/geo+json, application/json', 'Cache-Control': 'no-cache' },
        signal: ctl.signal,
      });
      if (response.redirected || (response.url && new URL(response.url).href !== new URL(pending.url).href)) {
        await response.body?.cancel();
        throw new Error('Anonymous read-back redirected away from the certified URL.');
      }
      if (pending.action === 'withdraw' && (response.status === 404 || response.status === 410)) {
        if (pending.location !== this.sharing.cert.location) {
          this.st.set('own:public-pending', { ...pending, state: 'origin-confirmed', verifiedAt: this.nowMs(), uncertain: true });
          return 'origin-confirmed';
        }
        const remote = await this.storage.get(INDEX_PATH, { maxBytes: this.limits.indexBytes });
        if (!remote) throw new Error('Signed index disappeared during withdrawal verification.');
        const latest = verifyIndex(remote.data, { expectedOwner: this.owner, location: pending.location, now: this.now() });
        if (latest.seq !== pending.revision || packHash(remote.data) !== pending.indexDigest || latest.public) throw new Error('Signed index digest/revision/audience changed during withdrawal verification.');
        const latestDesired = buildPublicLists(this.store.repo, readOwnItems(this.store.repo), {
          owner: this.owner, tagNames: this.book.publicTagNames(), ...(this.o.author && { author: this.o.author }),
        });
        if (latestDesired) throw new Error('Public audience changed during withdrawal verification.');
        this.st.set('own:public-pending', { ...pending, state: 'origin-confirmed', verifiedAt: this.nowMs(), uncertain: true });
        return 'origin-confirmed';
      }
      if (pending.action !== 'publish' || response.status !== 200) {
        await response.body?.cancel();
        throw new Error(`Anonymous origin returned HTTP ${response.status}; action remains unconfirmed.`);
      }
      const max = 10_000_000;
      const announced = Number(response.headers.get('content-length') ?? '0');
      if (Number.isFinite(announced) && announced > max) {
        await response.body?.cancel();
        throw new Error('Public file exceeds the verification size limit.');
      }
      if (!response.body) throw new Error('This runtime cannot perform bounded public-file verification.');
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > max) {
          await reader.cancel();
          throw new Error('Public file exceeds the verification size limit.');
        }
        chunks.push(value);
      }
      const actual = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) { actual.set(chunk, offset); offset += chunk.length; }
      const expected = this.st.getBytes('own:public-pending:bytes');
      if (!expected || !bytesEqual(actual, expected) || publicEntry(actual, PUBLIC_LISTS_NAME).hash !== pending.hash) {
        throw new Error('The anonymous origin does not serve the exact pending GeoJSON; action remains unconfirmed.');
      }
      const currentDesired = buildPublicLists(this.store.repo, readOwnItems(this.store.repo), {
        owner: this.owner, tagNames: this.book.publicTagNames(), ...(this.o.author && { author: this.o.author }),
      });
      if (!currentDesired || !bytesEqual(currentDesired, expected) || this.sharing.cert.location !== pending.location) {
        throw new Error('Desired audience or certified location changed during verification; synchronize and review the new action.');
      }
      const remote = await this.storage.get(INDEX_PATH, { maxBytes: this.limits.indexBytes });
      if (!remote) throw new Error('Signed index disappeared during public verification.');
      const latest = verifyIndex(remote.data, { expectedOwner: this.owner, location: pending.location, now: this.now() });
       if (latest.seq !== pending.revision || packHash(remote.data) !== pending.indexDigest || latest.sharing_cert.location !== pending.location) {
        throw new Error('Owner index changed during verification; sync and verify the current action again.');
      }
      if ((this.current?.index?.seq ?? 0) !== (pending.revision ?? 0) ||
          (this.current?.text ? packHash(utf8(this.current.text)) : null) !== pending.indexDigest) {
        throw new Error('Signed index revision changed during verification; synchronize and review the new action.');
      }
      const latestPending = this.st.get<{ id: string; hash: string; bytesHash: string; indexDigest: string | null }>('own:public-pending');
      const finalDesired = buildPublicLists(this.store.repo, readOwnItems(this.store.repo), {
        owner: this.owner, tagNames: this.book.publicTagNames(), ...(this.o.author && { author: this.o.author }),
      });
      if (latestPending?.id !== pending.id || latestPending.hash !== pending.hash || !finalDesired ||
          publicEntry(finalDesired, PUBLIC_LISTS_NAME).hash !== pending.hash) {
        throw new Error('Public action changed while verification was pending; synchronize and retry.');
      }
      this.st.set('own:public-verified', {
        owner: pending.owner, location: pending.location, hash: pending.hash!,
        revision: pending.revision ?? 0, indexDigest: pending.indexDigest,
      });
      this.st.set('own:public-pending', { ...pending, state: 'verified', verifiedAt: this.nowMs() });
      return 'verified';
    } finally {
      clearTimeout(timer);
    }
  }

  pendingPublicOrigins(): { id: string; url: string | null; state: 'uncertain' | 'origin-confirmed'; hash: string | null }[] {
    return (this.st.get<Record<string, unknown>[]>('own:public-origins') ?? []).map((r) => ({
      id: String(r.id ?? ''), url: typeof r.url === 'string' ? r.url : null,
      state: r.state === 'origin-confirmed' ? 'origin-confirmed' : 'uncertain',
      hash: typeof r.hash === 'string' ? r.hash : null,
    }));
  }

  publicWriterRisk(): { location: string; url: string | null; state: 'unfenced' } | null {
    return this.st.get<{ location: string; url: string | null; state: 'unfenced' }>('own:public-writer-risk') ?? null;
  }

  /** Verify an old certified origin after manual removal; this never fences stale writers. */
  async verifyOldPublicOrigin(id: string, fetcher: typeof fetch = this.o.publicFetch ?? fetch): Promise<'origin-confirmed' | 'uncertain'> {
    const origins = this.st.get<Record<string, unknown>[]>('own:public-origins') ?? [];
    const action = origins.find((r) => r.id === id);
    if (!action || action.owner !== this.owner || typeof action.location !== 'string' ||
        typeof action.url !== 'string' || action.url !== certifiedPublicUrl(action.location)) {
      throw new Error('Old public origin URL is missing or does not match its stored certified location.');
    }
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12_000);
    try {
      const response = await fetcher(action.url, {
        method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'manual',
        referrerPolicy: 'no-referrer', headers: { 'Cache-Control': 'no-cache' }, signal: ctl.signal,
      });
      const exact = !response.redirected && (!response.url || new URL(response.url).href === new URL(action.url).href);
      const state = exact && (response.status === 404 || response.status === 410) ? 'origin-confirmed' : 'uncertain';
      if (state !== 'origin-confirmed') await response.body?.cancel();
      origins[origins.indexOf(action)] = { ...action, state, verifiedAt: this.nowMs(), uncertain: true };
      this.st.set('own:public-origins', origins);
      return state;
    } finally {
      clearTimeout(timer);
    }
  }

  private reconcilePublicAction(desired: Uint8Array | null, previous: SignedIndex | null, previousHash: string | null): void {
    const location = this.sharing.cert.location;
    if (!location) return;
    const lastOrigin = this.st.get<{ owner: string; location: string; url: string | null; hash: string }>('own:public-last-origin');
    if (lastOrigin && lastOrigin.owner === this.owner && lastOrigin.location !== location) {
      this.st.set('own:public-writer-risk', { location: lastOrigin.location, url: lastOrigin.url, state: 'unfenced', since: this.nowMs() });
      const origins = this.st.get<Record<string, unknown>[]>('own:public-origins') ?? [];
      const id = `published-origin:${lastOrigin.owner}:${lastOrigin.location}:${lastOrigin.hash}`;
      if (!origins.some((r) => r.id === id)) {
        this.st.set('own:public-origins', [...origins, {
          id, owner: lastOrigin.owner, location: lastOrigin.location, url: lastOrigin.url,
          hash: lastOrigin.hash, action: 'withdraw', state: 'uncertain', bytesHash: null,
        }]);
      }
    } else if (previous?.public && !lastOrigin) {
      // Remember the certified origin for a future move/unshare; this is
      // tracking evidence only, not a read-back or withdrawal confirmation.
      this.st.set('own:public-last-origin', {
        owner: this.owner, location, url: certifiedPublicUrl(location), hash: previous.public.hash,
      });
    }
    const previousDigest = previous ? signedIndexDigest(previous) : null;
    const verified = this.st.get<{ owner: string; location: string; hash: string; revision: number; indexDigest: string | null }>('own:public-verified');
    if (verified && (verified.owner !== this.owner || verified.location !== location ||
        verified.revision !== (previous?.seq ?? 0) || verified.indexDigest !== previousDigest)) {
      this.st.delete('own:public-verified');
      const pendingRecord = this.st.get<Record<string, unknown>>('own:public-pending');
      if (pendingRecord?.state === 'verified') this.st.set('own:public-pending', { ...pendingRecord, state: 'action-required' });
    }
    const url = certifiedPublicUrl(location);
    let existing = this.st.get<{ id: string; owner: string; location: string; url: string | null; action: string; hash: string | null; exposed?: boolean }>('own:public-pending');
    if (existing && (!existing.owner || !existing.location)) {
      // Prior builds stored only bytes/hash. Their payload may already have
      // been copied or uploaded, and its origin cannot safely be inferred
      // from today's storage configuration.
      const origins = this.st.get<Record<string, unknown>[]>('own:public-origins') ?? [];
      origins.push({
        ...existing, id: `legacy-public:${this.owner}:${this.nowMs()}`,
        owner: this.owner, action: 'withdraw', state: 'uncertain', bytesHash: null,
        url: typeof existing.url === 'string' ? existing.url : null,
      });
      this.st.set('own:public-origins', origins);
      this.st.delete('own:public-pending');
      this.st.delete('own:public-pending:bytes');
      existing = undefined;
    }
    if (existing && existing.location !== location) {
      if (existing.exposed || previous?.public || existing.action === 'withdraw') {
        const old = this.st.get<Record<string, unknown>[]>('own:public-origins') ?? [];
        old.push({ ...existing, id: `${existing.id}:old-origin`, action: 'withdraw', state: 'uncertain', bytesHash: null, hash: previous?.public?.hash ?? existing.hash });
        this.st.set('own:public-origins', old);
      }
      this.st.delete('own:public-pending');
      this.st.delete('own:public-pending:bytes');
    }
    const current = this.st.get<{ id: string; location: string; hash: string | null; action: string; state: string; exposed?: boolean }>('own:public-pending');
    const desiredHash = desired ? publicEntry(desired, PUBLIC_LISTS_NAME).hash : null;
    const receipt = this.st.get<{ owner: string; location: string; hash: string }>('own:public-verified-origin');
    const originConfirmed = desiredHash !== null && receipt?.owner === this.owner &&
      receipt.location === location && receipt.hash === desiredHash;
    if (desiredHash === previousHash && !current && originConfirmed) return;
    if (desiredHash === previousHash && current?.action === 'publish' && !current.exposed) {
        this.st.delete('own:public-pending');
        this.st.delete('own:public-pending:bytes');
      return;
    }
    const action = desired ? 'publish' : 'withdraw';
    if ((previousHash || existing?.exposed) && (previousHash !== desiredHash || existing?.hash !== desiredHash)) {
      // Replacing a shared fixed path cannot fence an older binary with the
      // same credentials. Keep this warning after successful read-back too.
      this.st.set('own:public-writer-risk', { location, url, state: 'unfenced', since: this.nowMs() });
    }
    const bytes = action === 'publish' ? desired! : new Uint8Array();
    const id = `${this.owner}:${location}:${desiredHash ?? 'withdraw'}`;
    if (current?.id === id && (current.state === 'verified' || current.state === 'origin-confirmed' || current.state === 'uncertain')) return;
    // Byte payload and metadata are linked by the content hash; a torn write is
    // detected by pendingPublicPublication and can never be offered for export.
    this.st.setBytes('own:public-pending:bytes', bytes);
    this.st.set('own:public-pending', {
      id, owner: this.owner, location, url, path: PUBLIC_LISTS_PATH, action,
      hash: desiredHash ?? previous?.public?.hash ?? current?.hash ?? null,
      bytesHash: bytes.length ? publicEntry(bytes, PUBLIC_LISTS_NAME).hash : null,
      indexDigest: previousDigest,
      revision: previous?.seq ?? 0,
      state: current?.id === id ? current.state : 'action-required',
      updatedAt: this.nowMs(), exposed: current?.id === id ? current.exposed : false,
    });
  }

  /** Builds the next index from the local state and what the pull found (synchronous). */
  // ------------------------------------------------------------------ photos (T-111b)

  /** My photos with their save (trashed ones included: my devices keep them while restorable). */
  private photoRows(): (MediaRecord & { placeId: string; trashed: boolean })[] {
    const repo = this.store.repo;
    const saves = repo.db.all<{ id: string; place_id: string; deleted_at: number | null }>(
      `SELECT s.id, s.place_id, s.deleted_at FROM saves s WHERE s.owner_id = ? AND EXISTS (SELECT 1 FROM media m WHERE m.save_id = s.id) ORDER BY s.place_id`,
      [repo.meId],
    );
    return saves.flatMap((s) => repo.getMedia(s.id).map((m) => ({ ...m, placeId: s.place_id, trashed: s.deleted_at !== null })));
  }

  /** Recipient sets known for photo keys: the current manifest's, then this device's. */
  private photoAudiences(prev: SignedIndex | null): Record<string, string[]> {
    const cache = this.packs();
    const out: Record<string, string[]> = { ...(this.st.get<Record<string, string[]>>('own:aud') ?? {}) };
    for (const p of prev?.packs ?? []) {
      const i = cache[p.hash];
      if (i?.k === 'manifest' && i.rot === this.rot && i.aud) Object.assign(out, i.aud);
    }
    return out;
  }

  /** Fetches one of my uploaded images from my storage (`which`: full or thumb), checked against its content hash. */
  async fetchOwnImage(index: SignedIndex, upload: { key: string; full: string; thumb: string }, which: 'full' | 'thumb', expected: string | null): Promise<Uint8Array | null> {
    const h = which === 'full' ? upload.full : upload.thumb;
    const path = mediaPath(h);
    const g = await this.storage.get(path, { maxBytes: mediaFileBytes(which === 'full' ? this.limits.photoBytes : this.limits.thumbBytes) });
    if (!g) return null;
    await listsReady();
    const img = openPhoto(g.data, index, photoKeyPair(upload.key), path, { maxBytes: which === 'full' ? this.limits.photoBytes : this.limits.thumbBytes });
    if (expected !== null && imageHash(img) !== expected) throw new DecryptionError(`${path}: not the image my document names`, 'DECRYPT');
    return img;
  }

  /**
   * After a pull: the photo files my other devices uploaded (kept encrypted by the pull) are opened
   * with the keys my document now holds and stored as my photos; files no photo of mine references
   * any more are forgotten.
   */
  private importOwnPhotos(index: SignedIndex): void {
    const media = this.o.media;
    if (!media) return;
    const enc = new Set(media.ids({ kind: 'enc', owner: this.owner }));
    if (enc.size === 0) return;
    for (const m of this.photoRows()) {
      const u = m.upload;
      if (!u) continue;
      for (const [h, id, kind] of [[u.full, m.file, 'full'], [u.thumb, m.thumb ?? null, 'thumb']] as const) {
        if (!enc.has(h)) continue;
        enc.delete(h);
        const bytes = media.get(h)?.bytes;
        media.delete(h);
        if (!bytes || id === null) continue;
        try {
          const img = openPhoto(bytes, index, photoKeyPair(u.key), mediaPath(h), { maxBytes: kind === 'full' ? this.limits.photoBytes : this.limits.thumbBytes });
          if (imageHash(img) !== id) continue;
          media.put(id, img, { owner: this.owner, kind, mine: true, mime: m.mime ?? null });
        } catch {
          // damaged or not the photo my document names: fetched again when needed
        }
      }
    }
    // Encrypted files no photo of mine uses (removed, or a key renewed since): not needed.
    for (const h of enc) media.delete(h);
  }

  /**
   * Makes every photo of mine available on my storage under a key that only its current readers
   * have (spec "Direct recipient": a photo key is renewed when someone loses access), before the
   * places packs that reference them are sealed:
   *
   * - not uploaded yet: sealed to a new photo key and uploaded (needs the image on this device);
   * - its readers grew (a friend added): nothing uploaded, the key's recipient set is extended;
   * - someone lost access (a friend removed, an invitation accepted or expired, a list restriction,
   *   the save made private, a device declared lost, which changes my sharing key): re-sealed under
   *   a new key; the old files are no longer listed and are deleted after the publication;
   * - the storage is full: the photo waits (`quota`) and the text is published without it. A photo
   *   whose key must be renewed and cannot be stops being listed until it is uploaded again;
   * - its key must be renewed (or its files are gone) and no image can be had on this device: the
   *   photo is removed from my document (`dropped`, review photos F-07). A photo never uploaded and
   *   not on this device waits for the device that has it.
   *
   * Returns the media files to list, the friends' references per place and the recipient sets of
   * the photo keys (written in my manifest, so all my devices make the same decision).
   */
  private async preparePhotos(pull: PullResult, items: readonly OwnItem[], audiences: Map<string, Audience>, noteGarbage: (paths: string[]) => void): Promise<PhotoPlan> {
    const plan: PhotoPlan = { files: new Map(), refs: new Map(), aud: {}, uploaded: 0, renewed: 0, waiting: 0, dropped: 0 };
    const rows = this.photoRows();
    if (rows.length === 0) return plan;
    await listsReady();
    const stale = pull.rolledBack || pull.forked;
    const prev = stale ? null : pull.index;
    const missing = new Set(pull.missing);
    const listed = new Set((prev?.packs ?? []).map((p) => p.file).filter((f) => !missing.has(f)));
    const reg = this.photoAudiences(prev);
    const me = audienceOf([this.sharing.cert.key]);
    const live = new Set(items.map((i) => i.placeId));
    const media = this.o.media;
    const present = async (u: { full: string; thumb: string }): Promise<boolean> => {
      const paths = [mediaPath(u.full), mediaPath(u.thumb)];
      if (paths.every((p) => listed.has(p) || this.pendingPhotos.has(p))) return true;
      // Uploaded by an earlier pass of this device that did not commit (or listed by an index I could
      // not build on): there only if the storage has both files.
      for (const p of paths) if (!listed.has(p) && !(await this.storage.head(p))) return false;
      return true;
    };
    await mapLimit(rows, this.o.concurrency ?? 6, async (m) => {
      const aud = m.trashed || !live.has(m.placeId) ? null : (audiences.get(m.placeId) ?? me);
      let u = m.upload ?? null;
      const there = u ? await present(u) : false;
      let renew = false;
      if (u && there && aud && u.fp !== aud.fp) {
        const exposed = reg[u.fp!];
        if (!exposed || exposed.some((k) => !aud.keys.includes(k))) renew = true;
        else {
          // Readers only added: the key's recipient set grows, nothing to upload.
          reg[aud.fp] = aud.keys;
          u = { ...u, fp: aud.fp };
          this.store.setMediaUpload(m.placeId, m.id, { key: u.key, full: u.full, thumb: u.thumb, fp: aud.fp });
        }
      }
      if (!u || !there || renew) {
        const stop = () => {
          // The old key may be known beyond the current readers (or its files are gone): stop using it.
          if (u) this.store.setMediaUpload(m.placeId, m.id, null);
          plan.waiting++;
        };
        let full = media?.get(m.file)?.bytes;
        let thumb = m.thumb ? media?.get(m.thumb)?.bytes : undefined;
        if ((!full || !thumb) && u && there && prev && m.thumb) {
          // Renewal on a device that never opened the photo: fetch it with the old key (network
          // errors abort the publication: nothing is lost, it is tried again).
          full ??= (await this.fetchOwnImage(prev, u, 'full', m.file)) ?? undefined;
          thumb ??= (await this.fetchOwnImage(prev, u, 'thumb', m.thumb)) ?? undefined;
          if (full) media?.put(m.file, full, { owner: this.owner, kind: 'full', mine: true, mime: m.mime ?? null });
          if (thumb) media?.put(m.thumb, thumb, { owner: this.owner, kind: 'thumb', mine: true, mime: m.mime ?? null });
        }
        if ((!full || !thumb) && u) {
          // Must be re-sealed (someone lost access, or its files are gone) and this device can get no
          // image: neither a local copy nor, from a stale index (rollback, fork), the old files. The
          // old key may be known beyond the current readers, so the photo is dropped from my document
          // (review photos F-07, product decision: privacy wins over keeping it). Every device and
          // friend then forgets it cleanly: no row, no cache entry, no tile, nothing to retry.
          this.store.removeMedia(m.placeId, m.id, { quiet: true });
          for (const id of [m.file, m.thumb]) if (id && !this.store.repo.db.get(`SELECT 1 AS x FROM media WHERE file = ? OR thumb = ?`, [id, id])) media?.delete(id);
          plan.dropped++;
          return;
        }
        if (!full || !thumb || plan.quota !== undefined) return stop();
        const key = newPhotoKey();
        const kp = photoKeyPair(key);
        const a = aud ?? me;
        const sf = sealPhoto(this.owner, full, kp);
        const sth = sealPhoto(this.owner, thumb, kp);
        noteGarbage([sf.file, sth.file]);
        try {
          for (const x of [sth, sf]) {
            try {
              await this.storage.put(x.file, x.bytes, { ifNoneMatch: '*' });
            } catch (e) {
              if (!(e instanceof PreconditionFailed)) throw e; // content-addressed: same name, same bytes
            }
          }
        } catch (e) {
          if (classifyError(e, 'own').kind !== 'quota') throw e;
          plan.quota ??= e;
          return stop();
        }
        this.pendingPhotos.add(sf.file);
        this.pendingPhotos.add(sth.file);
        reg[a.fp] = a.keys;
        u = { key, full: sf.hash, thumb: sth.hash, fp: a.fp };
        this.store.setMediaUpload(m.placeId, m.id, u as { key: string; full: string; thumb: string; fp: string });
        plan.uploaded++;
        if (renew) plan.renewed++;
      }
      for (const h of [u.full, u.thumb]) plan.files.set(mediaPath(h), { file: mediaPath(h), hash: h });
      plan.aud[u.fp!] = reg[u.fp!] ?? (aud ?? me).keys;
      // Friends: only photos of a save they can read, in a format and size readers accept.
      if (aud && audiences.has(m.placeId) && isPhotoType(m.mime) && okSide(m.width) && okSide(m.height)) {
        let l = plan.refs.get(m.placeId);
        if (!l) plan.refs.set(m.placeId, (l = []));
        l.push({ id: m.id, key: u.key, full: u.full, thumb: u.thumb, type: m.mime, w: m.width!, h: m.height!, created: new Date(m.createdAt).toISOString() });
      }
    });
    for (const l of plan.refs.values()) l.sort((a, b) => (a.created < b.created ? -1 : a.created > b.created ? 1 : a.id < b.id ? -1 : 1));
    return plan;
  }

  private audiences(items: readonly OwnItem[]): Map<string, Audience> {
    const repo = this.store.repo;
    return computeAudiences(items, {
      myCert: this.sharing.cert,
      contacts: this.book.contacts(),
      invitations: this.book.invitations(),
      listItems: (id) => repo.listItems(id),
      now: this.now(),
    });
  }

  private build(pull: PullResult, items: readonly OwnItem[], audiences: Map<string, Audience>, photos: PhotoPlan) {
    // A stale index (rollback, fork, older rotation) is never built upon: everything is rewritten
    // from the local state, above the anchor (R-01).
    const stale = pull.rolledBack || pull.forked;
    const prev = stale ? null : pull.index;
    const repo = this.store.repo;
    const now = this.now();
    const newId = this.o.newId ?? randomLogicalId;
    const cache: Record<string, PackInfo> = { ...this.packs() };
    const missing = new Set(pull.missing);
    const listed = (prev?.packs ?? []).filter((p) => !missing.has(p.file));
    const infoOf = (p: IndexPackEntry) => cache[p.hash];

    // What each audience can read.
    const desired = new Map<string, DesiredItem>();
    const features = new Map<string, PlaceFeature>();
    const audByFp = new Map<string, Audience>();
    for (const it of items) {
      const a = audiences.get(it.placeId);
      if (!a) continue;
      const f = featureFor(it, 'friends', { photos: photos.refs.get(it.placeId) ?? [] });
      features.set(it.placeId, f);
      audByFp.set(a.fp, a);
      desired.set(it.placeId, { id: it.placeId, fp: a.fp, hash: featureHash(f), sortKey: zOrder(it.lat, it.lon) });
    }

    // Current packs (sealed for the current key; anything else is rewritten).
    const manifestEntry = listed.find((p) => { const i = infoOf(p); return i?.k === 'manifest' && i.rot === this.rot; });
    const fps = manifestEntry ? (infoOf(manifestEntry) as Extract<PackInfo, { k: 'manifest' }>).fps : {};
    const existing: ExistingPack[] = [];
    const drop: string[] = [];
    const entries: IndexPackEntry[] = [];
    for (const p of listed) {
      const i = infoOf(p);
      if (i?.k === 'places') {
        if (i.rot === this.rot) existing.push({ id: i.id, fp: fps[i.id] ?? null, items: i.items, file: p.file });
        else drop.push(p.file);
      } else if (!i || i.k === 'other' || i.k === 'photo') {
        // A photo (media/) is kept while my document references it (removed, re-sealed under a new key,
        // or left over by a lost race: dropped); an unreadable places pack is rewritten.
        if (p.file.startsWith('media/') && photos.files.has(p.file)) entries.push(p);
        else drop.push(p.file);
      }
    }
    const listedFiles = new Set(entries.map((e) => e.file));
    for (const e of photos.files.values()) {
      cache[e.hash] = { k: 'photo' };
      if (!listedFiles.has(e.file)) entries.push(e);
    }
    const plan = planPacks(existing, desired, {
      capacity: this.o.capacity ?? 200,
      blur: this.o.blur ?? true,
      newId,
      ...(this.o.random && { random: this.o.random }),
    });
    drop.push(...plan.drop);

    const writes = new Map<string, Uint8Array>();
    const keptFiles = new Set(plan.keep.map((p) => p.file));
    for (const p of listed) if (keptFiles.has(p.file)) entries.push(p);
    const add = (bytes: Uint8Array, info: PackInfo) => {
      const e = packEntry(bytes, info.k === 'places' || info.k === 'lists' ? 'packs' : 'media');
      writes.set(e.file, bytes);
      entries.push(e);
      cache[e.hash] = info;
      return e;
    };
    const newFps: Record<string, string> = {};
    for (const p of plan.keep) newFps[p.id] = p.fp!;
    for (const w of plan.write) {
      const feats = w.itemIds.map((id) => features.get(id)!);
      const payload = encodePayload('places', placesCollection(feats));
      const bytes = sealPack(this.owner, payload, recipientBytes(audByFp.get(w.fp)!), { id: w.id });
      const itemsMap: Record<string, string> = {};
      for (const id of w.itemIds) itemsMap[id] = desired.get(id)!.hash;
      add(bytes, { k: 'places', id: w.id, rot: this.rot, items: itemsMap });
      newFps[w.id] = w.fp;
    }

    // Lists packs (lists.ts): kept when their recipient set and body are unchanged.
    const want = new Map<string, DesiredListPack>();
    for (const d of desiredListPacks({ repo, items, myCert: this.sharing.cert, contacts: this.book.contacts(), audiences, now, tagNames: this.book.publicTagNames(), ...(this.o.author && { author: this.o.author }) })) {
      want.set(`${d.audience.fp}|${d.h}`, d);
    }
    const liveLists = new Set(repo.lists().map((l) => l.id));
    // Tombstones the local state still produces (the list is in my trash): those replace older ones.
    const tombsWanted = new Set([...want.values()].filter((d) => d.role === 'tombstone').flatMap((d) => d.lists));
    // Recipient sets of an older manifest (before a rotation), for the tombstones carried over.
    const anyFps: Record<string, string> = {};
    for (const p of listed) {
      const i = infoOf(p);
      if (i?.k === 'manifest') Object.assign(anyFps, i.fps);
    }
    Object.assign(anyFps, fps);
    for (const p of listed) {
      const i = infoOf(p);
      if (i?.k !== 'lists') continue;
      const fp = i.rot === this.rot ? fps[i.id] : undefined;
      if (fp && want.delete(`${fp}|${i.h}`)) {
        entries.push(p);
        newFps[i.id] = fp;
      } else if (i.tomb && i.tomb.until > now.getTime() && !liveLists.has(i.tomb.list) && !tombsWanted.has(i.tomb.list)) {
        // The tombstone of a list purged from my trash (or deleted on another device): kept until it
        // expires, whatever the rotation it was sealed under (its list key is gone with the list, so
        // it cannot be sealed again: review L-04).
        entries.push(p);
        const tfp = fp ?? anyFps[i.id];
        if (tfp) newFps[i.id] = tfp;
      } else drop.push(p.file);
    }
    for (const d of want.values()) {
      const id = newId();
      const bytes = sealPack(this.owner, encodePayload('lists', d.body), recipientBytes(d.audience), { id });
      add(bytes, { k: 'lists', id, rot: this.rot, h: d.h, ...(d.until !== undefined && { tomb: { list: d.lists[0]!, until: d.until } }) });
      newFps[id] = d.audience.fp;
    }

    // My own document.
    const me = audienceOf([this.sharing.cert.key]);
    const docs = listed.filter((p) => infoOf(p)?.k === 'own-doc');
    const docsOk = docs.filter((p) => (infoOf(p) as Extract<PackInfo, { k: 'own-doc' }>).rot === this.rot);
    // A listed pack is missing from the storage: write my whole document again (it may have been one of mine).
    const remote = docsOk.length === docs.length && missing.size === 0 ? this.remoteSnapshot(prev ?? emptyIndexLike(), cache) : null;
    let ownDoc: 'none' | 'delta' | 'full' = 'none';
    let snapshot: Uint8Array | null = null;
    const docBytes = new Map<string, Uint8Array>();
    if (!remote || !this.store.isAt(remote)) {
      const sizes = docsOk.map((p) => infoOf(p) as Extract<PackInfo, { k: 'own-doc' }>);
      const base = sizes.find((s) => s.mode === 'full')?.size ?? 0;
      const deltas = sizes.filter((s) => s.mode === 'delta').reduce((n, s) => n + s.size, 0);
      const full = !remote || docs.length !== docsOk.length || docsOk.length >= (this.o.maxOwnDeltas ?? 8) || deltas > base;
      snapshot = this.store.snapshot();
      const update = full ? this.store.exportDoc() : this.store.exportSince(remote!);
      const body = new Uint8Array(update.length + 1);
      body[0] = full ? 1 : 2;
      body.set(update, 1);
      const bytes = sealPack(this.owner, encodePayload('own-doc', body), recipientBytes(me), { id: newId() });
      const e = add(bytes, { k: 'own-doc', id: 'doc', rot: this.rot, mode: full ? 'full' : 'delta', size: update.length });
      docBytes.set(e.hash, update);
      ownDoc = full ? 'full' : 'delta';
      if (full) drop.push(...docs.map((p) => p.file));
      else entries.push(...docsOk);
    } else entries.push(...docsOk);
    for (const p of docs) if (!docsOk.includes(p)) drop.push(p.file);

    // Manifest (my devices only): which recipient set each places pack is for, and which recipient
    // set each photo key was given to (`aud`, only when there are photos).
    const byKey = ([a]: [string, unknown], [b]: [string, unknown]) => (a < b ? -1 : 1);
    const sortedFps = Object.fromEntries(Object.entries(newFps).sort(byKey));
    const aud = Object.fromEntries(Object.entries(photos.aud).sort(byKey));
    const prevAud = manifestEntry ? ((infoOf(manifestEntry) as Extract<PackInfo, { k: 'manifest' }>).aud ?? {}) : {};
    const manifestChanged = !manifestEntry || JSON.stringify(sortedFps) !== JSON.stringify(Object.fromEntries(Object.entries(fps).sort(byKey))) ||
      JSON.stringify(aud) !== JSON.stringify(Object.fromEntries(Object.entries(prevAud).sort(byKey)));
    for (const p of listed) if (infoOf(p)?.k === 'manifest' && (manifestChanged || p !== manifestEntry)) drop.push(p.file);
    if (manifestChanged) {
      const id = manifestEntry ? (infoOf(manifestEntry) as Extract<PackInfo, { k: 'manifest' }>).id : newId();
      const hasAud = Object.keys(aud).length > 0;
      const body = hasAud ? { kind: MANIFEST, version: 1, packs: sortedFps, aud } : { kind: MANIFEST, version: 1, packs: sortedFps };
      const bytes = sealPack(this.owner, encodePayload('manifest', jsonBytes(body)), recipientBytes(me), { id });
      add(bytes, { k: 'manifest', id, rot: this.rot, fps: sortedFps, ...(hasAud && { aud }) });
    } else if (manifestEntry) entries.push(manifestEntry);


    // Public lists (plaintext).
    const publicFile = buildPublicLists(repo, items, { owner: this.owner, tagNames: this.book.publicTagNames(), ...(this.o.author && { author: this.o.author }) });
    const pub = publicFile ? publicEntry(publicFile, PUBLIC_LISTS_NAME) : undefined;
    const publicChanged = (pub?.hash ?? null) !== (prev?.public?.hash ?? null);
    // Raw GeoJSON and index.json have no reviewed cross-object commit protocol.
    // On update retain the old authenticated reference until the explicit
    // manual upload/read-back workflow is completed; on withdrawal revoke the
    // index reference now, but retain the raw object and mark withdrawal pending.
    const verified = this.st.get<{ hash: string; location: string; owner: string; revision: number; indexDigest: string | null }>('own:public-verified');
    const acceptedManual = !!pub && verified?.owner === this.owner &&
      verified.location === this.sharing.cert.location && verified.hash === pub.hash &&
      verified.revision === (prev?.seq ?? 0) &&
      verified.indexDigest === (prev ? signedIndexDigest(prev) : null);
    const desiredPublic = pub ? (publicChanged && !acceptedManual ? prev?.public : pub) : undefined;
    const indexPublicChanged = (desiredPublic?.hash ?? null) !== (prev?.public?.hash ?? null);

    entries.sort((a, b) => (a.hash < b.hash ? -1 : 1));
    const anchor = this.anchor();
    const previous = stale || !prev ? anchor : prev;
    const seq = (previous?.seq ?? 0) + 1;
    const index = signIndex(this.device, {
      seq,
      sharingCert: this.sharing.cert,
      packs: entries,
      vaultDataKey: this.sharing.vaultDataKey,
      invitations: this.book.invitations().map((i) => i.invitation),
      ...(this.o.move && { move: this.o.move }),
      ...(desiredPublic && { public: desiredPublic }),
      ...(previous && { previous }),
      now,
    });
    const prevHashes = (prev?.packs ?? []).map((p) => p.hash).sort().join(',');
    const changed =
      writes.size > 0 || drop.length > 0 || indexPublicChanged || !prev || stale || missing.size > 0 ||
      prevHashes !== entries.map((p) => p.hash).join(',') ||
      prev.sharing_cert.rotation !== this.rot ||
      JSON.stringify(prev.invitations ?? []) !== JSON.stringify(index.invitations ?? []);
    return {
      index, writes, drop, cache, docBytes, snapshot, ownDoc, changed,
      kept: plan.keep.length, publicFile: publicChanged ? publicFile : null,
      desiredPublicFile: publicFile,
    };
  }
}

const okSide = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 1 && n <= MAX_PHOTO_SIDE;

function emptyIndexLike(): SignedIndex {
  return { packs: [] } as unknown as SignedIndex;
}

/** A short form of an ETag for diagnostics: weak marker, length and last characters. */
function etagShape(etag: string | undefined): string {
  if (!etag) return 'none';
  return `${etag.startsWith('W/') ? 'W/' : ''}…${etag.slice(-7)}`;
}
