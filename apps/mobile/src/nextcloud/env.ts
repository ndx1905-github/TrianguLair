/**
 * The web app built for the Nextcloud app (`npm run build:nextcloud`, docs/nextcloud-app.md).
 *
 * That build is made once, for every Nextcloud: its base path is a placeholder that the Nextcloud
 * app replaces, when it serves the files, with the address of its public route on that server,
 * always in the form `<webroot>/index.php/apps/triangulair/web` (the webroot is "" or a sub-path
 * such as "/nextcloud"). So `EXPO_BASE_URL` is that address at run time, and the server's other
 * addresses (Login Flow, WebDAV, the app's API) are derived from it here. Pure; no network.
 */

/** Set by `npm run build:nextcloud` (EXPO_PUBLIC_TL_NEXTCLOUD=1). */
export const NEXTCLOUD_BUILD = process.env.EXPO_PUBLIC_TL_NEXTCLOUD === '1';

/** The app's public route under the webroot (the only URL form the app uses: with index.php). */
export const WEB_ROUTE = '/index.php/apps/triangulair/web';

export interface NextcloudUrls {
  /** The Nextcloud server: origin + webroot, no trailing slash (Login Flow, WebDAV, OCS). */
  server: string;
  /** The standalone web app (public route), no trailing slash. */
  web: string;
  /** The app's JSON API, no trailing slash. */
  api: string;
}

/**
 * The addresses of the Nextcloud app from the page's origin and the web app's base path
 * ("https://cloud.example.org", "/nextcloud/index.php/apps/triangulair/web"). Null when the base
 * path is not the app's public route.
 */
export function nextcloudUrls(origin: string, base: string): NextcloudUrls | null {
  let o: URL;
  try {
    o = new URL(origin);
  } catch {
    return null;
  }
  if (o.protocol !== 'https:' && o.protocol !== 'http:') return null;
  const b = base.replace(/\/+$/, '');
  if (!b.endsWith(WEB_ROUTE)) return null;
  const webroot = b.slice(0, -WEB_ROUTE.length);
  if (webroot && !/^(\/[A-Za-z0-9._~-]+)+$/.test(webroot)) return null;
  const server = `${o.protocol}//${o.host}${webroot}`;
  return { server, web: `${server}${WEB_ROUTE}`, api: `${server}/index.php/apps/triangulair/api/v1` };
}

/** This page's Nextcloud addresses (Nextcloud build in a browser only), else null. */
export function currentNextcloudUrls(): NextcloudUrls | null {
  if (!NEXTCLOUD_BUILD) return null;
  const origin = (globalThis as { location?: { origin?: string } }).location?.origin;
  if (!origin) return null;
  return nextcloudUrls(origin, process.env.EXPO_BASE_URL ?? '');
}
