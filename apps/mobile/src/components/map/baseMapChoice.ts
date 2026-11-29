/**
 * Settings › Map: which base map this device shows, and what is drawn over it. Per-device values
 * (data/deviceSettings): never synced, never exported; the Jawg token stays on this device.
 *
 * - "TrianguLair" (default): the app's own style (triangulairStyle.ts) on OpenFreeMap's tiles;
 * - OpenFreeMap Positron (the configured MAP_STYLE_URL, its dark variant in dark mode), Liberty,
 *   Bright: keyless OpenFreeMap styles;
 * - Jawg Streets (Jawg Dark in dark mode): needs the user's own Jawg access token;
 * - a custom style address (https only).
 *
 * Whatever the choice, the configured addresses (Positron, the fallback list) follow it, then the
 * built-in blank style (baseMap.ts): a style that fails (a refused token, a host down) falls back.
 */
import { useMemo, useSyncExternalStore } from 'react';

import {
  JAWG_STYLES_URL,
  JAWG_STYLE_DARK,
  JAWG_STYLE_LIGHT,
  MAP_STYLE_FALLBACK_URLS,
  MAP_STYLE_FALLBACK_URLS_DARK,
  MAP_STYLE_URL,
  MAP_STYLE_URL_DARK,
  OFM_BRIGHT_URL,
  OFM_LIBERTY_URL,
} from '../../config';
import { getSetting, setSetting } from '../../data/deviceSettings';
import { dedupeStyles, type BaseMapSpec, type BaseMapStyle } from './baseMap';
import { triangulairStyle } from './triangulairStyle';

export const BASE_MAP_PRESETS = ['triangulair', 'positron', 'liberty', 'bright', 'jawg', 'custom'] as const;
export type BaseMapPreset = (typeof BASE_MAP_PRESETS)[number];
export const DEFAULT_PRESET: BaseMapPreset = 'triangulair';

export interface BaseMapChoice {
  preset: BaseMapPreset;
  /** The user's Jawg access token ('' = none). */
  jawgToken: string;
  /** A custom style address, https only ('' = none). */
  customUrl: string;
  /** Show shops and places on the map (only drawn when the style has none of its own). */
  pois: boolean;
  /** Show public toilets. */
  toilets: boolean;
}

const KEYS = {
  preset: 'map.basePreset',
  jawgToken: 'map.jawgToken',
  customUrl: 'map.customStyleUrl',
  pois: 'map.showPois',
  toilets: 'map.showToilets',
} as const;

type Get = (key: string) => string | null;

function isPreset(v: string | null): v is BaseMapPreset {
  return !!v && (BASE_MAP_PRESETS as readonly string[]).includes(v);
}

/** The choice saved on this device; a preset whose token or address is missing is the default. */
export function readChoice(get: Get = getSetting): BaseMapChoice {
  const jawgToken = (get(KEYS.jawgToken) ?? '').trim();
  const customUrl = (get(KEYS.customUrl) ?? '').trim();
  let preset: BaseMapPreset = isPreset(get(KEYS.preset)) ? (get(KEYS.preset) as BaseMapPreset) : DEFAULT_PRESET;
  if ((preset === 'jawg' && !isJawgToken(jawgToken)) || (preset === 'custom' && !isHttpsUrl(customUrl))) preset = DEFAULT_PRESET;
  return { preset, jawgToken, customUrl, pois: get(KEYS.pois) !== '0', toilets: get(KEYS.toilets) !== '0' };
}

// ---- Store (the maps and the attribution follow a change at once) ----

let current: BaseMapChoice | null = null;
const listeners = new Set<() => void>();

export function baseMapChoice(): BaseMapChoice {
  return (current ??= readChoice());
}

