import { describe, expect, it } from 'vitest';

import { blankStyle, styleChain } from './baseMap';
import {
  DEFAULT_PRESET,
  attributionKind,
  baseMapSpecFor,
  checkStyle,
  isHttpsUrl,
  isJawgToken,
  jawgStyleUrl,
  readChoice,
  redactToken,
  type BaseMapChoice,
} from './baseMapChoice';
import { OWN_STYLE_NAME_DARK, OWN_STYLE_NAME_LIGHT } from './triangulairStyle';

// A made-up token of the right shape (never a real one).
const TOKEN = 'abcdefABCDEF0123456789abcdefABCDEF0123456789abcdefABCDEF01234567';
const POSITRON = 'https://tiles.openfreemap.org/styles/positron';
const DARK = 'https://tiles.openfreemap.org/styles/dark';
const config = (dark: boolean) => ({ primary: dark ? DARK : POSITRON, fallbacks: ['https://tiles.example.org/styles/positron'] });
const settings = (values: Record<string, string>) => (k: string) => values[k] ?? null;
const choice = (patch: Partial<BaseMapChoice>): BaseMapChoice => ({ ...readChoice(settings({})), ...patch });

describe('base map choice (Settings › Map)', () => {
  it('defaults: the app’s own style, shops and toilets on', () => {
    expect(DEFAULT_PRESET).toBe('triangulair');
    expect(readChoice(settings({}))).toEqual({ preset: 'triangulair', jawgToken: '', customUrl: '', pois: true, toilets: true });
    expect(readChoice(settings({ 'map.showPois': '0', 'map.showToilets': '0', 'map.basePreset': 'liberty' }))).toMatchObject({ preset: 'liberty', pois: false, toilets: false });
    expect(readChoice(settings({ 'map.basePreset': 'nope' })).preset).toBe('triangulair');
  });

  it('Jawg without a token, or a custom style without an https address, is the default', () => {
    expect(readChoice(settings({ 'map.basePreset': 'jawg' })).preset).toBe('triangulair');
    expect(readChoice(settings({ 'map.basePreset': 'jawg', 'map.jawgToken': TOKEN })).preset).toBe('jawg');
    expect(readChoice(settings({ 'map.basePreset': 'custom', 'map.customStyleUrl': 'http://tiles.example.org/s.json' })).preset).toBe('triangulair');
    expect(readChoice(settings({ 'map.basePreset': 'custom', 'map.customStyleUrl': 'https://tiles.example.org/s.json' })).preset).toBe('custom');
  });

  it('every choice falls back to the configured addresses, then the blank style', () => {
    const own = baseMapSpecFor(false, choice({}), config(false));
    expect(own.styles.map((s) => (typeof s === 'string' ? s : s.name))).toEqual([OWN_STYLE_NAME_LIGHT, POSITRON, 'https://tiles.example.org/styles/positron']);
    expect(own.overlays).toEqual({ pois: true, toilets: true });
    const ownDark = baseMapSpecFor(true, choice({}), config(true));
    expect(typeof ownDark.styles[0] !== 'string' && ownDark.styles[0]!.name).toBe(OWN_STYLE_NAME_DARK);
    expect(baseMapSpecFor(false, choice({ preset: 'positron' }), config(false)).styles[0]).toBe(POSITRON);
    expect(baseMapSpecFor(true, choice({ preset: 'positron' }), config(true)).styles[0]).toBe(DARK);
    expect(baseMapSpecFor(true, choice({ preset: 'liberty' }), config(true)).styles.slice(0, 2)).toEqual(['https://tiles.openfreemap.org/styles/liberty', DARK]);
    expect(baseMapSpecFor(false, choice({ preset: 'bright' }), config(false)).styles[0]).toBe('https://tiles.openfreemap.org/styles/bright');
    const jawg = baseMapSpecFor(true, choice({ preset: 'jawg', jawgToken: TOKEN }), config(true));
    expect(jawg.styles[0]).toBe(`https://api.jawg.io/styles/jawg-dark.json?access-token=${TOKEN}`);
    expect(styleChain(jawg).at(-1)).toEqual(blankStyle(true));
    expect(baseMapSpecFor(false, choice({ preset: 'custom', customUrl: ' https://tiles.example.org/s.json ' }), config(false)).styles[0]).toBe('https://tiles.example.org/s.json');
  });

  it('Jawg style addresses (MapLibre GL JS format of the Jawg docs)', () => {
    expect(jawgStyleUrl(false, ` ${TOKEN} `)).toBe(`https://api.jawg.io/styles/jawg-streets.json?access-token=${TOKEN}`);
    expect(isJawgToken(TOKEN)).toBe(true);
    expect(isJawgToken('short')).toBe(false);
    expect(isJawgToken('has spaces in it and more and more')).toBe(false);
  });

  it('never shows a token in logs', () => {
    expect(redactToken(`https://api.jawg.io/styles/jawg-streets.json?access-token=${TOKEN}&lang=fr`)).toBe('https://api.jawg.io/styles/jawg-streets.json?access-token=***&lang=fr');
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
    expect(attributionKind(choice({ preset: 'jawg', jawgToken: TOKEN }), true)).toBe('jawg');
    expect(attributionKind(choice({ preset: 'jawg', jawgToken: TOKEN }), false)).toBe('openfreemap');
    expect(attributionKind(choice({ preset: 'custom' }), true)).toBe('custom');
  });

  it('checks a style before using it: refused token, not a style, unreachable', async () => {
    const answer = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
    const style = { version: 8, sources: {}, layers: [] };
    expect(await checkStyle('https://api.jawg.io/x', answer(200, style) as typeof fetch)).toBe('ok');
    expect(await checkStyle('https://api.jawg.io/x', answer(401, {}) as typeof fetch)).toBe('refused');
    expect(await checkStyle('https://api.jawg.io/x', answer(403, {}) as typeof fetch)).toBe('refused');
    expect(await checkStyle('https://api.jawg.io/x', answer(200, { hello: 1 }) as typeof fetch)).toBe('notStyle');
    expect(await checkStyle('https://api.jawg.io/x', answer(500, {}) as typeof fetch)).toBe('unreachable');
    expect(await checkStyle('https://api.jawg.io/x', (async () => { throw new TypeError('offline'); }) as typeof fetch)).toBe('unreachable');
  });
});
