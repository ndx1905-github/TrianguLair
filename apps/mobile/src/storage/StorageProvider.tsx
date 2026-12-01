/**
 * My storage settings for the screens and, later, the sync engine (`access`, see interfaces.ts).
 * The whole state (with credentials) is one secret-store entry; nothing goes to plain settings.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { randomUUID } from 'expo-crypto';
import { packHash } from '@triangulair/crypto';
import type { OwnedInventory } from '@triangulair/storage';

import { useIdentity } from '../identity/IdentityProvider';
import type { MasterKeySource, RotationResult } from './certify';
import { sameWriteTarget, type StorageConfig } from './config';
import { readAdapter, writeAdapter } from './adapters';
import { storageMoveHooks, type OpenInvitationSummary, type StorageAccess } from './interfaces';
import { DestinationPreflightError, REDIRECT_KEEP_MS } from './migration';
import { initializeOwnerNamespace, needsOwnerNamespace, ownerReservation, ownerScopedConfig, storageScopes, verifyOwnerReservation, type OwnerReservationReceipt } from './namespace';
import { LOCAL_ONLY, afterMove, parseStorageState, recoverPendingMove, serializeStorageState, type StorageState } from './state';

async function verifyReservationAtBothPaths(config: StorageConfig, receipt: OwnerReservationReceipt): Promise<void> {
  await verifyOwnerReservation(config, receipt, writeAdapter(config));
  await verifyOwnerReservation(config, receipt, readAdapter(config));
}

export interface SwitchResult {
  rotation: RotationResult;
  /** Invitations the new certificate cancelled (from the sync engine; none before it exists). */
  cancelled: OpenInvitationSummary[];
  /** The index (and redirect) were published now; false: the sync engine does it on its next run. */
  published: boolean;
}

export interface StorageApi {
  loaded: boolean;
  state: StorageState;
  /**
   * Makes `to` my storage: certifies its read address (rotation + 1, master key), records the
   * old storage as a redirect, then asks the sync engine to publish. Used for the first storage too.
   */
  switchTo(to: StorageConfig, master: MasterKeySource, preflight?: () => Promise<void>): Promise<SwitchResult>;
  /** New credentials or probe result for the current storage, same read address (no new certificate). */
  updateCurrent(config: StorageConfig): Promise<void>;
  markTested(at: number): Promise<void>;
  /** Forget a previous storage (after its redirect period). */
  forgetPrevious(readUrl: string): Promise<void>;
  /** The wizard's tested config waiting for the move screen (memory only). */
  draft: StorageConfig | null;
  setDraft(c: StorageConfig | null): void;
  access: StorageAccess;
  /** Read-only check of current endpoints, reservation receipt, signed index and owned files. */
  ownershipInventory(): Promise<OwnedInventory | null>;
  /** Persist and verify the owner-specific writable destination before a move starts. */
  prepareMoveDestination(config: StorageConfig): Promise<StorageConfig>;
  verifyMoveDestination(config: StorageConfig): Promise<void>;
}

const StorageContext = createContext<StorageApi | null>(null);

