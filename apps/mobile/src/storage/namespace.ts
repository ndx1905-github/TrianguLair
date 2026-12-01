import { packHash, parseKey } from '@triangulair/crypto';
import { PreconditionFailed, type StorageAdapter } from '@triangulair/storage';

import type { StorageConfig } from './config';
import { readAdapter, writeAdapter } from './adapters';

export const OWNER_RESERVATION_PATH = 'owner.json';
const MAX_RESERVATION_BYTES = 1024;

/**
 * New app-owned writable storage gets an owner-specific child scope. Existing
 * configurations are deliberately not rewritten: they remain readable until
 * the user explicitly moves to a newly initialized namespace.
 */
export function ownerScopedConfig(config: StorageConfig, owner: string): StorageConfig {
  if (config.kind === 'https') return config;
  // parseKey validates the Ed25519 owner encoding. Its canonical base64url
  // payload is a single path-safe segment (unlike percent-encoding which S3
  // would encode again when signing its key).
  let segment: string;
  try {
    segment = owner.slice('ed25519:'.length);
    parseKey('ed25519', owner, 'storage owner');
  } catch {
    throw new Error('storage: invalid owner identifier for namespace');
  }
  const scope = `owners/${segment}/`;
  if (config.kind === 's3') {
    const prefix = `${config.prefix}${scope}`;
    const readUrl = `${config.readUrl}${scope}`;
    return { ...config, prefix, readUrl };
  }
  return { ...config, url: `${config.url}${scope}`, readUrl: `${config.readUrl}${scope}` };
}

/** A read-only current address does not count as a writable owned namespace. */
export function needsOwnerNamespace(current: StorageConfig | null, next: StorageConfig): boolean {
  return next.kind !== 'https' && (!current || current.kind === 'https');
}

/** Durable, idempotent owner reservation. The intent is stored locally first. */
export function ownerReservation(owner: string, nonce: string): Uint8Array {
  try {
    parseKey('ed25519', owner, 'storage owner');
  } catch {
    throw new Error('storage: invalid owner identifier for namespace');
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(nonce)) {
    throw new Error('storage: invalid namespace nonce');
  }
  return new TextEncoder().encode(JSON.stringify({ version: 1, owner, nonce }));
}

export function storageScopes(config: StorageConfig): { writeScope: string; readScope: string } {
  if (config.kind === 'https') return { writeScope: '', readScope: config.readUrl };
  if (config.kind === 'webdav') {
    const u = new URL(config.url);
    return { writeScope: `webdav:${u.origin}${u.pathname}`, readScope: config.readUrl };
  }
  return {
    writeScope: `s3:${config.endpoint}/${config.bucket}/${config.prefix}`,
    readScope: config.readUrl,
  };
}

export interface OwnerReservationReceipt {
  owner: string;
  location: string;
  writeScope: string;
  readScope: string;
  markerHash: string;
}

/**
 * Create-or-verify the permanent owner reservation. Never deletes it and never
 * adopts any other object. Both credentialed and anonymous read paths must
 * return the exact bounded reservation bytes before setup can certify the URL.
 */
export async function initializeOwnerNamespace(
  config: StorageConfig,
  expected: Uint8Array,
  adapters?: { write: StorageAdapter; read: StorageAdapter },
): Promise<string> {
  if (config.kind === 'https') throw new Error('storage: read-only configuration has no owner reservation');
  const write = adapters?.write ?? writeAdapter(config);
  const read = adapters?.read ?? readAdapter(config);
  if (write.capabilities.readOnly || !write.capabilities.list || !write.capabilities.conditionalWrites) {
    throw new Error('storage: backend cannot safely reserve an owned namespace');
  }
  const matches = (actual: Uint8Array | null): boolean =>
    !!actual && actual.byteLength === expected.byteLength && actual.every((b, i) => b === expected[i]);
  const listed = await write.list('');
  const other = listed.filter((f) => f.path !== OWNER_RESERVATION_PATH);
  if (other.length) throw new Error('storage: owner namespace contains unrelated data');
  const existing = await write.get(OWNER_RESERVATION_PATH, { maxBytes: MAX_RESERVATION_BYTES });
  if (existing) {
    if (!matches(existing.data)) throw new Error('storage: owner namespace reservation conflicts');
  } else {
    if (listed.some((f) => f.path === OWNER_RESERVATION_PATH)) throw new Error('storage: owner reservation listing is inconsistent');
    try {
      await write.put(OWNER_RESERVATION_PATH, expected, { ifNoneMatch: '*', contentType: 'application/json' });
    } catch (error) {
      if (error instanceof PreconditionFailed) {
        const winner = await write.get(OWNER_RESERVATION_PATH, { maxBytes: MAX_RESERVATION_BYTES });
        if (!matches(winner?.data ?? null)) throw new Error('storage: owner namespace reservation conflicts');
      } else throw error;
    }
  }
  const stored = await write.get(OWNER_RESERVATION_PATH, { maxBytes: MAX_RESERVATION_BYTES });
  if (!matches(stored?.data ?? null)) throw new Error('storage: owner reservation could not be verified');
  const publicCopy = await read.get(OWNER_RESERVATION_PATH, { maxBytes: MAX_RESERVATION_BYTES });
  if (!matches(publicCopy?.data ?? null)) throw new Error('storage: public read address does not expose the owner reservation');
  const finalList = await write.list('');
  if (finalList.length !== 1 || finalList[0]?.path !== OWNER_RESERVATION_PATH) {
    throw new Error('storage: owner namespace contains unrelated data');
  }
  return packHash(expected);
}

/** Read-only verification against a locally persisted receipt and exact current endpoints. */
export async function verifyOwnerReservation(
  config: StorageConfig,
  receipt: OwnerReservationReceipt,
  adapter: StorageAdapter = readAdapter(config),
): Promise<void> {
  if (config.kind === 'https') throw new Error('storage: read-only storage has no writable owner reservation');
  const scopes = storageScopes(config);
  try {
    parseKey('ed25519', receipt.owner, 'storage owner');
  } catch {
    throw new Error('storage: invalid reservation receipt owner');
  }
  if (receipt.location !== config.readUrl || scopes.writeScope !== receipt.writeScope || scopes.readScope !== receipt.readScope) {
    throw new Error('storage: reservation receipt does not match configured endpoints');
  }
  const marker = await adapter.get(OWNER_RESERVATION_PATH, { maxBytes: MAX_RESERVATION_BYTES });
  if (!marker || packHash(marker.data) !== receipt.markerHash) {
    throw new Error('storage: public owner reservation does not match verified receipt');
  }
}
