import type { ListEntry } from './types.ts';
import { checkPath, checkPrefix } from './util.ts';

/** Exact evidence produced by a verifier, not inferred from storage paths. */
export interface VerifiedOwnership {
  /** Expected cryptographic owner identifier. */
  readonly owner: string;
  /** Adapter-relative prefix. Never the configured URL or bucket label. */
  readonly adapterScope: string;
  /** Paths -> expected content digest from signed owner indexes. */
  readonly references: ReadonlyMap<string, string>;
  /** Paths independently authenticated and owner-bound by a protocol verifier. */
  readonly authenticatedRecords: ReadonlyMap<string, string>;
  /** Paths proven to belong to another owner. */
  readonly foreignPaths: ReadonlySet<string>;
  /** True only when all required current and historical indexes were verified. */
  readonly completeHistory: boolean;
}

export type InventoryEntry =
  | { path: string; disposition: 'owned'; evidence: 'signed-reference' | 'authenticated-record'; observedHash: string; expectedHash: string; generation: string | null; safeDelete: false }
  | { path: string; disposition: 'protected'; reason: 'unknown' | 'foreign' | 'out-of-scope' | 'history-incomplete' | 'missing' | 'content-mismatch' | 'invalid-path' };

export interface OwnedInventory {
  /** Overall result: current evidence plus historical coverage. */
  status: 'complete' | 'incomplete' | 'ambiguous' | 'foreign';
  /** Classification of the currently listed objects, independent of old publications. */
  currentStatus: 'complete' | 'incomplete' | 'ambiguous' | 'foreign';
  /** True only when a verified journal covers every publication since namespace creation. */
  historyComplete: boolean;
  owner: string;
  /** Normalized adapter-relative scope; empty means adapter root. */
  adapterScope: string;
  entries: InventoryEntry[];
  readonly deletionCapability: 'unsupported';
  /** Stable identity of this verified snapshot; not a backend generation token. */
  readonly revision: string;
  reason?: string;
}

const HASH = /^b2b256:[A-Za-z0-9_-]{43}$/;
function validPath(path: string): boolean {
  try {
    checkPath(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Classify a listing using already-verified owner evidence and hashes of bytes
 * fetched by the caller. The caller must not construct proof from filenames.
 * This contract intentionally reports no safe-delete capability: no shipped
 * backend currently proves atomic exact-generation conditional deletion.
 */
export function inventoryOwnedFiles(
  listing: readonly ListEntry[] | null,
  proof: VerifiedOwnership,
  observedHashes: ReadonlyMap<string, string>,
  listingError?: unknown,
): OwnedInventory {
  const scope = normalizeScope(proof.adapterScope);
  const result = (
    status: OwnedInventory['status'],
    currentStatus: OwnedInventory['currentStatus'],
    entries: InventoryEntry[],
    reason?: string,
    historyComplete = proof.completeHistory,
  ): OwnedInventory => ({
    status, currentStatus, historyComplete, owner: proof.owner, adapterScope: scope,
    entries, deletionCapability: 'unsupported',
    revision: JSON.stringify({
      owner: proof.owner, scope, completeHistory: historyComplete,
      listing: [...(listing ?? [])].map(({ path, size, etag }) => [path, size, etag]).sort(([a], [b]) => String(a).localeCompare(String(b))),
      observed: [...observedHashes.entries()].sort(([a], [b]) => a.localeCompare(b)),
    }),
    ...(reason ? { reason } : {}),
  });
  if (!proof.owner || listing === null || listingError !== undefined) {
    return result('incomplete', 'incomplete', [], 'listing-failed-or-owner-missing', false);
  }
  const byPath = new Map(listing.map((entry) => [entry.path, entry]));
  const entries: InventoryEntry[] = [];
  let ambiguous = false;
  let foreign = false;
  // A signed reference absent from the listing is a missing expected object,
  // not evidence that the inventory is complete.
  for (const path of new Set([...proof.references.keys(), ...proof.authenticatedRecords.keys()])) {
    if (!byPath.has(path)) entries.push({ path, disposition: 'protected', reason: 'missing' });
  }
  for (const file of listing) {
    const { path } = file;
    if (!validPath(path)) {
      entries.push({ path, disposition: 'protected', reason: 'invalid-path' });
    } else if (!inScope(path, scope)) {
      entries.push({ path, disposition: 'protected', reason: 'out-of-scope' });
    } else if (proof.foreignPaths.has(path)) {
      foreign = true;
      entries.push({ path, disposition: 'protected', reason: 'foreign' });
    } else {
      const signed = proof.references.get(path);
      const expected = signed ?? proof.authenticatedRecords.get(path);
      const evidence = signed !== undefined ? 'signed-reference' : 'authenticated-record';
      if (expected === undefined) {
        ambiguous = true;
        entries.push({ path, disposition: 'protected', reason: proof.completeHistory ? 'unknown' : 'history-incomplete' });
        continue;
      }
      const actual = observedHashes.get(path);
      if (!actual || !HASH.test(actual) || actual !== expected) {
        entries.push({ path, disposition: 'protected', reason: 'content-mismatch' });
      } else {
        entries.push({ path, disposition: 'owned', evidence, observedHash: actual, expectedHash: expected, generation: null, safeDelete: false });
      }
    }
  }
  const failed = entries.some((e) => e.disposition === 'protected');
  const currentStatus = foreign ? 'foreign' : failed ? (ambiguous ? 'ambiguous' : 'incomplete') : 'complete';
  const status = foreign ? 'foreign' : ambiguous ? 'ambiguous' : failed || !proof.completeHistory ? 'incomplete' : 'complete';
  return result(status, currentStatus, entries, !proof.completeHistory ? 'publication-history-incomplete' : undefined);
}

function normalizeScope(scope: string): string {
  if (scope === '') return '';
  checkPrefix(scope);
  return scope.endsWith('/') ? scope : `${scope}/`;
}

function inScope(path: string, scope: string): boolean {
  return scope === '' || path.startsWith(scope);
}
