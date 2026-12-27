/**
 * My identity on this device: loads it from the secret store on start,
 * creates it on first launch, and keeps the phrase only until the recovery
 * kit is saved and the phrase checked. Secrets never go into React state; screens read the
 * phrase through `readPendingPhrase()` when they show it.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { fromB64Url, issueDeviceCert, openSharingKey, ready, toB64Url, type DeviceCert, type Identity, type SharingCert, type SharingKey } from '@triangulair/crypto';

import { OSM_FIXTURES } from '../config';
import { getSetting, setSetting } from '../data/deviceSettings';
import { markJoined } from '../firstLaunch/emptyOffer';
import { decodePendingMove, encodePendingMove, joinedIdentity, moveIdentity, type MovedIdentity, type PendingMove } from '../devices/identity';
import { DEVICE_NAME_KEY, MOVED_FROM_KEY, movedFrom } from '../devices/local';
import type { Joined } from '../devices/sessions';
import { masterIdentity, rotateStoredSharingKey, type CertChange, type MasterKeySource, type RotationResult, type SharingCertRotation } from '../storage/certify';
import { LOCAL_ONLY, serializeStorageState } from '../storage/state';
import { parseSyncKeys, serializeSyncKeys } from '../sync/keys';
import { checkStoredIdentity, createIdentity, parseDeviceKeys, parseIdentityRecord, primaryFromPhrase, storedIdentityKind, type CreatedIdentity, type IdentityRecord } from './create';
import { onboardingFromSetting, type OnboardingStep } from '../firstLaunch/steps';
import { keysChanged } from '../ncKeys/events';
import { encodeRecoveryCopy, parseRecoveryCopy, sealRecoveryCopy } from './recovery';
import { openSecretStore, type SecretStore } from './secretStore';

export interface Profile {
  name: string;
  /** data: URI of a small square JPEG, or null. */
  avatar: string | null;
}

export type { OnboardingStep } from '../firstLaunch/steps';

export type IdentityState =
  | { kind: 'loading' }
  /**
   * No identity on this device. `keysMissing`: an identity record is there but its keys are not
   * (system restore without the system vault): nothing syncs or writes, the recovery kit is asked.
   */
  | { kind: 'none'; secretStore: SecretStore['kind']; keysMissing?: boolean }
  | { kind: 'error'; error: unknown }
  | {
      kind: 'ready';
      record: IdentityRecord;
      profile: Profile;
      secretStore: SecretStore['kind'];
      /** The phrase is still on this device, waiting for the recovery kit. */
      kitPending: boolean;
      /**
       * The kit was saved (`record.kitSavedAt`) but the phrase not checked yet: it stays on this
       * device until the light check (or « Vérifier plus tard »), with a reminder in Settings and
       * What's new.
       */
      kitUnverified: boolean;
      onboarding: OnboardingStep;
    };

