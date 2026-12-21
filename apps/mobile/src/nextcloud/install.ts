/**
 * "Open full screen on this computer" (the page inside Nextcloud): the standalone web app on the
 * same server (`<web>/computer`, the public route, same origin, so the same identity and settings
 * as the page inside Nextcloud), given its own app password with Login Flow v2 (one click,
 * "Grant access", in the same browser), so that it no longer needs the Nextcloud session or page:
 * Basic auth without cookies, as on a phone, revocable in Nextcloud › Settings › Security › Devices
 * & sessions. Then the browser is asked to install it as an app (desktop PWA).
 *
 * Pure helpers (tested) and the browser's install prompt (`beforeinstallprompt`, Chrome and Edge),
 * caught as early as possible because it fires once, soon after the page loads.
 */
import type { StorageConfig, WebDavConfig } from '../storage/config';
import type { AppPassword, NextcloudUser } from './config';
import { phoneStorageConfig } from './storage';

/** How this browser installs the web app. */
export type InstallWay =
  /** Already running as an installed app. */
  | 'installed'
  /** Chrome, Edge…: the browser's own install prompt is available. */
  | 'prompt'
  /** Safari on a Mac (17 and later): File › Add to Dock. */
  | 'safari-dock'
  /** Safari on an iPhone or iPad: Share › Add to Home Screen. */
  | 'ios-home'
  /** Firefox on a computer: no installation; a bookmark or a pinned tab instead. */
  | 'firefox'
  /** Chrome or Edge before their prompt is ready, or another browser: the browser's menu. */
  | 'menu';

export function installWay(o: { userAgent: string; standalone: boolean; promptReady: boolean; touchPoints?: number }): InstallWay {
  if (o.standalone) return 'installed';
  if (o.promptReady) return 'prompt';
  const ua = o.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (o.touchPoints ?? 0) > 1);
  if (/Firefox\/|FxiOS/.test(ua)) return ios ? 'ios-home' : 'firefox';
  const chromium = /Chrome\/|Chromium\/|CriOS|Edg\//.test(ua);
  if (ios) return 'ios-home';
  if (/Macintosh/.test(ua) && /Safari\//.test(ua) && !chromium) return 'safari-dock';
  return 'menu';
}

/** The standalone app's page that sets this computer up. */
export function computerUrl(web: string): string {
  return `${web.replace(/\/+$/, '')}/computer`;
}

/**
 * This computer's own settings: the same folder and read address as the current settings (no new
 * certificate: `StorageApi.updateCurrent`), written with the app password just granted. Throws
 * `otherFolder` when the account or folder is not the one the current settings use.
 */
export function computerStorageConfig(current: StorageConfig | null, server: string, user: NextcloudUser, creds: AppPassword): WebDavConfig {
  if (!current || current.kind !== 'webdav' || current.url !== user.davUrl) throw new Error('otherFolder');
  return phoneStorageConfig(server, user, current.readUrl, creds, current.nextcloud?.shareLink ?? '');
}

/** Settings that already write on their own (an app password on this server). */
export function standaloneReady(c: StorageConfig | null, server: string): boolean {
  if (!c || c.kind !== 'webdav' || c.flavor !== 'nextcloud' || c.nextcloud?.session) return false;
  try {
    return new URL(c.url).origin === new URL(server).origin && !!c.password;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ the browser's prompt

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPromptEvent | null = null;
let installed = false;
let caught = false;
const listeners = new Set<() => void>();
const notify = () => {
  for (const l of listeners) l();
};

/** Starts listening for the install prompt (web; once, at startup). */
export function catchInstallPrompt(): void {
  const w = globalThis as { addEventListener?: (t: string, l: (e: Event) => void) => void };
  if (caught || typeof w.addEventListener !== 'function' || typeof document === 'undefined') return;
  caught = true;
  w.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    notify();
  });
  w.addEventListener('appinstalled', () => {
    deferred = null;
    installed = true;
    notify();
  });
}

export function installPromptReady(): boolean {
  return deferred !== null;
}

export function justInstalled(): boolean {
  return installed;
}

export function subscribeInstall(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const e = deferred;
  if (!e) return 'unavailable';
  deferred = null;
  await e.prompt();
  const { outcome } = await e.userChoice;
  notify();
  return outcome;
}

/** This browser, as `installWay` reads it. */
export function currentInstallWay(): InstallWay {
  const g = globalThis as { navigator?: { userAgent?: string; maxTouchPoints?: number; standalone?: boolean }; matchMedia?: (q: string) => { matches: boolean } };
  const standalone = !!g.navigator?.standalone || !!g.matchMedia?.('(display-mode: standalone)').matches || installed;
  return installWay({ userAgent: g.navigator?.userAgent ?? '', standalone, promptReady: deferred !== null, touchPoints: g.navigator?.maxTouchPoints ?? 0 });
}
