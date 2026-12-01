import type { StorageAdapter } from '@triangulair/storage';

import {
  DestinationPreflightError,
  OwnershipPreflightError,
  SourceChanged,
  copyAll,
  planMigration,
  verifyCopy,
  verifyPublished,
  type MigrationPlan,
  type RunOptions,
  type VerifyResult,
} from './migration';

export interface MovePreflight {
  ownership: NonNullable<RunOptions['ownership']>;
  destinationPreflight: NonNullable<RunOptions['destinationPreflight']>;
}

export async function copyAndVerifyMove(
  plan: MigrationPlan,
  from: StorageAdapter,
  to: StorageAdapter,
  preflight: MovePreflight,
  opts: Pick<RunOptions, 'signal' | 'onProgress'> = {},
): Promise<{ plan: MigrationPlan; copied: number; skipped: number; result: VerifyResult }> {
  const fresh = await planMigration(from, to, preflight);
  if (fresh.kind !== 'copy') throw new OwnershipPreflightError();
  const copied = await copyAll(fresh, from, to, { ...preflight, ...opts });
  const result = await verifyCopy(copied.hashes, from, to, { ...preflight, ...opts });
  return { plan: fresh, copied: copied.copied, skipped: copied.skipped, result };
}

/** Recheck the exact verified revision directly before certificate issuance. */
export async function verifyMoveBeforeCertification(
  verifiedPlan: MigrationPlan,
  from: StorageAdapter | null,
  to: StorageAdapter,
  preflight: MovePreflight,
): Promise<void> {
  const fresh = await planMigration(from, to, preflight);
  if (fresh.kind !== verifiedPlan.kind || fresh.sourceRevision !== verifiedPlan.sourceRevision ||
      fresh.files.length !== verifiedPlan.files.length ||
      fresh.files.some((file, i) => file.path !== verifiedPlan.files[i]?.path)) {
    throw new SourceChanged('source-revision');
  }
  if (!from) return;
  if (fresh.kind === 'copy') {
    const expected = new Map([...fresh.expectedHashes].filter(([path]) => path !== 'owner.json'));
    const result = await verifyCopy(expected, from, to, preflight);
    if (!result.ok || result.sourceRevision !== fresh.sourceRevision) throw new SourceChanged('source-revision');
  } else if (fresh.kind === 'target-read-only') {
    const result = await verifyPublished(fresh, from, to, preflight);
    if (!result.ok || result.sourceRevision !== fresh.sourceRevision) throw new SourceChanged('source-revision');
  } else {
    throw new DestinationPreflightError();
  }
}
