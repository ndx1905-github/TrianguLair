import { describe, expect, it } from 'vitest';

import { blankStyle, styleChain } from './baseMap';
import {
  DEFAULT_PRESET,
  attributionKind,
  baseMapSpecFor,
  checkStyle,
  BASE_MAP_PRESETS,
  LEGACY_JAWG_TOKEN_KEY,
  isHttpsUrl,
  readChoice,
  redactToken,
  type BaseMapChoice,
} from './baseMapChoice';
import { nameLabel } from './latinLabels';
import { OWN_STYLE_NAME_DARK, OWN_STYLE_NAME_LIGHT } from './triangulairStyle';

// A made-up token (never a real one).
const TOKEN = 'abcdefABCDEF0123456789abcdefABCDEF0123456789abcdefABCDEF01234567';
const POSITRON = 'https://tiles.openfreemap.org/styles/positron';
const DARK = 'https://tiles.openfreemap.org/styles/dark';
const config = (dark: boolean) => ({ primary: dark ? DARK : POSITRON, fallbacks: ['https://tiles.example.org/styles/positron'] });
const settings = (values: Record<string, string>) => (k: string) => values[k] ?? null;
const noRemove = () => {};
const choice = (patch: Partial<BaseMapChoice>): BaseMapChoice => ({ ...readChoice(settings({}), noRemove), ...patch });

