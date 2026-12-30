import { describe, expect, it } from 'vitest';

import { androidBrowser, installAdvice, installSteps, locationHelp, platformOf } from './platform';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const IPAD_AS_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const CHROME_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const SAMSUNG = 'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36';
const FIREFOX_ANDROID = 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0';
const EDGE_ANDROID = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 EdgA/131.0.0.0';
const DESKTOP = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

describe('where the web app runs', () => {
  it('iPhone and iPad (as a Mac with touch), in Safari or installed: install first, in a tab only', () => {
    expect(platformOf({ userAgent: IPHONE })).toEqual({ kind: 'ios', standalone: false });
    expect(installAdvice(platformOf({ userAgent: IPHONE }))).toBe('install-first');
    expect(installAdvice(platformOf({ userAgent: IPHONE, navigatorStandalone: true }))).toBe('none');
    expect(installAdvice(platformOf({ userAgent: IPAD_AS_MAC, maxTouchPoints: 5 }))).toBe('install-first');
    expect(installAdvice(platformOf({ userAgent: IPAD_AS_MAC, maxTouchPoints: 5, displayModeStandalone: true }))).toBe('none');
    // A Mac without touch is a desktop.
    expect(installAdvice(platformOf({ userAgent: IPAD_AS_MAC, maxTouchPoints: 0 }))).toBe('none');
  });

  it('Android: offered in Chrome, Edge, Samsung Internet (shared storage); Firefox treated like iOS', () => {
    expect(androidBrowser(CHROME_ANDROID)).toBe('chrome');
    expect(androidBrowser(SAMSUNG)).toBe('samsung');
    expect(androidBrowser(FIREFOX_ANDROID)).toBe('firefox');
    expect(androidBrowser(EDGE_ANDROID)).toBe('edge');
    expect(installAdvice(platformOf({ userAgent: CHROME_ANDROID }))).toBe('suggest');
    expect(installAdvice(platformOf({ userAgent: SAMSUNG }))).toBe('suggest');
    expect(installAdvice(platformOf({ userAgent: EDGE_ANDROID }))).toBe('suggest');
    expect(installAdvice(platformOf({ userAgent: FIREFOX_ANDROID }))).toBe('install-first');
    expect(installAdvice(platformOf({ userAgent: CHROME_ANDROID, displayModeStandalone: true }))).toBe('none');
    expect(installSteps(platformOf({ userAgent: SAMSUNG }))).toBe('android-samsung');
    expect(installSteps(platformOf({ userAgent: EDGE_ANDROID }))).toBe('android-chrome');
    expect(installSteps(platformOf({ userAgent: FIREFOX_ANDROID }))).toBe('android-firefox');
    expect(installSteps(platformOf({ userAgent: IPHONE }))).toBe('ios');
  });

  it('desktop and native apps: nothing to install', () => {
    expect(installAdvice(platformOf({ userAgent: DESKTOP }))).toBe('none');
    expect(installSteps(platformOf({ userAgent: DESKTOP }))).toBeNull();
    expect(installAdvice(platformOf(null))).toBe('none');
  });

  it('location help: only the steps of this platform', () => {
    expect(locationHelp(platformOf({ userAgent: IPHONE }))).toBe('ios-safari');
    expect(locationHelp(platformOf({ userAgent: IPHONE, navigatorStandalone: true }))).toBe('ios-app');
    expect(locationHelp(platformOf({ userAgent: CHROME_ANDROID }))).toBe('android-browser');
    expect(locationHelp(platformOf({ userAgent: SAMSUNG, displayModeStandalone: true }))).toBe('android-app');
    expect(locationHelp(platformOf({ userAgent: DESKTOP }))).toBe('desktop');
    expect(locationHelp(platformOf(null), 'ios')).toBe('native-ios');
    expect(locationHelp(platformOf(null), 'android')).toBe('native-android');
  });
});
