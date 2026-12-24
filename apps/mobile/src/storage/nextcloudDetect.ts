/**
 * Recognizes a Nextcloud behind WebDAV settings that do not say so (settings made before the
 * Nextcloud form, or set up as « WebDAV » with an app password): from the folder's address alone,
 * `<server>/remote.php/dav/files/<user>/<folder>/` or the legacy `<server>/remote.php/webdav/<folder>/`
 * (`<server>`: the origin and any sub-path before `/remote.php`, a Nextcloud installed in a
 * sub-folder). Drops (lists/drops.ts) use it directly; `upgradeToNextcloud` turns such settings
 * into Nextcloud ones (flavor and server, a config field, not user data: StorageProvider keeps the
 * old value aside), when `<server>/status.php` does not say it is something else.
 */
import type { FetchLike } from '@triangulair/storage';

import { NEXTCLOUD_FOLDER, asNextcloud, nextcloudDavUrl, sameWriteTarget, type StorageConfig, type StorageDraft, type WebDavConfig } from './config';
import { nextcloudUserId } from './nextcloud';
import { nextcloudShape } from './nextcloudShape';

export { nextcloudShape, type NextcloudShape } from './nextcloudShape';

/** Why settings are not a Nextcloud with drops (shown as a detail, community/GuestSuggestions.tsx). */
export type NotNextcloud = 'noStorage' | 'notWebdav' | 'notNextcloud' | 'rootFolder';

/** Null when these settings can take Nextcloud drops (by their flavor or their address), else why not. */
export function notNextcloudReason(c: StorageConfig | null): NotNextcloud | null {
  if (!c) return 'noStorage';
  if (c.kind !== 'webdav') return 'notWebdav';
  const s = nextcloudShape(c.url);
  if (!s) return 'notNextcloud';
  return s.folderPath ? null : 'rootFolder';
}

/** `true`: a Nextcloud; `false`: it answered as something else; `null`: no answer (CORS, offline). */
const statusCache = new Map<string, boolean | null>();

export async function isNextcloudServer(server: string, f: FetchLike = (i, init) => globalThis.fetch(i, init)): Promise<boolean | null> {
  const known = statusCache.get(server);
  if (known !== undefined && known !== null) return known;
  let v: boolean | null;
  try {
    const r = await f(`${server}/status.php`, {
      headers: { Accept: 'application/json' },
      credentials: 'omit',
    });
    const o = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    v = !!r.ok && !!o && o['installed'] === true;
  } catch {
    v = null;
  }
  statusCache.set(server, v);
  return v;
}

/** Tests only. */
export function clearNextcloudStatusCache(): void {
  statusCache.clear();
}

/**
 * The same settings marked as Nextcloud ones (flavor, `nextcloud.server`, the account id), or null
 * when they already are, are not a Nextcloud's, or would not survive the Nextcloud form (a folder
 * other than "TrianguLair" at the root of the account: kept as they are, their drops still work by
 * their address). A legacy `remote.php/webdav` address becomes the `dav/files` one, with the
 * account id the server gives (`ocs/v2.php/cloud/user`), else the login name.
 */
export async function upgradeToNextcloud(c: StorageConfig | null, opts: { fetch?: FetchLike } = {}): Promise<WebDavConfig | null> {
  if (!c || c.kind !== 'webdav' || (c.flavor === 'nextcloud' && c.nextcloud) || c.nextcloud?.session) return null;
  const s = nextcloudShape(c.url);
  if (!s || s.folderPath !== `/${NEXTCLOUD_FOLDER}`) return null;
  if ((await isNextcloudServer(s.server, opts.fetch)) === false) return null;
  if (s.userId) {
    const up = asNextcloud(c);
    return up === c ? null : (up as WebDavConfig);
  }
  let userId = s.userId;
  if (!userId) {
    userId = await nextcloudUserId(s.server, { loginName: c.username, appPassword: c.password }, opts.fetch ? { fetch: opts.fetch } : {}).catch(() => c.username);
  }
  const url = s.userId ? (c.url.endsWith('/') ? c.url : `${c.url}/`) : nextcloudDavUrl(s.server, userId);
  if (!url) return null;
  const user = c.nextcloud?.user || c.username;
  return {
    ...c,
    flavor: 'nextcloud',
    url,
    nextcloud: {
      server: s.server,
      user,
      shareLink: c.nextcloud?.shareLink ?? '',
      ...(userId !== user && { userId }),
    },
  };
}

/**
 * New settings for the same folder that lost the Nextcloud fields of the current ones (settings
 * from the vault written by a device that still has « WebDAV », the « WebDAV » form saved again):
 * they keep the flavor and `nextcloud` of the current ones, with the new login name. Anything else
 * is returned as is.
 */
export function keepNextcloudFields(next: StorageConfig, cur: StorageConfig | null): StorageConfig {
  if (!cur || cur.kind !== 'webdav' || cur.flavor !== 'nextcloud' || !cur.nextcloud || cur.nextcloud.session) return next;
  if (next.kind !== 'webdav' || (next.flavor === 'nextcloud' && next.nextcloud) || next.nextcloud?.session || !sameWriteTarget(next, cur)) return next;
  const { userId, ...nc } = cur.nextcloud;
  const id = userId ?? cur.nextcloud.user;
  return {
    ...next,
    flavor: 'nextcloud',
    nextcloud: {
      ...nc,
      user: next.username,
      ...(id !== next.username && { userId: id }),
    },
  };
}

/**
 * The « WebDAV » form filled with a Nextcloud's address: null when it is not one; else `form`, the
 * Nextcloud form's fields for the same folder (its TrianguLair folder at the root: « Use my Nextcloud
 * account », Login Flow), absent for another folder (kept as typed, drops still work).
 */
export function nextcloudFormDraft(d: StorageDraft): { form?: Partial<StorageDraft> } | null {
  const s = nextcloudShape(d.davUrl.trim());
  if (!s) return null;
  if (s.folderPath !== `/${NEXTCLOUD_FOLDER}`) return {};
  const login = d.davUser.trim() || s.userId || '';
  return { form: { choice: 'nextcloud', ncServer: s.server, ncUser: login, ncPassword: d.davPassword, ncUserId: s.userId && s.userId !== login ? s.userId : '' } };
}
