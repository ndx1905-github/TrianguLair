/**
 * React side of the sync (T-210): one `SyncController` per identity and database, driven by the
 * app's life cycle (launch, foreground, background: a last pass, then nothing), the network status,
 * and my edits (`onLocalEdit`, debounced publication). Registers the storage screens' move hooks,
 * shows "This device was removed" after a remote wipe, and gives the screens the status, the people
 * I follow and What's new.
 *
 * The invitation and contacts screens (T-208/T-209) use this controller's engine: the provider
 * registers `controller.port()` with `registerSyncPort` (and again after each new engine), reads
 * every friend with the invitation keys of links I answered (`invitations-received`, until they
 * accept), and names contacts and invitations from the ContactsService.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import type { DeviceCert, SharingCert, SharingKey } from '@triangulair/crypto';
import { SqliteStateStore, type DeviceEntry } from '@triangulair/sync';

import { onLocalEdit, useMaybeData } from '../data/DataProvider';
import { clearSettings } from '../data/deviceSettings';
import { clearTranslationCache } from '../translation/cache';
import { useIdentity } from '../identity/IdentityProvider';
import { SECRET_KEYS } from '../identity/secretStore.types';
import { parseReceived } from '../contacts/local';
import { registerSyncPort, registeredContactsService } from '../contacts/registry';
import { receivedKeysFor } from '../contacts/service';
import { registerStorageMoveHooks } from '../storage/interfaces';
import { useStorage } from '../storage/StorageProvider';
import { asNextcloud, parseConfig } from '../storage/config';
import type { OpenInvitationSummary } from '../storage/interfaces';
import type { JournalEntry } from '../devices/journal';
import { deviceName, staleSync, touchClockMark } from '../devices/local';
import { clockWentBack, staleSyncAction } from '../identity/lock';
import { recoveryCopyFor } from '../identity/recovery';
import { StaleSyncLock } from './StaleSyncLock';
import { SyncController, type ControllerSnapshot } from './controller';
import { DeviceRemoved } from './DeviceRemoved';
import { watchNetwork } from './network';
import { inBackgroundGrace } from './backgroundGrace';
import { registerBlockedSource, type BlockedPerson, type ReportedList } from '../privacy/blocked';
import { ContentDeleted, type ErasePhase } from '../privacy/ContentDeleted';
import { openSyncKeys, sealForThisDevice, serializeSyncKeys } from './keys';
import type { WhatsNewEntry } from './whatsNew';
import { onClosureEvents } from '../closure/events';

export interface SyncApi {
  snapshot: ControllerSnapshot | null;
  /** Pull to refresh / "Sync now". */
  refresh(): Promise<void>;
  /** After reconnecting the storage. */
  resume(): Promise<void>;
  whatsNew(): WhatsNewEntry[];
  lastVisit(): number;
  /** Ids of the entries already read (on this device, or on another of mine). */
  whatsNewSeen(): ReadonlySet<string>;
  markVisited(): void;
  /** What's new entries dismissed with "Ignore" (no longer to handle). */
  whatsNewDismissed(): ReadonlySet<string>;
  dismissWhatsNew(id: string): void;
  log(): string[];
  /** Adds a line to the technical log (no content, keys or positions). */
  note(line: string): void;
  /** A name given on the contacts screens: their person row. */
  nameContact(owner: string, name: string): void;
  /** Settings › Devices (T-206): my devices listed in the vault. */
  devices(): DeviceEntry[];
  addDevice(cert: DeviceCert, name: string): Promise<void>;
  renameDevice(id: string, name: string): Promise<void>;
  /** A transfer slot (adding a device) whose files are deleted at expiry. */
  trackSlot(slot: string, expiresAt: number): void;
  /** T-207: after the master key issued the new certificate. */
  declareLost(r: { sharing: SharingKey; vaultCopy: Uint8Array; previous: SharingCert }, opts: { cancelInvitations: boolean }): Promise<{ cancelled: OpenInvitationSummary[]; delivered: string[]; renewedLinks: { id: string; name: string }[] }>;
  /** What my other devices changed in my places (changes since a theft). */
  journal(): JournalEntry[];
  revert(entryAt: number, placeId: string): void;
  /** Before switching to a new identity (theft of the primary device). */
  prepareIdentityMove(next: { owner: string; deviceCert: DeviceCert; deviceName: string; added: number }): Promise<void>;
  /** The controller (list sharing and followed lists, T-211/T-212); null until the identity and data are ready. */
  controller(): SyncController | null;
  /** "Delete all my content" (gap #6): the app is replaced by the progress, then the summary. */
  deleteAllContent(): void;
  blocked(): BlockedPerson[];
  block(owner: string, name: string): Promise<void>;
  unblock(owner: string): Promise<void>;
  reportedLists(): ReportedList[];
  hideReportedList(list: { id: string; name: string; owner: string; location: string }): Promise<void>;
}

