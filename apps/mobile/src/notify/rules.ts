/**
 * « Let me know when there is something to moderate » (docs/nextcloud-app.md, "Notifications"):
 * the pure rules. Pure, unit-tested (notify.test.ts).
 *
 * - Served by the Nextcloud app with an account: the server notifies (Nextcloud's bell, its
 *   desktop and phone apps), and the installed web app can also get a Web Push (one switch).
 * - Any other storage (WebDAV, S3, a hosted guest): no server can notify; the count to handle shows
 *   in the app and on its icon (`navigator.setAppBadge`), when the system supports it.
 */

export type PushSupport = 'ok' | 'homeScreen' | 'unsupported';

export interface PushEnv {
  serviceWorker: boolean;
  pushManager: boolean;
  notification: boolean;
  /** iPhone or iPad (an iPad says "Macintosh" but has touch). */
  ios: boolean;
  /** Opened from the Home Screen (installed). */
  standalone: boolean;
}

/** Whether this browser can get a Web Push: on iOS only once added to the Home Screen. */
export function pushSupport(e: PushEnv): PushSupport {
  if (e.ios && !e.standalone) return 'homeScreen';
  return e.serviceWorker && e.pushManager && e.notification ? 'ok' : 'unsupported';
}

/** Who can notify me: my Nextcloud (with its app), or nobody. */
export type NotifyServer = 'nextcloud' | 'none';

/** The app icon's badge: a whole number from 0 (cleared) to 999. */
export function badgeCount(n: number): number {
  return Number.isFinite(n) && n > 0 ? Math.min(999, Math.floor(n)) : 0;
}

/** The one-time offer in What's new: something to handle, push possible here, never asked yet. */
export function offerPush(o: { server: NotifyServer; support: PushSupport; asked: boolean; subscribed: boolean; todo: number }): boolean {
  return o.server === 'nextcloud' && o.support === 'ok' && !o.asked && !o.subscribed && o.todo > 0;
}
