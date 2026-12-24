/**
 * The storage settings the Nextcloud app gives without a question: the user's TrianguLair folder
 * on this Nextcloud (WebDAV) and its read-only public link as the read address friends use.
 *
 * - `sessionStorageConfig`: the page inside Nextcloud writes with the browser's session (no
 *   password stored anywhere; `nextcloud.session`). Such settings are never put in the vault for
 *   other devices (they hold no credentials) and never taken from it (src/sync/controller.ts).
 * - `phoneStorageConfig`: a phone added with "Add my phone" writes with its own app password from
 *   Login Flow v2, revocable in Nextcloud › Settings › Security › Devices & sessions.
 */
import type { StorageConfig, WebDavConfig } from '../storage/config';
import type { AppPassword, NextcloudShare, NextcloudUser } from './config';

export function sessionStorageConfig(server: string, user: NextcloudUser, readUrl: string, shareLink = ''): WebDavConfig {
  return {
    kind: 'webdav',
    flavor: 'nextcloud',
    url: user.davUrl,
    username: user.uid,
    password: '',
    readUrl,
    conditionalWrites: true,
    nextcloud: { server, user: user.uid, shareLink, ...(user.uid ? { userId: user.uid } : {}), session: true },
  };
}

export function phoneStorageConfig(server: string, user: NextcloudUser, readUrl: string, creds: AppPassword, shareLink = ''): WebDavConfig {
  return {
    kind: 'webdav',
    flavor: 'nextcloud',
    url: user.davUrl,
    username: creds.loginName,
    password: creds.appPassword,
    readUrl,
    conditionalWrites: true,
    nextcloud: { server, user: creds.loginName, shareLink, ...(user.uid !== creds.loginName ? { userId: user.uid } : {}) },
  };
}

/** Settings that write with the browser's Nextcloud session (no credentials of their own). */
export function isSessionConfig(c: StorageConfig | null | undefined): boolean {
  return !!c && c.kind === 'webdav' && c.nextcloud?.session === true;
}

/** The folder the Nextcloud app names is not the one these settings write to (the user changed it). */
export function folderChanged(c: StorageConfig | null, user: NextcloudUser | null): boolean {
  return !!c && !!user && c.kind === 'webdav' && c.flavor === 'nextcloud' && new URL(c.url).origin === new URL(user.davUrl).origin && c.url !== user.davUrl;
}

/**
 * Session settings whose folder was moved or renamed in Nextcloud Files: the Nextcloud app follows
 * it by its file id (its folder setting changes) and its public link is the same share (a share
 * follows its folder), so it is the same folder: the settings at its new address. Null otherwise
 * (another folder chosen in Nextcloud › Settings › TrianguLair: a move of my places, offered).
 */
export function renamedFolderConfig(c: StorageConfig | null, user: NextcloudUser | null, share: NextcloudShare | null): WebDavConfig | null {
  if (!c || c.kind !== 'webdav' || !isSessionConfig(c) || !folderChanged(c, user) || !share?.readUrl || share.readUrl !== c.readUrl) return null;
  return { ...c, url: user!.davUrl };
}