export interface IdentityApi extends SharingCertRotation {
  state: IdentityState;
  /** Starts creating the keys in the background (profile screen). Idempotent; resolves when they are ready. */
  prepare(): Promise<void>;
  /** Stores the prepared identity with the profile; `onboarding` is the next step (default: storage). */
  create(profile: Profile, onboarding?: OnboardingStep): Promise<void>;
  updateProfile(profile: Profile): void;
  setOnboarding(step: OnboardingStep): void;
  /** The phrase while the kit is pending, else null. */
  readPendingPhrase(): Promise<string | null>;
  /** The kit was saved, copied, printed or written down: the phrase waits for the check. */
  saveKit(): Promise<void>;
  /** The words were checked: forget the phrase on this device. */
  confirmKit(): Promise<void>;
  /** Primary device on/off. Turning it on needs the phrase (pending one, or typed). Throws "phrase-mismatch". */
  setPrimary(on: boolean, typedPhrase?: string): Promise<void>;
  secrets: SecretStore | null;
  /** Checks typed words against my identity (master key prompts). */
  checkPhrase(phrase: string): Promise<boolean>;
  /** My current sharing key (to export it to a new device, T-206). */
  currentSharingKey(): Promise<SharingKey>;
  /** Master-signed certificate for a new device of mine (primary device or the 12 words). */
  certifyDevice(pub: { device: string; box: string }, master: MasterKeySource): Promise<DeviceCert>;
  /**
   * The phrase copy of my current sharing key (restore with the 12 words), sealed now with the
   * master key (`master`: primary device or the 12 words), for an identity that has none or an
   * older one (devices review F-05). Uploaded at the next sync.
   */
  writeRecoveryCopy(master: MasterKeySource): Promise<void>;
  /** First launch on a new device: store what the other device (or the phrase) gave, then open the app. */
  adoptJoined(joined: Joined, opts: { deviceName: string; profileName: string }): Promise<void>;
  /** "Declare the primary device lost": the 12 words of my identity → the new identity (nothing stored yet). Throws "phrase-mismatch". */
  prepareMove(phrase: string): Promise<MovedIdentity>;
  /** Records the move before anything changes (an interrupted move is finished at the next launch). */
  beginMove(moved: MovedIdentity): Promise<void>;
  /** Then switch this device to it (the new kit is pending). */
  adoptMovedIdentity(moved: MovedIdentity): Promise<void>;
}

const IdentityContext = createContext<IdentityApi | null>(null);

const PROFILE_KEY = 'profile';
const ONBOARDING_KEY = 'onboarding';

function readProfile(): Profile {
  try {
    const o = JSON.parse(getSetting(PROFILE_KEY) ?? 'null') as Partial<Profile> | null;
    return { name: typeof o?.name === 'string' ? o.name : '', avatar: typeof o?.avatar === 'string' ? o.avatar : null };
  } catch {
    return { name: '', avatar: null };
  }
}

function readOnboarding(): OnboardingStep {
  return onboardingFromSetting(getSetting(ONBOARDING_KEY));
}

/** Web test builds in fixture mode: `?autostart=1[&name=…]` skips the first launch (screenshots, end-to-end tests). */
function autostartName(): string | null {
  if (Platform.OS !== 'web' || !OSM_FIXTURES || typeof window === 'undefined') return null;
  try {
    const q = new URLSearchParams(window.location.search);
    return q.get('autostart') === '1' ? (q.get('name') ?? 'Alex') : null;
  } catch {
    return null;
  }
}

/** Stores a phrase copy of `sharing` unless the stored one is already for this certificate. */
async function keepRecoveryCopy(store: SecretStore, sharing: SharingKey, id: Identity): Promise<void> {
  const cur = parseRecoveryCopy(await store.get('recovery-copy'));
  if (cur && cur.rotation === sharing.cert.rotation && cur.key === sharing.cert.key) return;
  await store.set('recovery-copy', sealRecoveryCopy(sharing, id).store);
}

/**
 * Switches this device to the new identity of a move (devices review F-08). Resumable: the move is
 * in `pending-move` from before anything changed, and the identity record is written last; a
 * launch that finds `pending-move` with the old record finishes it.
 */
async function writeMovedIdentity(store: SecretStore, p: PendingMove): Promise<void> {
  const prev = parseSyncKeys(await store.get('sync-keys'));
  const known = prev.previousSharingKeys.some((k) => toB64Url(k.publicKey) === toB64Url(p.previousSharing.publicKey));
  await store.set('sync-keys', serializeSyncKeys({ previousSharingKeys: known ? prev.previousSharingKeys : [p.previousSharing, ...prev.previousSharingKeys], previousVaultKeys: [] }));
  await store.set('device-keys', p.secrets.deviceKeys);
  await store.set('sharing-key', p.secrets.sharingKey);
  await store.set('primary-identity', p.secrets.primaryIdentity);
  await store.set('recovery-copy', encodeRecoveryCopy(p.vaultCopy, p.cert));
  await store.set('pending-phrase', p.phrase);
  // The local database moves to the new owner id when it is opened again (DataProvider).
  setSetting(MOVED_FROM_KEY, JSON.stringify([...new Set([...movedFrom(), p.from])]));
  await store.set('identity', JSON.stringify(p.record));
  await store.remove('pending-move');
}

