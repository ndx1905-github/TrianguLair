/**
 * Where the web app runs, for installing it and for location help (pure, tested in
 * platform.test.ts). From the page's `BrowserInfo` (links/iosLinks.ts):
 *
 * - **iOS / iPadOS**: every browser there is WebKit, and a web app added to the Home Screen gets
 *   its own storage, separate from Safari's (WebKit's storage partitioning of Home Screen web apps;
 *   "Storage shared with browser: no" in firt.dev's iOS PWA notes). Whatever is made in a Safari
 *   tab (keys, places, a hosted space) is not in the installed app. So an invitation opened in a
 *   tab does nothing but say how to install, and is carried into the installed app (install/handoff.ts).
 * - **Android**: Chrome, Edge and Samsung Internet install a web app (WebAPK or shortcut) on the
 *   same origin and the same browser profile: it shares the tab's storage, so what was made in the
 *   tab is there. Installing is offered (the native prompt when the browser gives one), never
 *   required. Firefox for Android: not verified to share it on every version, so treated like iOS.
 * - **Desktop**: an installed web app shares the browser profile's storage; nothing to do.
 */
import { isIos, isStandalone, type BrowserInfo } from '../links/iosLinks';

export type AndroidBrowser = 'chrome' | 'edge' | 'samsung' | 'firefox' | 'other';

export type Platform =
  | { kind: 'ios'; standalone: boolean }
  | { kind: 'android'; standalone: boolean; browser: AndroidBrowser }
  | { kind: 'desktop'; standalone: boolean }
  | { kind: 'native' };

export function androidBrowser(ua: string): AndroidBrowser {
  if (/SamsungBrowser\//.test(ua)) return 'samsung';
  if (/EdgA\//.test(ua)) return 'edge';
  if (/Firefox\//.test(ua) || /\bFxiOS\b/.test(ua)) return 'firefox';
  if (/Chrome\//.test(ua)) return 'chrome';
  return 'other';
}

/** The platform of this page (null browser info: a native app). */
export function platformOf(b: BrowserInfo | null): Platform {
  if (!b) return { kind: 'native' };
  const standalone = isStandalone(b);
  if (isIos(b)) return { kind: 'ios', standalone };
  if (/\bAndroid\b/.test(b.userAgent)) return { kind: 'android', standalone, browser: androidBrowser(b.userAgent) };
  return { kind: 'desktop', standalone };
}

/**
 * What to say about installing, on a first launch or an invitation:
 * - `install-first`: a tab whose storage the installed app will not see (iOS, Firefox for
 *   Android): nothing is made here; the screen says how to install, and the invitation goes along;
 * - `suggest`: installing is offered, the tab goes on (its storage is the installed app's);
 * - `none`: already the installed app, a desktop browser, or a native app.
 */
export type InstallAdvice = 'install-first' | 'suggest' | 'none';

export function installAdvice(p: Platform): InstallAdvice {
  if (p.kind === 'ios') return p.standalone ? 'none' : 'install-first';
  if (p.kind === 'android') {
    if (p.standalone) return 'none';
    return p.browser === 'firefox' ? 'install-first' : 'suggest';
  }
  return 'none';
}

/** Which install steps to show (i18n keys `install.steps.<key>.*`). */
export type InstallSteps = 'ios' | 'android-chrome' | 'android-samsung' | 'android-firefox' | 'android-other';

export function installSteps(p: Platform): InstallSteps | null {
  if (p.kind === 'ios') return 'ios';
  if (p.kind !== 'android') return null;
  switch (p.browser) {
    case 'chrome':
    case 'edge':
      return 'android-chrome';
    case 'samsung':
      return 'android-samsung';
    case 'firefox':
      return 'android-firefox';
    default:
      return 'android-other';
  }
}

/** Number of steps per guide (`install.steps.<key>.1` … `.n`). */
export const INSTALL_STEP_COUNT: Record<InstallSteps, number> = { ios: 3, 'android-chrome': 2, 'android-samsung': 3, 'android-firefox': 2, 'android-other': 2 };

/**
 * Location permission help (« Réessayer » under it): only the steps of this platform.
 * `ios-safari` / `ios-app`: a Safari tab or the Home Screen web app; `android-browser` /
 * `android-app`; `desktop`; `native-ios` / `native-android`: the phone apps.
 */
export type LocationHelp = 'ios-safari' | 'ios-app' | 'android-browser' | 'android-app' | 'desktop' | 'native-ios' | 'native-android';

export function locationHelp(p: Platform, nativeOs?: 'ios' | 'android'): LocationHelp {
  if (p.kind === 'native') return nativeOs === 'ios' ? 'native-ios' : 'native-android';
  if (p.kind === 'ios') return p.standalone ? 'ios-app' : 'ios-safari';
  if (p.kind === 'android') return p.standalone ? 'android-app' : 'android-browser';
  return 'desktop';
}

export const LOCATION_STEP_COUNT: Record<LocationHelp, number> = { 'ios-safari': 3, 'ios-app': 3, 'android-browser': 3, 'android-app': 2, desktop: 1, 'native-ios': 2, 'native-android': 2 };
