/**
 * Building and depositing the Nextcloud key copy from this device's identity (src/ncKeys/blob.ts),
 * and opening the app in a browser from the copy (restore, as with the 12 words).
 */
import { decodePrimaryIdentity, fromB64Url, ready, type Identity } from '@triangulair/crypto';

import { restoreWithIdentity, type Joined, type NewDeviceDeps } from '../devices/sessions';
import { primaryFromPhrase } from '../identity/create';
import type { IdentityApi } from '../identity/IdentityProvider';
import { reconnectTarget } from '../nextcloud/reconnect';
import { sessionStorageConfig } from '../nextcloud/storage';
import type { NextcloudConfig } from '../nextcloud/config';
import { unwrapKeys, wrapKeys, type NcKeysPayload } from './blob';
import type { KeysClient, ServedKeys } from './api';
import type { KeysStatus } from './rules';

/** This device can open my master key without asking (primary device, or the phrase still waiting for the kit). */
export async function hasMasterAtHand(identity: Pick<IdentityApi, 'secrets'>): Promise<boolean> {
  const s = identity.secrets;
  if (!s) return false;
  const [primary, pending] = await Promise.all([s.get('primary-identity'), s.get('pending-phrase')]);
  return !!primary || !!pending;
}

/** The payload from this device: its primary blob, else the pending phrase, else the typed 12 words. */
export async function buildPayload(identity: IdentityApi, typedPhrase?: string): Promise<NcKeysPayload> {
  const state = identity.state;
  if (state.kind !== 'ready' || !identity.secrets) throw new Error('identity not ready');
  await ready();
  const owner = state.record.owner;
  let tlpi = typedPhrase ? null : await identity.secrets.get('primary-identity');
  if (!tlpi) {
    const phrase = typedPhrase ?? (await identity.secrets.get('pending-phrase'));
    if (!phrase) throw new Error('master-key-needed');
    tlpi = primaryFromPhrase(phrase.trim().toLowerCase().split(/\s+/).join(' '), owner);
  }
  const cert = await identity.currentSharingCert();
  return { v: 1, owner, primaryIdentity: tlpi, location: cert.location ?? null, rotation: cert.rotation, savedAt: Date.now() };
}

/** Wraps for this Nextcloud account and stores it. */
export async function depositKeys(client: KeysClient, uid: string, payload: NcKeysPayload): Promise<KeysStatus> {
  await ready();
  return client.store(wrapKeys(payload, uid));
}

/**
 * Opens my identity from the served copy and restores this browser as a new device of mine (its
 * own device keys and certificate), my storage being the Nextcloud folder with the browser's
 * session when it is my certified read address (no credentials kept; the reconnect rule of
 * nextcloud/reconnect.ts). Throws RestoreFailed (devices/sessions.ts) or an Error.
 */
export async function restoreFromServed(served: ServedKeys, config: NextcloudConfig, deps: NewDeviceDeps): Promise<Joined> {
  const user = config.user;
  if (!user) throw new Error('notLoggedIn');
  await ready();
  const payload = unwrapKeys(served, user.uid);
  return restoreFromPayload(payload, config, deps);
}

/** The same from a payload. */
export async function restoreFromPayload(payload: Pick<NcKeysPayload, 'primaryIdentity' | 'location'>, config: NextcloudConfig, deps: NewDeviceDeps): Promise<Joined> {
  await ready();
  const location = payload.location ?? config.share?.readUrl ?? null;
  if (!location) throw new Error('no-location');
  let id: Identity | null = null;
  try {
    id = decodePrimaryIdentity(fromB64Url(payload.primaryIdentity, 'primaryIdentity'));
    // restoreWithIdentity wipes the identity when it returns (the finally below is a second, harmless wipe).
    const joined = await restoreWithIdentity(id, location, deps, { primary: false });
    return withNextcloudSession(joined, config);
  } finally {
    id?.master.secretKey.fill(0);
    id?.vaultKey.fill(0);
  }
}

/**
 * A browser restored on the Nextcloud origin (key copy, passkey): its storage is the Nextcloud folder
 * with the browser's session when that folder's public link is my certified read address (no
 * credentials kept; the reconnect rule of nextcloud/reconnect.ts); otherwise what the vault gave.
 */
export function withNextcloudSession(joined: Joined, config: NextcloudConfig | null): Joined {
  const user = config?.user;
  if (!config || !user) return joined;
  try {
    const t = reconnectTarget(null, config.server, user, config.share, joined.sharing.cert.location ?? null);
    return { ...joined, storage: sessionStorageConfig(config.server, { ...user, davUrl: t.url }, t.readUrl, t.shareLink) };
  } catch {
    // Not this account's TrianguLair folder: the storage found in my vault (or none: Settings › Storage).
    return joined;
  }
}