/**
 * Stores what a new device received (another device, the 12 words, or the copy kept in Nextcloud,
 * src/ncKeys) with its settings; the identity record last. Returns the record.
 */
export async function storeJoined(store: SecretStore, joined: Joined, opts: { deviceName: string; profileName: string; now?: number }): Promise<IdentityRecord> {
  const now = opts.now ?? Date.now();
  const { record, secrets: s } = joinedIdentity(joined, now);
  await store.set('device-keys', s.deviceKeys);
  await store.set('sharing-key', s.sharingKey);
  if (s.primaryIdentity) await store.set('primary-identity', s.primaryIdentity);
  if (joined.vaultCopy) await store.set('recovery-copy', encodeRecoveryCopy(joined.vaultCopy, joined.sharing.cert));
  await store.set('storage', serializeStorageState({ ...LOCAL_ONLY, current: joined.storage, connectedAt: joined.storage ? now : null }));
  setSetting(PROFILE_KEY, JSON.stringify({ name: opts.profileName, avatar: null } satisfies Profile));
  setSetting(ONBOARDING_KEY, 'done');
  setSetting(DEVICE_NAME_KEY, opts.deviceName);
  // My places come from my storage: no demo seed on this device, and never the empty-account
  // offer (import, example places): firstLaunch/emptyOffer.ts.
  setSetting('demo-seeded', '1');
  markJoined(record.owner);
  setSetting('hint-add', 'seen');
  setSetting('protect-snoozed', String(now));
  // Written last: an interrupted join leaves no half identity behind.
  await store.set('identity', JSON.stringify(record));
  return record;
}

async function persist(store: SecretStore, created: CreatedIdentity): Promise<void> {
  await store.set('device-keys', created.secrets.deviceKeys);
  await store.set('sharing-key', created.secrets.sharingKey);
  await store.set('recovery-copy', encodeRecoveryCopy(created.vaultCopy, checkStoredIdentity(created.record, created.secrets).sharing.cert));
  if (created.secrets.primaryIdentity) await store.set('primary-identity', created.secrets.primaryIdentity);
  await store.set('pending-phrase', created.phrase);
  // Written last: an interrupted first launch leaves no half identity behind.
  await store.set('identity', JSON.stringify(created.record));
}

