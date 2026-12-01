/**
 * Moving to another storage (spec "Adding a device": changing storage; "Error cases": a friend
 * changes storage; crypto README "Change storage"). Only `@triangulair/storage` adapters here.
 *
 *   plan → copy (cancellable, resumable) → verify (every byte, by content hash)
 *        → certify the new read address (master key; see certify.ts)
 *        → publish at the new address, leave the newest index at the old one as the signed
 *          redirect (sync engine, `StorageMoveHooks`) → keep the old storage for a few months.
 *
 * Copy rules, so that the move is lossless and the old storage stays valid throughout:
 * - The source is never written. The destination gets the source's files at the same paths.
 * - Packs and photos first, in parallel; `index.json` / `index.v<N>.json` last (an index always
 *   points to complete packs, spec "Interrupted write").
 * - A file is written with `If-None-Match: *`. When it is already there, the bytes are compared:
 *   identical (an earlier interrupted run) → skipped; different → conflict, nothing overwritten.
 *   A file this run copied earlier may be replaced by a newer source version (the index).
 * - Every round is bound to one verified inventory revision. A source change while reading a body
 *   aborts safely; a change observed between rounds is copied from the next verified revision.
 * - Verify reads every destination file back and compares its BLAKE2b hash with the source's.
 * - Cancel stops between files; what was copied stays (content-addressed packs are harmless) and
 *   a later run resumes. The current storage is untouched until the switch.
 */
import { packHash } from '@triangulair/crypto';
import { PreconditionFailed, type ListEntry, type OwnedInventory, type StorageAdapter } from '@triangulair/storage';

import { isScratchPath } from './connectionTest';

export const MAX_ROUNDS = 3;
/** How long the old storage keeps the redirect (spec: "a few months"). */
export const REDIRECT_KEEP_MS = 180 * 24 * 3600 * 1000;

export class MigrationConflict extends Error {
  constructor(readonly paths: string[]) {
    super(`destination already holds other content at: ${paths.slice(0, 5).join(', ')}`);
    this.name = 'MigrationConflict';
  }
}

export class MigrationCancelled extends Error {
  constructor() {
    super('migration cancelled');
    this.name = 'MigrationCancelled';
  }
}

export class SourceChanged extends Error {
  constructor(readonly path: string) {
    super(`source changed during the copy: ${path}`);
    this.name = 'SourceChanged';
  }
}

export type PlanKind =
  /** Copy the files with the app. */
  | 'copy'
  /** Nothing to copy: no storage yet (the sync engine publishes everything after connecting). */
  | 'connect'
  /** The source cannot be listed (HTTPS-only): the owner published by other means. */
  | 'source-read-only'
  /** The destination is HTTPS-only: the owner copies the folder; the app verifies it. */
  | 'target-read-only';

export interface MigrationPlan {
  kind: PlanKind;
  /** Files to copy, sorted: data first, index files last. */
  files: ListEntry[];
  totalBytes: number;
  /** Paths already at the destination with another size: certain conflicts. */
  conflicts: string[];
  /** Files at the destination that the source does not have (left alone). */
  extraAtDestination: number;
  /** The source has an index: a redirect must be left there after the switch. */
  hasIndex: boolean;
  /** T-401 proof snapshot used to create this plan. */
  sourceRevision: string | null;
  expectedHashes: Map<string, string>;
}

export interface Progress {
  phase: 'copy' | 'verify';
  done: number;
  total: number;
  bytesDone: number;
  bytesTotal: number;
  /** Current round of the copy (1, then more if the source changed). */
  round: number;
}

export interface CopyResult {
  copied: number;
  skipped: number;
  /** BLAKE2b hash ("b2b256:…") of every file at the destination, by path. */
  hashes: Map<string, string>;
  rounds: number;
  sourceRevision: string;
}

export interface VerifyResult {
  ok: boolean;
  checked: number;
  missing: string[];
  mismatched: string[];
  sourceRevision: string;
}

export interface RunOptions {
  signal?: AbortSignal;
  onProgress?: (p: Progress) => void;
  concurrency?: number;
  /** Content hash (default: the crypto package's BLAKE2b `packHash`; call `ready()` first). */
  hash?: (bytes: Uint8Array) => string;
  /** Fresh T-401 proof, never a caller-constructed path/hash allowlist. */
  ownership?: () => Promise<OwnedInventory>;
  /** For writable targets, verifies the exact owner reservation and configured scope. */
  destinationPreflight?: () => Promise<void>;
}