const SyncContext = createContext<SyncApi | null>(null);

export function SyncProvider({ children }: { children: ReactNode }) {
  const identity = useIdentity();
  const storage = useStorage();
  const data = useMaybeData();
  const [snapshot, setSnapshot] = useState<ControllerSnapshot | null>(null);
  const [wiped, setWiped] = useState(false);
  const [erase, setErase] = useState<ErasePhase | null>(null);
  const ctl = useRef<SyncController | null>(null);
  const dataRef = useRef(data);
  dataRef.current = data;
  const accessRef = useRef(storage.access);
  accessRef.current = storage.access;
  const storageRef = useRef(storage);
  storageRef.current = storage;
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const profileName = identity.state.kind === 'ready' ? identity.state.profile.name : '';
  const nameRef = useRef(profileName);
  nameRef.current = profileName;

  const record = identity.state.kind === 'ready' ? identity.state.record : null;
  const secrets = identity.secrets;
  const store = data?.store ?? null;
  const ready = !!record && !!secrets && !!store && storage.loaded;

  useEffect(() => {
    if (!ready || !record || !secrets || !store) return;
    let alive = true;
    const c = new SyncController({
      store,
      state: new SqliteStateStore(store.repo.db),
      access: accessRef.current,
      loadKeys: async () => {
        const [deviceKeys, sharingKey, syncKeys] = await Promise.all([secrets.get('device-keys'), secrets.get('sharing-key'), secrets.get('sync-keys')]);
        if (!deviceKeys || !sharingKey) throw new Error('sync: device keys are missing');
        return openSyncKeys(record, { deviceKeys, sharingKey, syncKeys });
      },
      saveKeys: async (k) => {
        await secrets.set('sync-keys', serializeSyncKeys(k));
        await secrets.set('sharing-key', sealForThisDevice(k.sharing, record));
      },
      wipe: {
        secrets: async () => {
          for (const k of SECRET_KEYS) await secrets.remove(k).catch(() => {});
        },
        data: async () => {
          try {
            store.wipe();
          } finally {
            await dataRef.current?.erase().catch(() => {});
            clearSettings();
            await clearTranslationCache().catch(() => {});
          }
        },
      },
      onData: () => dataRef.current?.refresh(),
      onChange: () => {
        if (!alive) return;
        const s = c.snapshot();
        setSnapshot(s);
        if (s.wiped) setWiped(true);
      },
      author: () => nameRef.current || undefined,
      invitationName: (id) => registeredContactsService()?.invitationName(id),
      contactName: (owner) => registeredContactsService()?.contact(owner)?.name,
      adoptContactName: (owner, name) => registeredContactsService()?.adoptName(owner, name),
      friendKeys: async () => {
        const now = Date.now();
        const received = parseReceived(await secrets.get('invitations-received'), now);
        return (owner) => receivedKeysFor(received, owner, now);
      },
      // Kept in my vault for my other devices (a new device reads these friends at its first pass).
      receivedInvitations: async () => parseReceived(await secrets.get('invitations-received'), Date.now()),
      onEngine: () => {
        if (alive) registerSyncPort(c.port());
      },
      device: () => ({ name: deviceName(), added: record.createdAt, primary: identityRef.current.state.kind === 'ready' && identityRef.current.state.record.primary }),
      recoveryCopy: async (sharing) => {
        const [stored, primaryIdentity, pendingPhrase] = await Promise.all([secrets.get('recovery-copy'), secrets.get('primary-identity'), secrets.get('pending-phrase')]);
        const r = recoveryCopyFor(sharing, { stored, primaryIdentity, pendingPhrase });
        if (r?.store) await secrets.set('recovery-copy', r.store);
        return r?.copy ?? null;
      },
      onStorageValue: async (v) => {
        await storageRef.current.updateCurrent(asNextcloud(parseConfig(v)));
      },
    });
    ctl.current = c;
    registerStorageMoveHooks(c);
    registerBlockedSource(() => c.blocked());
    // Network status before the first pass: the browser's events on web (read at once), expo-network on phones
    // (gap #4; its first reading is asynchronous, and unknown counts as online).
    const offNet = watchNetwork((online) => c.setOnline(online));
    setSnapshot(c.snapshot());
    void c.foreground('launch');

    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void c.foreground('foreground');
      // The last pass, inside the grace period iOS allows (gap #5); nothing after it.
      else if (s === 'background') void inBackgroundGrace(() => c.background());
    });
    const offEdit = onLocalEdit(() => c.localChange());
    // A place of mine that may no longer exist (closed-place check, import): What's new and its badge.
    const offClosures = onClosureEvents(() => {
      if (alive) setSnapshot(c.snapshot());
    });
    return () => {
      alive = false;
      sub.remove();
      offEdit();
      offClosures();
      offNet();
      registerStorageMoveHooks(null);
      registerBlockedSource(null);
      registerSyncPort(null);
      c.stop();
      if (ctl.current === c) ctl.current = null;
    };
    // One controller per identity and database.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, record?.owner, secrets, store]);

  // A connect, a move, new settings or a new certificate: rebuild the engine on the new settings.
  const storageKey = `${storage.state.current?.readUrl ?? ''} ${storage.state.current ? JSON.stringify(storage.state.current) : ''} ${storage.state.republishPending}`;
  const firstKey = useRef<string | null>(null);
  useEffect(() => {
    const c = ctl.current;
    if (!c) return;
    if (firstKey.current === null) {
      firstKey.current = storageKey;
      return;
    }
    if (firstKey.current === storageKey) return;
    firstKey.current = storageKey;
    // New settings (« Use my Nextcloud account », recognized as a Nextcloud): my drops are checked again at once.
    void c
      .rebuild()
      .then(() => c.refresh())
      .then(() => c.recheckGuestDrops())
      .catch((e: unknown) => console.warn('Could not rebuild the sync engine', e));
  }, [storageKey, snapshot?.ready]);

  const refresh = useCallback(async () => ctl.current?.refresh(), []);
  const nameContact = useCallback((owner: string, name: string) => ctl.current?.nameContact(owner, name), []);
  const api = useMemo<SyncApi>(
    () => ({
      snapshot,
      refresh,
      resume: async () => ctl.current?.resume(),
      whatsNew: () => ctl.current?.whatsNew.entries() ?? [],
      lastVisit: () => ctl.current?.whatsNew.lastVisit() ?? 0,
      whatsNewSeen: () => ctl.current?.whatsNew.seenIds() ?? new Set<string>(),
      // Read and ignored go to my other devices too (marks in my document, published like an edit).
      markVisited: () => {
        const c = ctl.current;
        if (!c) return;
        c.whatsNew.markVisited(Date.now());
        c.localChange();
        setSnapshot(c.snapshot());
      },
      whatsNewDismissed: () => ctl.current?.whatsNew.dismissed() ?? new Set<string>(),
      dismissWhatsNew: (id: string) => {
        const c = ctl.current;
        if (!c) return;
        c.whatsNew.dismiss(id);
        c.localChange();
        setSnapshot(c.snapshot());
      },
      log: () => ctl.current?.log() ?? [],
      note: (line: string) => ctl.current?.note(line),
      nameContact,
      devices: () => ctl.current?.devices() ?? [],
      addDevice: async (cert, name) => {
        if (!ctl.current) throw new Error('sync not ready');
        await ctl.current.addDevice(cert, name);
      },
      renameDevice: async (id, name) => ctl.current?.renameDevice(id, name),
      trackSlot: (slot, expiresAt) => ctl.current?.trackSlot(slot, expiresAt),
      declareLost: async (r, opts) => {
        if (!ctl.current) throw new Error('sync not ready');
        return ctl.current.declareLost(r, opts);
      },
      journal: () => ctl.current?.journal() ?? [],
      revert: (at, placeId) => ctl.current?.revert(at, placeId),
      prepareIdentityMove: async (next) => {
        if (!ctl.current) throw new Error('sync not ready');
        await ctl.current.prepareIdentityMove(next);
      },
      controller: () => ctl.current,
      deleteAllContent: () => {
        const c = ctl.current;
        if (!c) return;
        setErase({ kind: 'running', step: 'content' });
        void c
          .deleteAllContent((step) => setErase({ kind: 'running', step }))
          .then((summary) => setErase({ kind: 'done', summary }))
          .catch((e: unknown) => {
            console.warn('Could not delete all the content', e);
            setErase({ kind: 'failed', message: e instanceof Error ? e.message : String(e) });
          });
      },
      blocked: () => ctl.current?.blocked() ?? [],
      block: async (owner, name) => ctl.current?.block(owner, name),
      unblock: async (owner) => ctl.current?.unblock(owner),
      reportedLists: () => ctl.current?.reportedLists() ?? [],
      hideReportedList: async (list) => ctl.current?.hideReportedList(list),
    }),
    [snapshot, refresh, nameContact],
  );

  // "Lock, or even wipe, if no successful sync for N days" (spec "Protections on the device").
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, []);
  const stale = useMemo(
    () => {
      // The latest time ever seen moves forward at launch, at each pass and every minute (review F-07).
      const now = Date.now();
      const last = snapshot?.lastOwnSuccess ?? null;
      const mark = touchClockMark(last, now);
      const settings = staleSync();
      const action = staleSyncAction(settings, last, now, !!snapshot?.publishes, mark);
      return { action, clock: action === 'lock' && !!settings && clockWentBack(settings, last, now, mark) };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snapshot, tick],
  );
  useEffect(() => {
    if (stale.action === 'wipe') void ctl.current?.wipeNow().catch((e: unknown) => console.warn('Could not wipe this device', e));
  }, [stale.action]);

  useEffect(() => {
    if (wiped) registerSyncPort(null);
  }, [wiped]);

  // "Delete all my content": its progress and summary replace the app (the database closes underneath).
  if (erase) return <ContentDeleted phase={erase} onRetry={() => api.deleteAllContent()} onBack={() => setErase(null)} />;
  if (wiped) return <DeviceRemoved />;
  return (
    <SyncContext.Provider value={api}>
      {children}
      {stale.action === 'lock' && <StaleSyncLock days={staleSync()?.days ?? 0} clock={stale.clock} onSync={refresh} />}
    </SyncContext.Provider>
  );
}

export function useSync(): SyncApi {
  const ctx = useContext(SyncContext);
  if (!ctx) throw new Error('useSync() outside SyncProvider');
  return ctx;
}

export function useMaybeSync(): SyncApi | null {
  return useContext(SyncContext);
}