export function IdentityProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<IdentityState>({ kind: 'loading' });
  const [secrets, setSecrets] = useState<SecretStore | null>(null);
  const prepared = useRef<Promise<CreatedIdentity> | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const store = await openSecretStore();
      await ready();
      let record = parseIdentityRecord(await store.get('identity'));
      // An identity move interrupted after it began (F-08): finish it.
      const pendingMove = decodePendingMove(await store.get('pending-move'));
      if (pendingMove && record?.owner === pendingMove.from) {
        await writeMovedIdentity(store, pendingMove);
        record = pendingMove.record;
      } else if (pendingMove) await store.remove('pending-move');
      if (!record) {
        const auto = autostartName();
        if (auto !== null) {
          const created = createIdentity({ primary: true });
          await persist(store, created);
          setSetting(PROFILE_KEY, JSON.stringify({ name: auto, avatar: null }));
          setSetting(ONBOARDING_KEY, 'done');
          setSetting('hint-add', 'seen');
          setSetting('protect-snoozed', String(Date.now()));
          // The test builds' seed counts as example places: their banner would cover the map in
          // every test. `&examplesBanner=1` keeps it (e2e of the banner itself).
          if (new URLSearchParams(globalThis.location?.search ?? '').get('examplesBanner') !== '1') setSetting('examples-banner', 'hidden');
          record = created.record;
        }
      }
      if (cancelled) return;
      setSecrets(store);
      if (!record) {
        setState({ kind: 'none', secretStore: store.kind });
        return;
      }
      const [deviceKeys, sharingKey, primaryIdentity, pending] = await Promise.all([
        store.get('device-keys'),
        store.get('sharing-key'),
        store.get('primary-identity'),
        store.get('pending-phrase'),
      ]);
      if (storedIdentityKind(record, { deviceKeys, sharingKey }) === 'keys-missing' || !deviceKeys || !sharingKey) {
        // Spec "Error cases", key missing from the phone's vault: blocked before any write.
        console.warn('identity: the keys of this device are missing from the system vault');
        setState({ kind: 'none', secretStore: store.kind, keysMissing: true });
        return;
      }
      checkStoredIdentity(record, { deviceKeys, sharingKey, primaryIdentity });
      if (cancelled) return;
      setState({
        kind: 'ready',
        record: { ...record, primary: !!primaryIdentity },
        profile: readProfile(),
        secretStore: store.kind,
        kitPending: pending !== null && !record.kitSavedAt,
        kitUnverified: pending !== null && !!record.kitSavedAt,
        onboarding: readOnboarding(),
      });
    })().catch((error: unknown) => {
      console.error('Could not load the identity', error);
      if (!cancelled) setState({ kind: 'error', error });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const prepare = useCallback((): Promise<void> => {
    if (prepared.current) return prepared.current.then(() => undefined);
    // Next tick: the profile screen renders first, the keys are made meanwhile.
    prepared.current = ready().then(
      () => new Promise<CreatedIdentity>((resolve, reject) => setTimeout(() => {
        try {
          // Primary device by default: the first device keeps the master key, so adding the next
          // device by QR code (the spec's default way) works without typing the 12 words.
          resolve(createIdentity({ primary: true }));
        } catch (e) {
          reject(e);
        }
      }, 0)),
    );
    const p = prepared.current;
    p.catch(() => {
      if (prepared.current === p) prepared.current = null;
    });
    return p.then(() => undefined);
  }, []);

  const create = useCallback(
    async (profile: Profile, onboarding: OnboardingStep = 'storage') => {
      if (!secrets) throw new Error('identity: secret store not open');
      if (!prepared.current) void prepare().catch(() => {});
      const created = await prepared.current!;
      await persist(secrets, created);
      prepared.current = null;
      setSetting(PROFILE_KEY, JSON.stringify(profile));
      setSetting(ONBOARDING_KEY, onboarding);
      setState({ kind: 'ready', record: created.record, profile, secretStore: secrets.kind, kitPending: true, kitUnverified: false, onboarding });
    },
    [secrets, prepare],
  );

  const updateRecord = useCallback(
    async (patch: Partial<IdentityRecord>, extra: Partial<Extract<IdentityState, { kind: 'ready' }>> = {}) => {
      const s = stateRef.current;
      if (!secrets || s.kind !== 'ready') return;
      const next: IdentityRecord = { ...s.record, ...patch };
      await secrets.set('identity', JSON.stringify(next));
      setState((cur) => (cur.kind === 'ready' ? { ...cur, ...extra, record: next } : cur));
    },
    [secrets],
  );

  const api = useMemo<IdentityApi>(
    () => ({
      state,
      secrets,
      prepare,
      create,
      updateProfile(profile) {
        setSetting(PROFILE_KEY, JSON.stringify(profile));
        setState((s) => (s.kind === 'ready' ? { ...s, profile } : s));
      },
      setOnboarding(step) {
        setSetting(ONBOARDING_KEY, step);
        setState((s) => (s.kind === 'ready' ? { ...s, onboarding: step } : s));
      },
      async readPendingPhrase() {
        return secrets ? secrets.get('pending-phrase') : null;
      },
      async confirmKit() {
        if (!secrets) return;
        await secrets.remove('pending-phrase');
        const s = stateRef.current;
        await updateRecord({ kitSavedAt: (s.kind === 'ready' && s.record.kitSavedAt) || Date.now() }, { kitPending: false, kitUnverified: false });
      },
      async saveKit() {
        await updateRecord({ kitSavedAt: Date.now() }, { kitPending: false, kitUnverified: true });
      },
      async setPrimary(on, typedPhrase) {
        if (!secrets || state.kind !== 'ready') return;
        if (!on) {
          await secrets.remove('primary-identity');
          await updateRecord({ primary: false });
          return;
        }
        const phrase = typedPhrase ?? (await secrets.get('pending-phrase'));
        if (!phrase) throw new Error('phrase-needed');
        await ready();
        await secrets.set('primary-identity', primaryFromPhrase(phrase, state.record.owner));
        await updateRecord({ primary: true });
      },
      async currentSharingCert(): Promise<SharingCert> {
        if (!secrets || state.kind !== 'ready') throw new Error('identity not ready');
        const [deviceKeys, sharingKey] = await Promise.all([secrets.get('device-keys'), secrets.get('sharing-key')]);
        if (!deviceKeys || !sharingKey) throw new Error('identity: device keys are missing');
        await ready();
        return openSharingKey(fromB64Url(sharingKey, 'sharingKey'), parseDeviceKeys(deviceKeys), { expectedOwner: state.record.owner }).cert;
      },
      async rotateSharingCert(change: CertChange, master: MasterKeySource): Promise<RotationResult> {
        if (!secrets || state.kind !== 'ready') throw new Error('identity not ready');
        const [deviceKeys, sharingKey, primaryIdentity] = await Promise.all([secrets.get('device-keys'), secrets.get('sharing-key'), secrets.get('primary-identity')]);
        if (!deviceKeys || !sharingKey) throw new Error('identity: device keys are missing');
        await ready();
        const result = rotateStoredSharingKey(state.record, { deviceKeys, sharingKey, primaryIdentity }, change, master);
        // Other devices get the new key from the sync engine (keys/<device>.bin, T-206/T-207); the
        // phrase-protected copy goes to keys/<owner>.bin at the next pass.
        if (change.newKey) {
          // The old key pair stays readable: friends may still wrap to it until they read the new certificate.
          const prev = parseSyncKeys(await secrets.get('sync-keys'));
          const old = openSharingKey(fromB64Url(sharingKey, 'sharingKey'), parseDeviceKeys(deviceKeys), { expectedOwner: state.record.owner });
          await secrets.set('sync-keys', serializeSyncKeys({
            previousSharingKeys: [old.keyPair, ...prev.previousSharingKeys],
            previousVaultKeys: [{ key: old.vaultDataKey, rotation: old.cert.rotation, revoked: [...old.cert.revoked_devices] }, ...prev.previousVaultKeys],
          }));
        }
        await secrets.set('sharing-key', result.sealedForThisDevice);
        await secrets.set('recovery-copy', encodeRecoveryCopy(result.vaultCopy, result.cert));
        // The Nextcloud key copy, when it is on, records the new rotation (src/ncKeys).
        setTimeout(keysChanged, 0);
        return result;
      },
      async currentSharingKey(): Promise<SharingKey> {
        if (!secrets || state.kind !== 'ready') throw new Error('identity not ready');
        const [deviceKeys, sharingKey] = await Promise.all([secrets.get('device-keys'), secrets.get('sharing-key')]);
        if (!deviceKeys || !sharingKey) throw new Error('identity: device keys are missing');
        await ready();
        return openSharingKey(fromB64Url(sharingKey, 'sharingKey'), parseDeviceKeys(deviceKeys), { expectedOwner: state.record.owner });
      },
      async certifyDevice(pub, master): Promise<DeviceCert> {
        if (!secrets || state.kind !== 'ready') throw new Error('identity not ready');
        const [deviceKeys, sharingKey, primaryIdentity] = await Promise.all([secrets.get('device-keys'), secrets.get('sharing-key'), secrets.get('primary-identity')]);
        if (!deviceKeys || !sharingKey) throw new Error('identity: device keys are missing');
        await ready();
        const id = masterIdentity(state.record, { deviceKeys, sharingKey, primaryIdentity }, master);
        try {
          const cert = issueDeviceCert(id, pub);
          // The master key is at hand: refresh the phrase copy of my key if needed (devices review F-05).
          await keepRecoveryCopy(secrets, openSharingKey(fromB64Url(sharingKey, 'sharingKey'), parseDeviceKeys(deviceKeys), { expectedOwner: state.record.owner }), id);
          return cert;
        } finally {
          id.master.secretKey.fill(0);
          id.vaultKey.fill(0);
        }
      },
      async writeRecoveryCopy(master): Promise<void> {
        if (!secrets || state.kind !== 'ready') throw new Error('identity not ready');
        const [deviceKeys, sharingKey, primaryIdentity] = await Promise.all([secrets.get('device-keys'), secrets.get('sharing-key'), secrets.get('primary-identity')]);
        if (!deviceKeys || !sharingKey) throw new Error('identity: device keys are missing');
        await ready();
        const id = masterIdentity(state.record, { deviceKeys, sharingKey, primaryIdentity }, master);
        try {
          await secrets.set('recovery-copy', sealRecoveryCopy(openSharingKey(fromB64Url(sharingKey, 'sharingKey'), parseDeviceKeys(deviceKeys), { expectedOwner: state.record.owner }), id).store);
        } finally {
          id.master.secretKey.fill(0);
          id.vaultKey.fill(0);
        }
      },
      async adoptJoined(joined, opts) {
        if (!secrets) throw new Error('identity: secret store not open');
        const record = await storeJoined(secrets, joined, opts);
        const profile: Profile = { name: opts.profileName, avatar: null };
        setState({ kind: 'ready', record, profile, secretStore: secrets.kind, kitPending: false, kitUnverified: false, onboarding: 'done' });
      },
      async prepareMove(phrase) {
        if (!secrets || state.kind !== 'ready') throw new Error('identity not ready');
        const [deviceKeys, sharingKey] = await Promise.all([secrets.get('device-keys'), secrets.get('sharing-key')]);
        if (!deviceKeys || !sharingKey) throw new Error('identity: device keys are missing');
        await ready();
        const device = parseDeviceKeys(deviceKeys);
        const current = openSharingKey(fromB64Url(sharingKey, 'sharingKey'), device, { expectedOwner: state.record.owner });
        return moveIdentity(phrase, state.record, device, current, Date.now());
      },
      async beginMove(moved) {
        if (!secrets || state.kind !== 'ready') throw new Error('identity not ready');
        await secrets.set('pending-move', encodePendingMove(moved, state.record.owner));
      },
      async adoptMovedIdentity(moved) {
        if (!secrets || state.kind !== 'ready') throw new Error('identity not ready');
        const p = decodePendingMove(encodePendingMove(moved, state.record.owner))!;
        await writeMovedIdentity(secrets, p);
        setState((cur) => (cur.kind === 'ready' ? { ...cur, record: moved.record, kitPending: true, kitUnverified: false } : cur));
        // The Nextcloud key copy, when it is on, now holds the new identity (src/ncKeys).
        setTimeout(keysChanged, 0);
      },
      async checkPhrase(phrase: string): Promise<boolean> {
        if (state.kind !== 'ready') return false;
        await ready();
        try {
          primaryFromPhrase(phrase.trim().toLowerCase().split(/\s+/).join(' '), state.record.owner);
          return true;
        } catch {
          return false;
        }
      },
    }),
    [state, secrets, prepare, create, updateRecord],
  );

  return <IdentityContext.Provider value={api}>{children}</IdentityContext.Provider>;
}

/** The identity state, or null outside the provider (hooks shared with tests and previews). */
export function useMaybeIdentityState(): IdentityState | null {
  return useContext(IdentityContext)?.state ?? null;
}

export function useIdentity(): IdentityApi {
  const ctx = useContext(IdentityContext);
  if (!ctx) throw new Error('useIdentity() outside IdentityProvider');
  return ctx;
}

/** My identity record; only below a screen that checked the identity is ready. */
export function useReadyIdentity(): Extract<IdentityState, { kind: 'ready' }> {
  const { state } = useIdentity();
  if (state.kind !== 'ready') throw new Error('identity not ready');
  return state;
}