export function StorageProvider({ children }: { children: ReactNode }) {
  const identity = useIdentity();
  const { secrets } = identity;
  const ready = identity.state.kind === 'ready';
  const [state, setState] = useState<StorageState>(LOCAL_ONLY);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState<StorageConfig | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const switching = useRef(false);

  const save = useCallback(
    async (next: StorageState) => {
      if (!secrets) throw new Error('storage: secret store not open');
      await secrets.set('storage', serializeStorageState(next));
      stateRef.current = next;
      setState(next);
    },
    [secrets],
  );

  useEffect(() => {
    if (!secrets || !ready) return;
    let cancelled = false;
    (async () => {
      let s = parseStorageState(await secrets.get('storage'));
      if (s.pendingMove) {
        const cert = await identityRef.current.currentSharingCert().catch(() => null);
        s = recoverPendingMove(s, cert?.location, Date.now(), REDIRECT_KEEP_MS);
        await secrets.set('storage', serializeStorageState(s));
      }
      if (cancelled) return;
      stateRef.current = s;
      setState(s);
      setLoaded(true);
    })().catch((e: unknown) => {
      console.error('Could not load the storage settings', e);
      if (!cancelled) setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [secrets, ready]);

  const switchTo = useCallback(
    async (to: StorageConfig, master: MasterKeySource, preflight?: () => Promise<void>): Promise<SwitchResult> => {
      if (switching.current) throw new Error('storage: another switch is already in progress');
      switching.current = true;
      try {
        const before = stateRef.current;
        if (before.current && before.current.readUrl === to.readUrl && !sameWriteTarget(before.current, to)) {
          throw new DestinationPreflightError();
        }
        if (to.kind !== 'https') {
          const owner = identityRef.current.state.kind === 'ready' ? identityRef.current.state.record.owner : '';
          const receipt = stateRef.current.ownerReceipt;
          const pendingDestination = stateRef.current.pendingSetup;
          const preparedPending = !!pendingDestination && pendingDestination.owner === owner && sameWriteTarget(pendingDestination.to, to);
          if (receipt && (receipt.owner !== owner || receipt.location !== to.readUrl) && !preparedPending) {
            throw new Error('storage: destination owner namespace was not preflighted');
          }
          if (!receipt && !needsOwnerNamespace(before.current, to) && !preparedPending) {
            throw new Error('storage: destination owner namespace was not preflighted');
          }
          if (receipt?.location === to.readUrl) await verifyReservationAtBothPaths(to, receipt);
        }
        // Read-only links remain ordinary read-only links. First writable setup
        // persists its owner-bound intent before network activity; retries reuse
        // the exact address and permanent reservation after interruption.
        const preparedReceipt = stateRef.current.ownerReceipt;
        const preparedOwner = identityRef.current.state.kind === 'ready' ? identityRef.current.state.record.owner : '';
        const namespaceAlreadyPrepared = !!preparedReceipt && preparedReceipt.owner === preparedOwner && preparedReceipt.location === to.readUrl;
        if (needsOwnerNamespace(before.current, to) && !namespaceAlreadyPrepared) {
          const owner = identityRef.current.state.kind === 'ready' ? identityRef.current.state.record.owner : '';
          if (before.pendingSetup) {
            const retry = ownerScopedConfig(to, owner);
            const reusable = before.pendingSetup.owner === owner && sameWriteTarget(before.pendingSetup.to, retry);
            if (!reusable) {
              // Abandon only local intent. The remote reservation, if any, is
              // immutable and remains as a harmless orphan; no remote deletion.
              await save({ ...before, pendingSetup: null });
            } else {
              to = retry;
              await save({ ...stateRef.current, pendingSetup: { ...before.pendingSetup, to } });
            }
          }
          if (!stateRef.current.pendingSetup) {
            to = ownerScopedConfig(to, owner);
            await save({ ...stateRef.current, pendingSetup: { to, owner, nonce: randomUUID() } });
          }
          const pending = stateRef.current.pendingSetup!;
          const markerHash = await initializeOwnerNamespace(to, ownerReservation(owner, pending.nonce));
          const scopes = storageScopes(to);
          const ownerReceipt = { owner, location: to.readUrl, ...scopes, markerHash };
          await save({ ...stateRef.current, ownerReceipt });
        }
        let destinationReceipt = stateRef.current.ownerReceipt;
        if (to.kind !== 'https' && destinationReceipt?.location !== to.readUrl) {
          const intent = stateRef.current.pendingSetup;
          const owner = identityRef.current.state.kind === 'ready' ? identityRef.current.state.record.owner : '';
          if (!intent || intent.owner !== owner || !sameWriteTarget(intent.to, to)) {
            throw new Error('storage: destination owner namespace was not preflighted');
          }
          const markerHash = packHash(ownerReservation(owner, intent.nonce));
          destinationReceipt = { owner, location: to.readUrl, ...storageScopes(to), markerHash };
          await verifyReservationAtBothPaths(to, destinationReceipt);
        }
        if (before.current && !sameWriteTarget(before.current, to)) {
          if (!preflight) throw new Error('storage: ownership-bound move verification is required');
          await preflight();
        }
        // 1. Remember the move first: a crash after the certificate is finished on the next start.
        await save({
          ...stateRef.current,
          pendingMove: {
            to,
            startedAt: Date.now(),
            destinationReceipt: destinationReceipt?.location === to.readUrl ? destinationReceipt : null,
          },
        });
        let rotation: RotationResult;
        try {
          rotation = await identityRef.current.rotateSharingCert({ location: to.readUrl }, master);
        } catch (e) {
          await save({ ...stateRef.current, pendingMove: null });
          throw e;
        }
        if (destinationReceipt && destinationReceipt.location === to.readUrl) {
          await save({ ...stateRef.current, ownerReceipt: destinationReceipt });
        }
        // 2. The new address is certified: switch.
        const next = { ...afterMove(stateRef.current, to, Date.now(), REDIRECT_KEEP_MS), pendingSetup: null };
        await save(next);
        // 3. Publish the index with the new certificate here and as the redirect at the old storages.
        const hooks = storageMoveHooks();
        let published = false;
        let cancelled: OpenInvitationSummary[] = [];
        if (hooks) {
          cancelled = await hooks.openInvitations(rotation.previous).catch(() => []);
          try {
            await hooks.publishAfterMove({
              cert: rotation.cert,
              to: writeAdapter(to),
              redirects: next.previous.filter((p) => p.config.kind !== 'https').map((p) => writeAdapter(p.config)),
            });
            await save({ ...stateRef.current, republishPending: false });
            published = true;
          } catch (e) {
            console.warn('Publishing after the move failed; the sync engine retries', e);
          }
        }
        return { rotation, cancelled, published };
      } finally {
        switching.current = false;
      }
    },
    [save],
  );

  const api = useMemo<StorageApi>(() => {
    const access: StorageAccess = {
      config: () => stateRef.current.current,
      writeAdapter: () => (stateRef.current.current ? writeAdapter(stateRef.current.current) : null),
      readAdapter: () => (stateRef.current.current ? readAdapter(stateRef.current.current) : null),
      readAddress: () => stateRef.current.current?.readUrl ?? null,
      redirects: () => stateRef.current.previous
        .filter((p) => p.config.kind !== 'https')
        .map((p) => ({ config: p.config, adapter: writeAdapter(p.config), keepUntil: p.keepUntil })),
      republishPending: () => stateRef.current.republishPending,
      markRepublished: () => save({ ...stateRef.current, republishPending: false }),
    };
    return {
      loaded,
      state,
      switchTo,
      async updateCurrent(config) {
        const cur = stateRef.current.current;
        if (!cur || !sameWriteTarget(cur, config)) throw new Error('storage: the storage address changed, use switchTo');
        await save({ ...stateRef.current, current: config, lastTestAt: Date.now() });
      },
      async markTested(at) {
        await save({ ...stateRef.current, lastTestAt: at });
      },
      async forgetPrevious(readUrl) {
        await save({ ...stateRef.current, previous: stateRef.current.previous.filter((p) => p.config.readUrl !== readUrl) });
      },
      draft,
      setDraft,
      access,
      async ownershipInventory() {
        const current = stateRef.current.current;
        const receipt = stateRef.current.ownerReceipt;
        if (!current || current.kind === 'https') return null;
        const owner = identityRef.current.state.kind === 'ready' ? identityRef.current.state.record.owner : '';
        if (receipt) {
          if (owner !== receipt.owner) throw new Error('storage: reservation receipt belongs to another owner');
          await verifyReservationAtBothPaths(current, receipt);
        }
        const hooks = storageMoveHooks();
        if (!hooks) throw new Error('storage: sync ownership verifier is unavailable');
        return hooks.ownershipInventory(receipt ? { owner: receipt.owner, location: receipt.location, markerHash: receipt.markerHash } : undefined);
      },
      async prepareMoveDestination(config) {
        if (config.kind === 'https') return config;
        const owner = identityRef.current.state.kind === 'ready' ? identityRef.current.state.record.owner : '';
        const scoped = ownerScopedConfig(config, owner);
        const currentReceipt = stateRef.current.ownerReceipt;
        if (currentReceipt?.owner === owner && currentReceipt.location === scoped.readUrl) {
          await verifyReservationAtBothPaths(scoped, currentReceipt);
          return scoped;
        }
        let intent = stateRef.current.pendingSetup;
        let freshIntent = false;
        if (!intent || intent.owner !== owner || !sameWriteTarget(intent.to, scoped)) {
          intent = { to: scoped, owner, nonce: randomUUID() };
          await save({ ...stateRef.current, pendingSetup: intent });
          freshIntent = true;
        }
        try {
          if (freshIntent) {
            await initializeOwnerNamespace(scoped, ownerReservation(owner, intent.nonce));
          } else {
            const expected = ownerReservation(owner, intent.nonce);
            const receipt = { owner, location: scoped.readUrl, ...storageScopes(scoped), markerHash: packHash(expected) };
            try {
              await verifyReservationAtBothPaths(scoped, receipt);
            } catch {
              // A crash may have left only the durable intent. Initialization is
              // safe only if the namespace is still empty; its own listing check
              // refuses to adopt a partially copied or unrelated destination.
              await initializeOwnerNamespace(scoped, expected);
            }
          }
        } catch {
          throw new DestinationPreflightError();
        }
        return scoped;
      },
      async verifyMoveDestination(config) {
        if (config.kind === 'https') return;
        const owner = identityRef.current.state.kind === 'ready' ? identityRef.current.state.record.owner : '';
        const receipt = stateRef.current.ownerReceipt;
        if (receipt?.owner === owner && receipt.location === config.readUrl) {
          await verifyReservationAtBothPaths(config, receipt);
          return;
        }
        const intent = stateRef.current.pendingSetup;
        if (!intent || intent.owner !== owner || !sameWriteTarget(intent.to, config)) {
          throw new Error('storage: destination owner namespace was not preflighted');
        }
        const expected = ownerReservation(owner, intent.nonce);
        await verifyReservationAtBothPaths(config, {
          owner, location: config.readUrl, ...storageScopes(config), markerHash: packHash(expected),
        });
      },
    };
  }, [loaded, state, switchTo, save, draft]);

  return <StorageContext.Provider value={api}>{children}</StorageContext.Provider>;
}

export function useStorage(): StorageApi {
  const ctx = useContext(StorageContext);
  if (!ctx) throw new Error('useStorage() outside StorageProvider');
  return ctx;
}