describe('base map choice (Settings › Map)', () => {
  it('defaults: the app’s own style, shops, toilets and drinking water on, metro and tram off', () => {
    expect(DEFAULT_PRESET).toBe('triangulair');
    expect(BASE_MAP_PRESETS).toEqual(['triangulair', 'positron', 'liberty', 'bright', 'custom']);
    expect(readChoice(settings({}), noRemove)).toEqual({ preset: 'triangulair', customUrl: '', pois: true, toilets: true, water: true, transit: false, latin: true });
    expect(
      readChoice(settings({ 'map.showPois': '0', 'map.showToilets': '0', 'map.showWater': '0', 'map.showTransit': '1', 'map.basePreset': 'liberty' }), noRemove),
    ).toMatchObject({ preset: 'liberty', pois: false, toilets: false, water: false, transit: true });
    expect(readChoice(settings({ 'map.basePreset': 'nope' }), noRemove).preset).toBe('triangulair');
  });

  it('Jawg is gone: back to the default, and a token kept by 0.9.0-beta.11 is deleted', () => {
    const removed: string[] = [];
    const c = readChoice(settings({ 'map.basePreset': 'jawg', [LEGACY_JAWG_TOKEN_KEY]: TOKEN }), (k) => removed.push(k));
    expect(c.preset).toBe('triangulair');
    expect(JSON.stringify(c)).not.toContain(TOKEN);
    expect(removed).toEqual(['map.jawgToken']);
    const none: string[] = [];
    readChoice(settings({}), (k) => none.push(k));
    expect(none).toEqual([]);
  });

  it('a custom style without an https address is the default', () => {
    expect(readChoice(settings({ 'map.basePreset': 'custom', 'map.customStyleUrl': 'http://tiles.example.org/s.json' }), noRemove).preset).toBe('triangulair');
    expect(readChoice(settings({ 'map.basePreset': 'custom', 'map.customStyleUrl': 'https://tiles.example.org/s.json' }), noRemove).preset).toBe('custom');
  });

  it('every choice falls back to the configured addresses, then the blank style', () => {
    const own = baseMapSpecFor(false, choice({}), config(false));
    expect(own.styles.map((s) => (typeof s === 'string' ? s : s.name))).toEqual([OWN_STYLE_NAME_LIGHT, POSITRON, 'https://tiles.example.org/styles/positron']);
    expect(own.overlays).toEqual({ pois: true, toilets: true, water: true, transit: false });
    const ownDark = baseMapSpecFor(true, choice({}), config(true));
    expect(typeof ownDark.styles[0] !== 'string' && ownDark.styles[0]!.name).toBe(OWN_STYLE_NAME_DARK);
    expect(baseMapSpecFor(false, choice({ preset: 'positron' }), config(false)).styles[0]).toBe(POSITRON);
    expect(baseMapSpecFor(true, choice({ preset: 'positron' }), config(true)).styles[0]).toBe(DARK);
    expect(baseMapSpecFor(true, choice({ preset: 'liberty' }), config(true)).styles.slice(0, 2)).toEqual(['https://tiles.openfreemap.org/styles/liberty', DARK]);
    expect(baseMapSpecFor(false, choice({ preset: 'bright' }), config(false)).styles[0]).toBe('https://tiles.openfreemap.org/styles/bright');
    expect(styleChain(baseMapSpecFor(true, choice({ preset: 'liberty' }), config(true))).at(-1)).toEqual(blankStyle(true));
    expect(baseMapSpecFor(false, choice({ preset: 'custom', customUrl: ' https://tiles.example.org/s.json ' }), config(false)).styles[0]).toBe('https://tiles.example.org/s.json');
  });

  it('names in the Latin alphabet: on by default, off when chosen; the labels follow the app’s language', () => {
    expect(readChoice(settings({ 'map.latinNames': '0' }), noRemove).latin).toBe(false);
    expect(baseMapSpecFor(false, choice({}), config(false), 'fr').labels).toEqual({ lang: 'fr', latin: true });
    expect(baseMapSpecFor(false, choice({ latin: false }), config(false), 'fr').labels).toEqual({ lang: 'fr', latin: false });
    const own = baseMapSpecFor(false, choice({}), config(false), 'fr').styles[0] as { layers: { id: string; layout?: Record<string, unknown> }[] };
    expect(own.layers.find((l) => l.id === 'place-country')!.layout!['text-field']).toEqual(nameLabel({ lang: 'fr', latin: true }));
  });

  it('never shows a custom style’s key in logs', () => {
    expect(redactToken(`https://tiles.example.org/s.json?access-token=${TOKEN}&lang=fr`)).toBe('https://tiles.example.org/s.json?access-token=***&lang=fr');
    expect(redactToken('https://tiles.example.org/s.json?key=secret')).toBe('https://tiles.example.org/s.json?key=***');
  });

  it('custom addresses: https only, no credentials', () => {
    expect(isHttpsUrl('https://tiles.example.org/s.json')).toBe(true);
    expect(isHttpsUrl('http://tiles.example.org/s.json')).toBe(false);
    expect(isHttpsUrl('https://user:pw@tiles.example.org/s.json')).toBe(false);
    expect(isHttpsUrl('javascript:alert(1)')).toBe(false);
  });

  it('attribution follows the style shown', () => {
    expect(attributionKind(choice({}), true)).toBe('openfreemap');
    expect(attributionKind(choice({ preset: 'liberty' }), true)).toBe('openfreemap');
    expect(attributionKind(choice({ preset: 'custom' }), true)).toBe('custom');
    expect(attributionKind(choice({ preset: 'custom' }), false)).toBe('openfreemap');
  });

  it('checks a style before using it: refused, not a style, unreachable', async () => {
    const answer = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
    const style = { version: 8, sources: {}, layers: [] };
    expect(await checkStyle('https://tiles.example.org/x', answer(200, style) as typeof fetch)).toBe('ok');
    expect(await checkStyle('https://tiles.example.org/x', answer(401, {}) as typeof fetch)).toBe('refused');
    expect(await checkStyle('https://tiles.example.org/x', answer(403, {}) as typeof fetch)).toBe('refused');
    expect(await checkStyle('https://tiles.example.org/x', answer(200, { hello: 1 }) as typeof fetch)).toBe('notStyle');
    expect(await checkStyle('https://tiles.example.org/x', answer(500, {}) as typeof fetch)).toBe('unreachable');
    expect(await checkStyle('https://tiles.example.org/x', (async () => { throw new TypeError('offline'); }) as typeof fetch)).toBe('unreachable');
  });
});
