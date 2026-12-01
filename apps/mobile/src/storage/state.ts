/**
 * What the app keeps about storages, as one secret-store entry (`storage`, spec "Loss and
 * theft": storage credentials in the system's secure vault). Pure parse/serialize, tested.
 */
import { parseConfig, sameWriteTarget, type StorageConfig } from './config';
import { storageScopes } from './namespace';

export const STORAGE_STATE_VERSION = 1;

/** An earlier storage that still holds the signed redirect (and must have its credentials revoked after a theft). */
export interface PreviousStorage {
  config: StorageConfig;
  movedAt: number;
  /** Until when the redirect is kept (then the folder may be emptied). */
  keepUntil: number;
}

export interface StorageState {
  version: number;
  /** null: local only. */
  current: StorageConfig | null;
  /** When `current` was connected or last tested successfully. */
  connectedAt: number | null;
  lastTestAt: number | null;
  previous: PreviousStorage[];
  /**
   * A move whose certificate may already be issued but not recorded here yet (crash between the
   * two writes): on start, if the sharing certificate certifies `to.readUrl`, the move is finished.
   */
  pendingMove: {
    to: StorageConfig;
    startedAt: number;
    /** Destination reservation was verified before certification; survive a crash after rotation. */
    destinationReceipt?: { owner: string; location: string; writeScope: string; readScope: string; markerHash: string } | null;
  } | null;
  /** Durable first-setup intent; retained until the owner reservation is verified. */
  pendingSetup: { to: StorageConfig; owner: string; nonce: string } | null;
  /** Secret-store receipt binding a successful reservation to these exact endpoints. */
  ownerReceipt: { owner: string; location: string; writeScope: string; readScope: string; markerHash: string } | null;
  /**
   * The sharing certificate changed (connect or move) and the index has not been published with
   * it yet: the sync engine publishes it at `current` and every `previous` redirect, then clears this.
   */
  republishPending: boolean;
}

export const LOCAL_ONLY: StorageState = { version: STORAGE_STATE_VERSION, current: null, connectedAt: null, lastTestAt: null, previous: [], pendingMove: null, pendingSetup: null, ownerReceipt: null, republishPending: false };

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Defensive parse; anything broken gives local only (the credentials are then asked again). */
export function parseStorageState(s: string | null): StorageState {
  if (!s) return LOCAL_ONLY;
  try {
    const o = JSON.parse(s) as Record<string, unknown>;
    if (o['version'] !== STORAGE_STATE_VERSION) return LOCAL_ONLY;
    const previous: PreviousStorage[] = [];
    for (const p of Array.isArray(o['previous']) ? (o['previous'] as Record<string, unknown>[]) : []) {
      try {
        previous.push({ config: parseConfig(p['config']), movedAt: num(p['movedAt']) ?? 0, keepUntil: num(p['keepUntil']) ?? 0 });
      } catch {
        // skip a broken entry
      }
    }
    let pendingMove: StorageState['pendingMove'] = null;
    const pm = o['pendingMove'] as Record<string, unknown> | null | undefined;
    if (pm && typeof pm === 'object') {
      try {
        let destinationReceipt: NonNullable<StorageState['pendingMove']>['destinationReceipt'];
        const dr = pm['destinationReceipt'] as Record<string, unknown> | null | undefined;
        if (dr === null) destinationReceipt = null;
        else if (dr && typeof dr === 'object' &&
          typeof dr['owner'] === 'string' && typeof dr['location'] === 'string' &&
          typeof dr['writeScope'] === 'string' && typeof dr['readScope'] === 'string' && typeof dr['markerHash'] === 'string') {
          destinationReceipt = {
            owner: dr['owner'], location: dr['location'], writeScope: dr['writeScope'],
            readScope: dr['readScope'], markerHash: dr['markerHash'],
          };
        }
        pendingMove = { to: parseConfig(pm['to']), startedAt: num(pm['startedAt']) ?? 0, destinationReceipt };
      } catch {
        pendingMove = null;
      }
    }
    let pendingSetup: StorageState['pendingSetup'] = null;
    const ps = o['pendingSetup'] as Record<string, unknown> | null | undefined;
    if (ps && typeof ps === 'object') {
      try {
        if (typeof ps['owner'] === 'string' && typeof ps['nonce'] === 'string') {
          pendingSetup = { to: parseConfig(ps['to']), owner: ps['owner'], nonce: ps['nonce'] };
        }
      } catch {
        pendingSetup = null;
      }
    }
    let ownerReceipt: StorageState['ownerReceipt'] = null;
    const receipt = o['ownerReceipt'] as Record<string, unknown> | null | undefined;
    if (receipt && typeof receipt === 'object' &&
      typeof receipt['owner'] === 'string' && typeof receipt['location'] === 'string' && typeof receipt['writeScope'] === 'string' &&
      typeof receipt['readScope'] === 'string' && typeof receipt['markerHash'] === 'string') {
      ownerReceipt = {
        owner: receipt['owner'], location: receipt['location'], writeScope: receipt['writeScope'],
        readScope: receipt['readScope'], markerHash: receipt['markerHash'],
      };
    }
    return {
      version: STORAGE_STATE_VERSION,
      current: o['current'] ? parseConfig(o['current']) : null,
      connectedAt: num(o['connectedAt']),
      lastTestAt: num(o['lastTestAt']),
      previous,
      pendingMove,
      pendingSetup,
      ownerReceipt,
      republishPending: o['republishPending'] === true,
    };
  } catch {
    return LOCAL_ONLY;
  }
}

export function serializeStorageState(s: StorageState): string {
  return JSON.stringify(s);
}

/** State after a move to `to` is certified: the old storage becomes a redirect. */
export function afterMove(s: StorageState, to: StorageConfig, now: number, keepMs: number): StorageState {
  const receipt = s.ownerReceipt;
  const scopes = storageScopes(to);
  const completedFirstSetup = !!s.pendingSetup && !!receipt &&
    s.pendingSetup.owner === receipt.owner &&
    sameWriteTarget(s.pendingSetup.to, to) &&
    receipt.location === to.readUrl &&
    receipt.writeScope === scopes.writeScope &&
    receipt.readScope === scopes.readScope;
  const previous = s.current ? [{ config: s.current, movedAt: now, keepUntil: now + keepMs }, ...s.previous] : s.previous;
  return {
    ...s,
    current: to,
    connectedAt: now,
    lastTestAt: now,
    // A storage we come back to is no longer a mere redirect.
    previous: previous.filter((p) => p.config.readUrl !== to.readUrl),
    pendingMove: null,
    pendingSetup: null,
    ownerReceipt: receipt && receipt.location === to.readUrl &&
      receipt.writeScope === scopes.writeScope && receipt.readScope === scopes.readScope
      ? receipt
      : completedFirstSetup ? receipt : null,
    republishPending: true,
  };
}

/** Finishes a move interrupted after the certificate was stored (see `pendingMove`). */
export function recoverPendingMove(s: StorageState, certifiedLocation: string | undefined, now: number, keepMs: number): StorageState {
  if (!s.pendingMove) return s;
  if (certifiedLocation === s.pendingMove.to.readUrl) {
    const receipt = s.pendingMove.destinationReceipt;
    return afterMove({ ...s, ...(receipt ? { ownerReceipt: receipt } : {}) }, s.pendingMove.to, now, keepMs);
  }
  // The certificate was not issued: the move did not happen; the current storage is still valid.
  return { ...s, pendingMove: null };
}