export class OwnershipPreflightError extends Error {
  constructor() {
    super('storage ownership history is incomplete or ambiguous; move is blocked');
    this.name = 'OwnershipPreflightError';
  }
}

export class DestinationPreflightError extends Error {
  constructor() {
    super('writable destination owner reservation could not be verified');
    this.name = 'DestinationPreflightError';
  }
}

export class DestinationCleanupPending extends Error {
  constructor(readonly paths: string[]) {
    super('unverified or stale destination objects must be reconciled before switching');
    this.name = 'DestinationCleanupPending';
  }
}

async function ownershipSnapshot(provider?: RunOptions['ownership']): Promise<OwnedInventory> {
  if (!provider) throw new OwnershipPreflightError();
  try {
    const inventory = await provider();
    // A verified owner reservation proves this namespace started empty. For a
    // non-destructive copy, a complete current listing whose every body is
    // signed/authenticated is sufficient; this does NOT establish historical
    // publication coverage or authorize cleanup. Legacy scopes lack this proof.
    const currentCopyOnly = inventory.currentStatus === 'complete' && !inventory.historyComplete &&
      inventory.entries.some((entry) => entry.disposition === 'owned' && entry.path === 'owner.json' && entry.evidence === 'authenticated-record');
    if ((!inventory.historyComplete && !currentCopyOnly) || (inventory.status !== 'complete' && !currentCopyOnly)) {
      throw new OwnershipPreflightError();
    }
    return inventory;
  } catch (error) {
    if (error instanceof OwnershipPreflightError) throw error;
    throw new OwnershipPreflightError();
  }
}

function ownedHashes(inventory: OwnedInventory): Map<string, string> {
  return new Map(inventory.entries.flatMap((entry) =>
    entry.disposition === 'owned' ? [[entry.path, entry.expectedHash] as const] : [],
  ));
}

function assertListingMatchesProof(listing: readonly ListEntry[], inventory: OwnedInventory): void {
  const expected = new Set([...ownedHashes(inventory).keys()].filter((path) => path !== 'owner.json'));
  const actual = new Set(listing.map((file) => file.path).filter((path) => path !== 'owner.json'));
  if (actual.size !== expected.size || [...actual].some((path) => !expected.has(path))) throw new OwnershipPreflightError();
}

async function preflightDestination(adapter: StorageAdapter, callback?: RunOptions['destinationPreflight']): Promise<void> {
  if (adapter.capabilities.readOnly) return;
  if (!callback) throw new DestinationPreflightError();
  try {
    await callback();
  } catch {
    throw new DestinationPreflightError();
  }
}

function sensitivePath(path: string): boolean {
  return path.startsWith('public/') || path.startsWith('media/') || path.startsWith('keys/') ||
    path === 'vault.bin' || isIndexPath(path);
}

async function inspectDestination(
  adapter: StorageAdapter,
  expectedWithReservation: ReadonlyMap<string, string>,
  opts: RunOptions,
  copiedThisRun: ReadonlyMap<string, string> = new Map(),
): Promise<{ conflicts: string[]; extras: number }> {
  if (adapter.capabilities.readOnly) return { conflicts: [], extras: 0 };
  await preflightDestination(adapter, opts.destinationPreflight);
  const expected = new Map(expectedWithReservation);
  expected.delete('owner.json');
  const listing = await listFiles(adapter);
  const conflicts: string[] = [];
  for (const entry of listing) {
    if (entry.path === 'owner.json') continue;
    if (!expected.has(entry.path)) {
      throw new DestinationCleanupPending([entry.path]);
    }
    const body = await adapter.get(entry.path);
    const actual = body && (opts.hash ?? packHash)(body.data);
    if (!actual || actual !== expected.get(entry.path)) {
      if (entry.path === 'public/lists.geojson') throw new DestinationCleanupPending([entry.path]);
      if (copiedThisRun.has(entry.path) && actual === copiedThisRun.get(entry.path)) continue;
      conflicts.push(entry.path);
    }
  }
  return { conflicts: [...new Set(conflicts)].sort(), extras: 0 };
}

