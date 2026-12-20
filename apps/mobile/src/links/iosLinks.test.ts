import { describe, expect, it } from 'vitest';

import { isActionLink, isIos, isIosBrowserTab, isIosInstalledApp, isStandalone, shouldWarnIosLink, withIphoneNote, type BrowserInfo } from './iosLinks';

const b64 = (bytes: number[]) => Buffer.from(Uint8Array.from(bytes)).toString('base64url');
const fill = (n: number, v = 7) => Array.from({ length: n }, () => v);

const INVITATION = `https://example.org/i#${b64([0x49, 5, ...fill(80)])}`;
const RETURN = `https://example.org/r#${b64([0x52, 4, ...fill(120)])}`;
const LIST = `https://example.org/l#${b64([1, 1, ...fill(80)])}`;
const COMMUNITY = `https://example.org/c#${b64([1, ...fill(40)])}`;
const DEVICE = `https://example.org/d#${b64([1, ...fill(16, 9), ...new TextEncoder().encode('https://friends.example.net/pub/')])}`;
const REQUEST = `https://example.org/d#${b64([2, ...fill(16, 9), ...fill(90)])}`;
const VIEWER = `https://example.org/v#${Buffer.from('https://cloud.example.net/pub/public/lists.geojson').toString('base64url')}`;
const FILE = 'https://cloud.example.net/pub/public/lists.geojson';

const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const IPHONE_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1';
const IPAD_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const tab = (userAgent: string, maxTouchPoints = 5): BrowserInfo => ({ userAgent, maxTouchPoints });

describe('iOS and standalone detection', () => {
  it('recognizes iPhone, iPad and iPadOS (Mac user agent with touch)', () => {
    expect(isIos(tab(IPHONE_SAFARI))).toBe(true);
    expect(isIos(tab(IPHONE_CHROME))).toBe(true);
    expect(isIos(tab(IPAD_DESKTOP, 5))).toBe(true);
    expect(isIos(tab(IPAD_DESKTOP, 0))).toBe(false); // a real Mac
    expect(isIos(tab(ANDROID))).toBe(false);
    expect(isIos(tab(WINDOWS, 10))).toBe(false);
  });

  it('standalone from display-mode or Safari’s navigator.standalone', () => {
    expect(isStandalone(tab(IPHONE_SAFARI))).toBe(false);
    expect(isStandalone({ ...tab(IPHONE_SAFARI), displayModeStandalone: true })).toBe(true);
    expect(isStandalone({ ...tab(IPHONE_SAFARI), navigatorStandalone: true })).toBe(true);
  });

  it('an iOS browser tab vs the installed app', () => {
    expect(isIosBrowserTab(tab(IPHONE_SAFARI))).toBe(true);
    expect(isIosBrowserTab({ ...tab(IPHONE_SAFARI), navigatorStandalone: true })).toBe(false);
    expect(isIosInstalledApp({ ...tab(IPHONE_SAFARI), navigatorStandalone: true })).toBe(true);
    expect(isIosInstalledApp(tab(IPHONE_SAFARI))).toBe(false);
    expect(isIosBrowserTab(tab(ANDROID))).toBe(false);
    expect(isIosInstalledApp({ ...tab(ANDROID), displayModeStandalone: true })).toBe(false);
  });
});

describe('action links', () => {
  it('invitations, answers, lists, community maps and device links act on my data', () => {
    for (const l of [INVITATION, RETURN, LIST, COMMUNITY, DEVICE, REQUEST, `Look: ${LIST} :)`]) expect(isActionLink(l)).toBe(true);
  });
  it('public pages, public files and plain text do not', () => {
    for (const l of [VIEWER, FILE, 'hello', '', null, undefined]) expect(isActionLink(l)).toBe(false);
  });
  it('the warning shows only for an action link in an iOS browser tab', () => {
    expect(shouldWarnIosLink(tab(IPHONE_SAFARI), INVITATION)).toBe(true);
    expect(shouldWarnIosLink(tab(IPAD_DESKTOP), DEVICE)).toBe(true);
    expect(shouldWarnIosLink(tab(IPHONE_SAFARI), VIEWER)).toBe(false);
    expect(shouldWarnIosLink({ ...tab(IPHONE_SAFARI), displayModeStandalone: true }, INVITATION)).toBe(false);
    expect(shouldWarnIosLink(tab(ANDROID), INVITATION)).toBe(false);
  });
});

describe('withIphoneNote', () => {
  const NOTE = 'On iPhone with the app installed: copy this link and paste it into the app.';
  it('adds the note to a message carrying an action link, once', () => {
    const m = withIphoneNote(`Lou invites you:\n${INVITATION}`, INVITATION, NOTE);
    expect(m).toBe(`Lou invites you:\n${INVITATION}\n\n${NOTE}`);
    expect(withIphoneNote(m, INVITATION, NOTE)).toBe(m);
  });
  it('leaves public links and empty notes alone', () => {
    expect(withIphoneNote(`See ${VIEWER}`, VIEWER, NOTE)).toBe(`See ${VIEWER}`);
    expect(withIphoneNote(`x ${LIST}`, LIST, '')).toBe(`x ${LIST}`);
  });
});