export function subscribeBaseMapChoice(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function updateBaseMapChoice(patch: Partial<BaseMapChoice>, set: (k: string, v: string) => void = setSetting): BaseMapChoice {
  const next = { ...baseMapChoice(), ...patch };
  if (patch.preset !== undefined) set(KEYS.preset, next.preset);
  if (patch.jawgToken !== undefined) set(KEYS.jawgToken, next.jawgToken.trim());
  if (patch.customUrl !== undefined) set(KEYS.customUrl, next.customUrl.trim());
  if (patch.pois !== undefined) set(KEYS.pois, next.pois ? '1' : '0');
  if (patch.toilets !== undefined) set(KEYS.toilets, next.toilets ? '1' : '0');
  current = next;
  for (const fn of listeners) fn();
  return next;
}

/** For tests: read the device settings again. */
export function resetBaseMapChoice(): void {
  current = null;
}

export function useBaseMapChoice(): BaseMapChoice {
  return useSyncExternalStore(subscribeBaseMapChoice, baseMapChoice, baseMapChoice);
}

// ---- Addresses ----

/** A Jawg access token as Jawg issues them (letters and digits); no request is made here. */
export function isJawgToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{16,128}$/.test(token.trim());
}

export function isHttpsUrl(url: string): boolean {
  try {
    const u = new URL(url.trim());
    return u.protocol === 'https:' && !!u.hostname && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** Jawg's MapLibre style address: https://api.jawg.io/styles/<id>.json?access-token=<token>. */
export function jawgStyleUrl(dark: boolean, token: string): string {
  return `${JAWG_STYLES_URL}/${dark ? JAWG_STYLE_DARK : JAWG_STYLE_LIGHT}.json?access-token=${encodeURIComponent(token.trim())}`;
}

/** An address with its access token hidden (logs, error messages). */
export function redactToken(url: string): string {
  return url.replace(/([?&](?:access[-_]token|key|token|api_key)=)[^&#]*/gi, '$1***');
}

/** The style of the choice for a theme (null: the configured default). */
export function presetStyle(choice: BaseMapChoice, dark: boolean): BaseMapStyle | null {
  switch (choice.preset) {
    case 'triangulair':
      return triangulairStyle(dark);
    case 'positron':
      return null;
    case 'liberty':
      return OFM_LIBERTY_URL;
    case 'bright':
      return OFM_BRIGHT_URL;
    case 'jawg':
      return isJawgToken(choice.jawgToken) ? jawgStyleUrl(dark, choice.jawgToken) : null;
    case 'custom':
      return isHttpsUrl(choice.customUrl) ? choice.customUrl.trim() : null;
  }
}

/** Everything a map needs for the choice: its style first, then the configured addresses. */
export function baseMapSpecFor(
  dark: boolean,
  choice: BaseMapChoice,
  config = {
    primary: dark ? MAP_STYLE_URL_DARK : MAP_STYLE_URL,
    fallbacks: dark ? MAP_STYLE_FALLBACK_URLS_DARK : MAP_STYLE_FALLBACK_URLS,
  },
): BaseMapSpec {
  return {
    styles: dedupeStyles([presetStyle(choice, dark), config.primary, ...config.fallbacks]),
    dark,
    overlays: { pois: choice.pois, toilets: choice.toilets },
  };
}

/** The base map of this device for a theme (follows Settings › Map). */
export function useBaseMap(dark: boolean): BaseMapSpec {
  const choice = useBaseMapChoice();
  return useMemo(() => baseMapSpecFor(dark, choice), [dark, choice]);
}

/** Which attribution the map shows (MapAttribution). */
export type AttributionKind = 'openfreemap' | 'jawg' | 'custom';

export function attributionKind(choice: BaseMapChoice, onPrimary: boolean): AttributionKind {
  if (!onPrimary) return 'openfreemap';
  if (choice.preset === 'jawg') return 'jawg';
  if (choice.preset === 'custom') return 'custom';
  return 'openfreemap';
}

/** Checks a style address answers with a MapLibre style (Settings: before using a token or address). */
export type StyleCheck = 'ok' | 'refused' | 'notStyle' | 'unreachable';

export async function checkStyle(url: string, fetchImpl: typeof fetch = fetch): Promise<StyleCheck> {
  let res: Response;
  try {
    res = await fetchImpl(url, { headers: { Accept: 'application/json' } });
  } catch {
    return 'unreachable';
  }
  if (res.status === 401 || res.status === 403) return 'refused';
  if (!res.ok) return res.status === 404 ? 'notStyle' : 'unreachable';
  try {
    const json = (await res.json()) as { version?: unknown; sources?: unknown; layers?: unknown };
    return json?.version === 8 && typeof json.sources === 'object' && Array.isArray(json.layers) ? 'ok' : 'notStyle';
  } catch {
    return 'notStyle';
  }
}