/** `index.json`, `index.v2.json`…: written last. */
export function isIndexPath(path: string): boolean {
  return /^index(\.v\d+)?\.json$/.test(path);
}

function order(files: ListEntry[]): ListEntry[] {
  return [...files].sort((a, b) => Number(isIndexPath(a.path)) - Number(isIndexPath(b.path)) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

async function listFiles(a: StorageAdapter): Promise<ListEntry[]> {
  return (await a.list('')).filter((e) => !isScratchPath(e.path));
}

/** What a move from `from` (null: local only) to `to` will do. */
export async function planMigration(from: StorageAdapter | null, to: StorageAdapter, opts: RunOptions = {}): Promise<MigrationPlan> {
  const empty = (kind: PlanKind, hasIndex = false): MigrationPlan => ({ kind, files: [], totalBytes: 0, conflicts: [], extraAtDestination: 0, hasIndex, sourceRevision: null, expectedHashes: new Map() });
  if (!from) return empty('connect');
  if (!from.capabilities.list) throw new OwnershipPreflightError();
  const initialInventory = await ownershipSnapshot(opts.ownership);
  const allowed = ownedHashes(initialInventory);
  const listed = await listFiles(from);
  assertListingMatchesProof(listed, initialInventory);
  const files = order(listed.filter((f) => f.path !== 'owner.json' && allowed.has(f.path)));
  const hasIndex = files.some((f) => f.path === 'index.json');
  const totalBytes = files.reduce((n, f) => n + f.size, 0);
  if (to.capabilities.readOnly) return { kind: 'target-read-only', files, totalBytes, conflicts: [], extraAtDestination: 0, hasIndex, sourceRevision: initialInventory.revision, expectedHashes: allowed };
  const inspected = await inspectDestination(to, allowed, opts);
  return { kind: 'copy', files, totalBytes, conflicts: inspected.conflicts, extraAtDestination: inspected.extras, hasIndex, sourceRevision: initialInventory.revision, expectedHashes: allowed };
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>, signal?: AbortSignal): Promise<void> {
  let next = 0;
  let failed: unknown = null;
  const worker = async () => {
    while (failed === null && next < items.length) {
      if (signal?.aborted) throw new MigrationCancelled();
      const item = items[next++] as T;
      try {
        await fn(item);
      } catch (e) {
        failed ??= e;
      }
    }
  };
  const results = await Promise.allSettled(Array.from({ length: Math.min(n, items.length) }, worker));
  if (failed !== null) throw failed;
  for (const r of results) if (r.status === 'rejected') throw r.reason;
}

/**
 * Copies the plan's files. Throws `MigrationConflict` (nothing overwritten), `MigrationCancelled`
 * or `SourceChanged` (a file vanished: run again). Runs again over a source that changed meanwhile.
 */
export async function copyAll(plan: MigrationPlan, from: StorageAdapter, to: StorageAdapter, opts: RunOptions = {}): Promise<CopyResult> {
  if (plan.kind !== 'copy') return { copied: 0, skipped: 0, hashes: new Map(), rounds: 0, sourceRevision: plan.sourceRevision ?? '' };
  if (plan.conflicts.length) throw new MigrationConflict(plan.conflicts);
  await preflightDestination(to, opts.destinationPreflight);
  const hash = opts.hash ?? packHash;
  const n = opts.concurrency ?? 4;
  const hashes = new Map<string, string>();
  let copied = 0;
  let skipped = 0;
  let roundInventory = await ownershipSnapshot(opts.ownership);
  let roundHashes = ownedHashes(roundInventory);
  assertListingMatchesProof(await listFiles(from), roundInventory);
  let files = plan.files.filter((f) => f.path !== 'owner.json');
  if (roundInventory.revision !== plan.sourceRevision) throw new SourceChanged(files[0]?.path ?? 'index.json');
  if (plan.expectedHashes.size !== roundHashes.size ||
      [...plan.expectedHashes].some(([path, digest]) => roundHashes.get(path) !== digest)) {
    throw new OwnershipPreflightError();
  }
  const destinationState = await inspectDestination(to, roundHashes, opts);
  if (destinationState.conflicts.length) throw new MigrationConflict(destinationState.conflicts);
  let seen = new Map(plan.files.map((f) => [f.path, f.etag]));
  let round = 0;
  let busyRounds = 0; // rounds that copied something

  while (files.length) {
    round++;
    if (busyRounds >= MAX_ROUNDS || round > MAX_ROUNDS * 3) throw new SourceChanged(files[0]!.path);
    const copiedBefore = copied + skipped;
    const total = files.length;
    const bytesTotal = files.reduce((s, f) => s + f.size, 0);
    let done = 0;
    let bytesDone = 0;
    const tick = (f: ListEntry) => {
      done++;
      bytesDone += f.size;
      opts.onProgress?.({ phase: 'copy', done, total, bytesDone, bytesTotal, round });
    };
    opts.onProgress?.({ phase: 'copy', done, total, bytesDone, bytesTotal, round });

    const copyOne = async (f: ListEntry) => {
      const expected = roundHashes.get(f.path);
      if (!expected) throw new OwnershipPreflightError();
      const src = await from.get(f.path);
      if (!src) throw new SourceChanged(f.path);
      const h = hash(src.data);
      // The cryptographically verified inventory hash, not a newly read source
      // hash, authorizes bytes to leave the source.
      if (h !== expected) throw new SourceChanged(f.path);
      const index = isIndexPath(f.path);
      const ours = hashes.get(f.path);
      const contentType = index ? { contentType: 'application/json' } : {};
      if (ours === h) {
        // Listed again only because its ETag changed (weak or coarse ETags settling): same bytes.
        tick(f);
        return;
      }
      try {
        if (ours !== undefined) {
          // We copied an older version earlier in this run (a newer index): replace our own copy only.
          const cur = await to.get(f.path);
          if (cur && hash(cur.data) !== ours && hash(cur.data) !== h) throw new MigrationConflict([f.path]);
          await to.put(f.path, src.data, cur ? { ifMatch: cur.etag, ...contentType } : { ifNoneMatch: '*', ...contentType });
        } else {
          await to.put(f.path, src.data, { ifNoneMatch: '*', ...contentType });
        }
        copied++;
      } catch (e) {
        if (!(e instanceof PreconditionFailed)) throw e;
        const there = await to.get(f.path);
        if (!there || hash(there.data) !== h) throw new MigrationConflict([f.path]);
        skipped++;
      }
      hashes.set(f.path, h);
      tick(f);
    };

    const data = files.filter((f) => !isIndexPath(f.path));
    const indexes = files.filter((f) => isIndexPath(f.path));
    await pool(data, n, copyOne, opts.signal);
    for (const f of indexes) {
      if (opts.signal?.aborted) throw new MigrationCancelled();
      await copyOne(f);
    }

    if (copied + skipped > copiedBefore) busyRounds++;
    // Anything published meanwhile (another of my devices)?
    const now = await listFiles(from);
    let nextInventory: OwnedInventory;
    try {
      nextInventory = await ownershipSnapshot(opts.ownership);
    } catch (error) {
      const staleSensitiveCopies = (await listFiles(to))
        .filter((entry) => hashes.has(entry.path) && sensitivePath(entry.path))
        .map((entry) => entry.path);
      if (staleSensitiveCopies.length) throw new DestinationCleanupPending(staleSensitiveCopies);
      throw error;
    }
    assertListingMatchesProof(now, nextInventory);
    const nextHashes = ownedHashes(nextInventory);
    const currentHashes = roundHashes;
    const retired = [...currentHashes.keys()].filter((path) => path !== 'owner.json' && !nextHashes.has(path));
    const staleDestination = retired.filter((path) => hashes.has(path));
    if (staleDestination.length) throw new DestinationCleanupPending(staleDestination);
    const nextDestination = await inspectDestination(to, nextHashes, opts, hashes);
    if (nextDestination.conflicts.length) throw new MigrationConflict(nextDestination.conflicts);
    const changed = order(now.filter((e) => e.path !== 'owner.json' &&
      (seen.get(e.path) !== e.etag || currentHashes.get(e.path) !== nextHashes.get(e.path))));
    seen = new Map(now.map((e) => [e.path, e.etag]));
    roundInventory = nextInventory;
    roundHashes = nextHashes;
    // Changed ETags are re-read and compared by content: weak or coarse ETags (Apache, Nextcloud) can
    // change without the bytes changing; a really newer file (the index) replaces our own copy.
    files = changed;
  }
  const authorized = ownedHashes(roundInventory);
  authorized.delete('owner.json');
  const finalDestination = await inspectDestination(to, roundHashes, opts, hashes);
  if (finalDestination.conflicts.length) throw new MigrationConflict(finalDestination.conflicts);
  return { copied, skipped, hashes: authorized, rounds: round, sourceRevision: roundInventory.revision };
}

/** Reads every file back from the destination and compares its hash with the source's. */
export async function verifyCopy(expected: Map<string, string>, from: StorageAdapter, to: StorageAdapter, opts: RunOptions = {}): Promise<VerifyResult> {
  const hash = opts.hash ?? packHash;
  await preflightDestination(to, opts.destinationPreflight);
  const missing: string[] = [];
  const mismatched: string[] = [];
  const inventory = await ownershipSnapshot(opts.ownership);
  const authorized = ownedHashes(inventory);
  const entries = [...expected.entries()];
  authorized.delete('owner.json');
  if (entries.length !== authorized.size || entries.some(([path, digest]) => authorized.get(path) !== digest)) throw new OwnershipPreflightError();
  const listing = await listFiles(from);
  assertListingMatchesProof(listing, inventory);
  const initialDestination = await inspectDestination(to, ownedHashes(inventory), opts);
  let done = 0;
  opts.onProgress?.({ phase: 'verify', done, total: entries.length, bytesDone: 0, bytesTotal: 0, round: 1 });
  await pool(
    entries,
    opts.concurrency ?? 4,
    async ([path, h]) => {
      const source = await from.get(path);
      if (!source || hash(source.data) !== h) {
        mismatched.push(path);
        done++;
        opts.onProgress?.({ phase: 'verify', done, total: entries.length, bytesDone: 0, bytesTotal: 0, round: 1 });
        return;
      }
      const got = await to.get(path);
      if (!got) missing.push(path);
      else if (hash(got.data) !== h) mismatched.push(path);
      done++;
      opts.onProgress?.({ phase: 'verify', done, total: entries.length, bytesDone: 0, bytesTotal: 0, round: 1 });
    },
    opts.signal,
  );
  const finalInventory = await ownershipSnapshot(opts.ownership);
  assertListingMatchesProof(await listFiles(from), finalInventory);
  if (finalInventory.revision !== inventory.revision) throw new SourceChanged('source-revision');
  const finalDestination = await inspectDestination(to, ownedHashes(finalInventory), opts);
  mismatched.push(...initialDestination.conflicts, ...finalDestination.conflicts);
  missing.sort();
  const uniqueMismatched = [...new Set(mismatched)].sort();
  return { ok: !missing.length && !uniqueMismatched.length, checked: entries.length, missing, mismatched: uniqueMismatched, sourceRevision: finalInventory.revision };
}

/**
 * HTTPS-only destination: the owner copied the folder by other means; check every source file is
 * served at the new read address with the same bytes.
 */
export async function verifyPublished(plan: MigrationPlan, from: StorageAdapter, to: StorageAdapter, opts: RunOptions = {}): Promise<VerifyResult> {
  const hash = opts.hash ?? packHash;
  const expected = new Map<string, string>();
  const inventory = await ownershipSnapshot(opts.ownership);
  const authorized = ownedHashes(inventory);
  authorized.delete('owner.json');
  const planned = new Map([...plan.expectedHashes].filter(([path]) => path !== 'owner.json'));
  if (inventory.revision !== plan.sourceRevision || planned.size !== authorized.size ||
      [...planned].some(([path, digest]) => authorized.get(path) !== digest)) {
    throw new SourceChanged('source-revision');
  }
  assertListingMatchesProof(await listFiles(from), inventory);
  if (plan.files.length !== authorized.size || plan.files.some((file) => !authorized.has(file.path))) {
    throw new OwnershipPreflightError();
  }
  for (const f of plan.files) {
    if (f.path === 'owner.json' || !authorized.has(f.path)) throw new OwnershipPreflightError();
    const src = await from.get(f.path);
    if (!src || hash(src.data) !== authorized.get(f.path)) throw new SourceChanged(f.path);
    expected.set(f.path, authorized.get(f.path)!);
  }
  return verifyCopy(expected, from, to, opts);
}
