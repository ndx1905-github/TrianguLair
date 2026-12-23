/**
 * The browser side of « Let me know when there is something to moderate »: Web Push subscription
 * of the installed web app (served by the Nextcloud app), and the app icon's badge. Every call
 * checks what the browser has: on the phone apps (no service worker) it does nothing.
 */
import { badgeCount, pushSupport, type PushEnv, type PushSupport } from './rules';
import type { NotifyClient } from './api';

type Nav = Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void>; standalone?: boolean };
const nav = (): Nav | null => (typeof navigator !== 'undefined' ? (navigator as Nav) : null);

export function pushEnv(): PushEnv {
  const n = nav();
  const w = typeof window !== 'undefined' ? window : null;
  const ua = n?.userAgent ?? '';
  return {
    serviceWorker: !!n && 'serviceWorker' in n,
    pushManager: !!w && 'PushManager' in w,
    notification: !!w && 'Notification' in w,
    ios: /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && (n?.maxTouchPoints ?? 0) > 1),
    standalone: !!w?.matchMedia?.('(display-mode: standalone)').matches || n?.standalone === true,
  };
}

export const currentPushSupport = (): PushSupport => pushSupport(pushEnv());

async function registration(): Promise<ServiceWorkerRegistration | null> {
  const n = nav();
  if (!n?.serviceWorker) return null;
  try {
    return (await n.serviceWorker.getRegistration()) ?? null;
  } catch {
    return null;
  }
}

/** Whether this browser is subscribed (and still allowed to show notifications). */
export async function pushSubscribed(): Promise<boolean> {
  if (currentPushSupport() !== 'ok' || Notification.permission !== 'granted') return false;
  const reg = await registration();
  return !!(await reg?.pushManager.getSubscription().catch(() => null));
}

const keyBytes = (b64u: string): Uint8Array => {
  const s = atob(b64u.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64u.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

/** Asks the browser's permission (on the user's tap) and subscribes this browser. */
export async function enablePush(client: NotifyClient): Promise<'on' | 'denied' | 'failed'> {
  if (currentPushSupport() !== 'ok') return 'failed';
  try {
    if ((await Notification.requestPermission()) !== 'granted') return 'denied';
    const reg = await registration();
    if (!reg) return 'failed';
    const key = await client.pushKey();
    let sub = await reg.pushManager.getSubscription();
    if (sub && !sameKey(sub, key)) {
      await sub.unsubscribe().catch(() => false);
      sub = null;
    }
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) as BufferSource });
    await client.subscribe(sub.endpoint);
    return 'on';
  } catch {
    return 'failed';
  }
}

function sameKey(sub: PushSubscription, key: string): boolean {
  const k = sub.options?.applicationServerKey;
  if (!k) return true;
  const a = new Uint8Array(k);
  const b = keyBytes(key);
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

export async function disablePush(client: NotifyClient): Promise<void> {
  const sub = await (await registration())?.pushManager.getSubscription().catch(() => null);
  if (!sub) return;
  await client.unsubscribe(sub.endpoint).catch(() => undefined);
  await sub.unsubscribe().catch(() => false);
}

/** The count to handle on the app's icon, where the system supports it (installed web app). */
export function applyAppBadge(count: number): void {
  const n = nav();
  if (!n?.setAppBadge) return;
  const v = badgeCount(count);
  (v > 0 ? n.setAppBadge(v) : (n.clearAppBadge?.() ?? n.setAppBadge(0))).catch(() => undefined);
}
