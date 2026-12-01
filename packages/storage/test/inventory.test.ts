import { describe, expect, it } from 'vitest';
import { inventoryOwnedFiles, type VerifiedOwnership } from '../src/inventory.ts';

const proof = (overrides: Partial<VerifiedOwnership> = {}): VerifiedOwnership => ({
  owner: 'ed25519:owner',
  adapterScope: 'owners/one/',
  completeHistory: true,
  references: new Map([['owners/one/packs/known.bin', 'b2b256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA']]),
  authenticatedRecords: new Map(),
  foreignPaths: new Set(),
  ...overrides,
});
const file = (path: string) => ({ path, etag: 'generation-1', size: 1 });
const hash = 'b2b256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

describe('owned inventory', () => {
  it('only owns exact signed references and authenticated auxiliary paths', () => {
    const result = inventoryOwnedFiles([
      file('owners/one/packs/known.bin'),
      file('owners/one/packs/plausible.bin'),
      file('owners/one/nested/unrelated'),
      file('owners/one/vault.bin'),
      file('owners/two/packs/known.bin'),
    ], proof({ authenticatedRecords: new Map([['owners/one/vault.bin', hash]]) }), new Map([['owners/one/packs/known.bin', hash], ['owners/one/vault.bin', hash]]));
    expect(result.status).toBe('ambiguous');
    expect(result.entries.map((e) => e.disposition)).toEqual(['owned', 'protected', 'protected', 'owned', 'protected']);
  });

  it('separates current signed classification from incomplete historical coverage', () => {
    const result = inventoryOwnedFiles(
      [file('owners/one/packs/known.bin')],
      proof({ completeHistory: false }),
      new Map([['owners/one/packs/known.bin', hash]]),
    );
    expect(result.status).toBe('incomplete');
    expect(result.currentStatus).toBe('complete');
    expect(result.historyComplete).toBe(false);
    expect(result.entries[0]?.disposition).toBe('owned');
  });

  it('binds a snapshot revision to verified bytes and the observed listing', () => {
    const listing = [file('owners/one/packs/known.bin')];
    const first = inventoryOwnedFiles(listing, proof(), new Map([['owners/one/packs/known.bin', hash]]));
    const changedBytes = inventoryOwnedFiles(listing, proof({ references: new Map([['owners/one/packs/known.bin', `b2b256:${'B'.repeat(43)}`]]) }),
      new Map([['owners/one/packs/known.bin', `b2b256:${'B'.repeat(43)}`]]));
    const changedListing = inventoryOwnedFiles([{ ...listing[0]!, etag: 'generation-2' }], proof(),
      new Map([['owners/one/packs/known.bin', hash]]));
    expect(changedBytes.revision).not.toBe(first.revision);
    expect(changedListing.revision).not.toBe(first.revision);
  });

  it('never treats an empty listing as ownership evidence', () => {
    expect(inventoryOwnedFiles([], proof(), new Map()).status).toBe('incomplete');
    const failed = inventoryOwnedFiles(null, proof(), new Map());
    expect(failed.status).toBe('incomplete');
    expect(failed.historyComplete).toBe(false);
  });

  it('marks a known foreign identity distinctly', () => {
    const result = inventoryOwnedFiles([file('owners/one/packs/foreign.bin')], proof({
      foreignPaths: new Set(['owners/one/packs/foreign.bin']),
    }), new Map());
    expect(result.status).toBe('foreign');
  });

  it('protects a referenced object when its bytes differ from the signed hash', () => {
    const result = inventoryOwnedFiles([file('owners/one/packs/known.bin')], proof(),
      new Map([['owners/one/packs/known.bin', 'b2b256:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB']]));
    expect(result.status).toBe('incomplete');
    expect(result.entries[0]).toMatchObject({ disposition: 'protected', reason: 'content-mismatch' });
  });

  it('reports missing signed references and invalid paths instead of complete', () => {
    const missing = inventoryOwnedFiles([], proof(), new Map());
    expect(missing.entries[0]).toMatchObject({ disposition: 'protected', reason: 'missing' });
    const invalid = inventoryOwnedFiles([file('../escape')], proof({ references: new Map() }), new Map());
    expect(invalid.entries[0]).toMatchObject({ disposition: 'protected', reason: 'invalid-path' });
  });

  it('never claims a listing ETag is an atomic deletion generation', () => {
    const result = inventoryOwnedFiles([file('owners/one/packs/known.bin')], proof(),
      new Map([['owners/one/packs/known.bin', hash]]));
    expect(result.entries[0]).toMatchObject({ generation: null, safeDelete: false });
    expect(result.deletionCapability).toBe('unsupported');
  });
});
