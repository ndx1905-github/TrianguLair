/**
 * « Let me know when there is something to moderate »: the rules (push support, the one-time
 * offer, the badge), the API client, the switch's browser flow and the app icon's badge.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { notifyClient, type NotifyClient } from './api';
import { applyAppBadge, disablePush, enablePush, pushSubscribed } from './push';
import { badgeCount, offerPush, pushSupport, type PushEnv } from './rules';

const env = (o: Partial<PushEnv> = {}): PushEnv => ({ serviceWorker: true, pushManager: true, notification: true, ios: false, standalone: false, ...o });
const KEY = 'B' + 'A'.repeat(86);
const urls = { server: 'https://cloud.example.org', web: 'https://cloud.example.org/index.php/apps/triangulair/web', api: 'https://cloud.example.org/index.php/apps/triangulair/api/v1' };

describe('rules', () => {
  it('push support: everywhere it exists, on iOS only from the Home Screen', () => {
    expect(pushSupport(env())).toBe('ok');
    expect(pushSupport(env({ pushManager: false }))).toBe('unsupported');
    expect(pushSupport(env({ ios: true }))).toBe('homeScreen');
    expect(pushSupport(env({ ios: true, standalone: true }))).toBe('ok');
  });

  it('the badge is a whole number from 0 to 999', () => {
    expect([badgeCount(0), badgeCount(-3), badgeCount(NaN), badgeCount(2.7), badgeCount(5000)]).toEqual([0, 0, 0, 2, 999]);
  });

  it('offered once, with a Nextcloud server, while something waits', () => {
    const base = { server: 'nextcloud' as const, support: 'ok' as const, asked: false, subscribed: false, todo: 2 };
    expect(offerPush(base)).toBe(true);
    expect(offerPush({ ...base, server: 'none' })).toBe(false);
    expect(offerPush({ ...base, asked: true })).toBe(false);
    expect(offerPush({ ...base, subscribed: true })).toBe(false);
    expect(offerPush({ ...base, todo: 0 })).toBe(false);
    expect(offerPush({ ...base, support: 'homeScreen' })).toBe(false);
  });
});

describe('api', () => {
  it('calls the app routes with the CSRF token, same origin', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const f = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(init.method === 'GET' ? { key: KEY, subscriptions: 0 } : {}), { status: 200 });
    });
    const c = notifyClient(urls, async () => 'tok', { fetch: f as never });
    await c.clear();
    expect(await c.pushKey()).toBe(KEY);
    await c.subscribe('https://fcm.googleapis.com/fcm/send/x');
    await c.unsubscribe('https://fcm.googleapis.com/fcm/send/x');
    await c.clearPing();
    expect(calls.map((x) => `${x.init.method} ${x.url.slice(urls.api.length)}`)).toEqual(['DELETE /notify', 'GET /notify/push', 'PUT /notify/push', 'DELETE /notify/push', 'DELETE /notify/ping']);
    expect(calls.every((x) => (x.init.headers as Record<string, string>)['requesttoken'] === 'tok' && x.init.credentials === 'same-origin')).toBe(true);
    expect(JSON.parse(String(calls[2]!.init.body))).toEqual({ endpoint: 'https://fcm.googleapis.com/fcm/send/x' });
  });

  it('refuses a malformed key and an error status', async () => {
    const bad = notifyClient(urls, async () => '', { fetch: (async () => new Response('{"key":"short"}')) as never });
    await expect(bad.pushKey()).rejects.toThrow();
    const ko = notifyClient(urls, async () => '', { fetch: (async () => new Response('{}', { status: 401 })) as never });
    await expect(ko.clear()).rejects.toThrow('401');
  });
});

describe('browser', () => {
  afterEach(() => vi.unstubAllGlobals());

  function browser(permission: NotificationPermission, answer: NotificationPermission = permission) {
    let sub: { endpoint: string; options: { applicationServerKey: ArrayBuffer | null }; unsubscribe: () => Promise<boolean> } | null = null;
    const pushManager = {
      getSubscription: async () => sub,
      subscribe: vi.fn(async (o: { applicationServerKey: Uint8Array }) => {
        sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', options: { applicationServerKey: o.applicationServerKey.buffer as ArrayBuffer }, unsubscribe: async () => ((sub = null), true) };
        return sub;
      }),
    };
    const Notification = { permission, requestPermission: vi.fn(async () => answer) };
    vi.stubGlobal('window', { PushManager: {}, Notification, matchMedia: () => ({ matches: false }) });
    vi.stubGlobal('Notification', Notification);
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)', maxTouchPoints: 0, serviceWorker: { getRegistration: async () => ({ pushManager }) } });
    return { pushManager, Notification, current: () => sub };
  }
  const client = (): NotifyClient & { subs: string[] } => {
    const subs: string[] = [];
    return { subs, clear: async () => {}, clearPing: async () => {}, pushKey: async () => KEY, subscribe: async (e) => void subs.push(e), unsubscribe: async (e) => void subs.splice(subs.indexOf(e), 1) };
  };

  it('the switch asks the permission on the tap, subscribes, and tells the server', async () => {
    const b = browser('default', 'granted');
    const c = client();
    expect(await enablePush(c)).toBe('on');
    expect(b.Notification.requestPermission).toHaveBeenCalledOnce();
    expect(b.pushManager.subscribe.mock.calls[0]![0]).toMatchObject({ userVisibleOnly: true });
    expect(c.subs).toEqual(['https://fcm.googleapis.com/fcm/send/abc']);
    b.Notification.permission = 'granted';
    expect(await pushSubscribed()).toBe(true);
    await disablePush(c);
    expect(c.subs).toEqual([]);
    expect(b.current()).toBeNull();
  });

  it('a refused permission subscribes nothing', async () => {
    const b = browser('default', 'denied');
    const c = client();
    expect(await enablePush(c)).toBe('denied');
    expect(b.pushManager.subscribe).not.toHaveBeenCalled();
    expect(c.subs).toEqual([]);
  });

  it('the app icon gets the count, cleared at zero, where supported', async () => {
    const setAppBadge = vi.fn(async () => {});
    const clearAppBadge = vi.fn(async () => {});
    vi.stubGlobal('navigator', { setAppBadge, clearAppBadge });
    applyAppBadge(3);
    applyAppBadge(0);
    expect(setAppBadge).toHaveBeenCalledWith(3);
    expect(clearAppBadge).toHaveBeenCalledOnce();
    vi.stubGlobal('navigator', {});
    expect(() => applyAppBadge(2)).not.toThrow();
  });
});
