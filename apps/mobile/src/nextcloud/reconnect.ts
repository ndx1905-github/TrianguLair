/**
 * "Use my Nextcloud account" (the web app served by the Nextcloud app, page inside Nextcloud or
 * its public route): a device whose storage credentials are missing or refused connects again
 * without typing anything. Login Flow v2 started from this page, in the same browser (one click,
 * "Grant access"), gives this device its own app password, revocable in Nextcloud › Settings ›
 * Security › Devices & sessions.
 *
 * The folder and read address stay the ones my account already uses (received when this device
 * was paired, or in the vault): never the folder the Nextcloud app names if that is another one,
 * which would split my places in two. When they differ, the screen offers to point the Nextcloud
 * app's setting at my folder instead (so its automatic public link is the right one).
 *
 * Pure helpers (tested) and the one request that changes the Nextcloud app's folder setting.
 */
import type { FetchLike } from '@triangulair/storage';

import type { StorageConfig, WebDavConfig } from '../storage/config';
import { nextcloudHeaders, type AppPassword, type NextcloudShare, type NextcloudUser } from './config';
import type { NextcloudUrls } from './env';
import { phoneStorageConfig } from './storage';

export interface ReconnectTarget {
  /** WebDAV folder to write to (ends with "/"). */
  url: string;
  /** Read address (certified; unchanged). */
  readUrl: string;
  shareLink: string;
  /** The folder relative to the account's files ("TrianguLair", "Apps/Places"). */
  folder: string;
  /** The Nextcloud app names another folder: offer to change its setting. */
  ncFolderDiffers: boolean;
}

const trimSlashes = (s: string) => s.replace(/^\/+|\/+$/g, '');

/**
 * The folder, relative to the account's files, of a WebDAV folder address of `uid` on `server`
 * (`<server>/remote.php/dav/files/<uid>/<folder>/`); null when it is another server or account.
 */
export function davFolderOf(url: string, server: string, uid: string): string | null {
  let u: URL;
  let s: URL;
  try {
    u = new URL(url);
    s = new URL(server);
  } catch {
    return null;
  }
  if (u.origin !== s.origin) return null;
  const prefix = `${s.pathname.replace(/\/+$/, '')}/remote.php/dav/files/`;
  if (!u.pathname.startsWith(prefix)) return null;
  const [who, ...rest] = u.pathname.slice(prefix.length).split('/');
  let id: string;
  let folder: string;
  try {
    id = decodeURIComponent(who ?? '');
    folder = trimSlashes(rest.map((p) => decodeURIComponent(p)).join('/'));
  } catch {
    return null;
  }
  if (id !== uid || !folder) return null;
  return folder;
}

/**
 * Where this device reconnects: the folder of its current settings (any storage type, as long as
 * it is a folder of this account on this server), else, with no settings at all, the Nextcloud
 * app's folder only if its public link is my certified read address (`location`). Throws
 * `otherFolder` otherwise.
 */
export function reconnectTarget(current: StorageConfig | null, server: string, user: NextcloudUser, share: NextcloudShare | null, location: string | null): ReconnectTarget {
  if (current) {
    if (current.kind !== 'webdav') throw new Error('otherFolder');
    const folder = davFolderOf(current.url, server, user.uid);
    if (!folder) throw new Error('otherFolder');
    const url = current.url.endsWith('/') ? current.url : `${current.url}/`;
    return { url, readUrl: current.readUrl, shareLink: current.nextcloud?.shareLink ?? '', folder, ncFolderDiffers: folder !== trimSlashes(user.folder) };
  }
  if (!share?.readUrl || !location || share.readUrl !== location) throw new Error('otherFolder');
  return { url: user.davUrl, readUrl: share.readUrl, shareLink: share.shareUrl ?? '', folder: trimSlashes(user.folder), ncFolderDiffers: false };
}

/** This device's settings: the target folder, written with its own app password (no new certificate). */
export function reconnectConfig(t: ReconnectTarget, server: string, user: NextcloudUser, creds: AppPassword): WebDavConfig {
  return phoneStorageConfig(server, { ...user, davUrl: t.url }, t.readUrl, creds, t.shareLink);
}

/** Points the Nextcloud app's folder setting at `folder` (browser session and its CSRF token). */
export async function setNextcloudFolder(urls: NextcloudUrls, requestToken: string, folder: string, o: { fetch?: FetchLike } = {}): Promise<void> {
  const f: FetchLike = o.fetch ?? ((i, init) => globalThis.fetch(i, init));
  const res = await f(`${urls.api}/settings`, {
    method: 'PUT',
    headers: { ...nextcloudHeaders(undefined, requestToken), 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ folder }),
  });
  if (!res.ok) throw new Error(`nextcloud settings: HTTP ${res.status}`);
}
