/**
 * Settings › Map: which base map this device shows, and what is drawn over it. Per-device values
 * (data/deviceSettings): never synced, never exported.
 *
 * - "TrianguLair" (default): the app's own style (triangulairStyle.ts) on OpenFreeMap's tiles;
 * - OpenFreeMap Positron (the configured MAP_STYLE_URL, its dark variant in dark mode), Liberty,
 *   Bright: keyless OpenFreeMap styles;
 * - a custom style address (https only).
 *
 * Whatever the choice, the configured addresses (Positron, the fallback list) follow it, then the
 * built-in blank style (baseMap.ts): a style that fails (a refused key, a host down) falls back.
 *
 * Jawg (0.9.0-beta.11 only) is gone: a device that chose it is back on the default, and the access
 * token it kept is deleted at the first read.
 */
import { useSyncExternalStore } from 'react';

import {
  MAP_STYLE_FALLBACK_URLS,
  MAP_STYLE_FALLBACK_URLS_DARK,
  MAP_STYLE_URL,
  MAP_STYLE_URL_DARK,
  OFM_BRIGHT_URL,
  OFM_LIBERTY_URL,
} from '../../config';
import { getSetting, removeSetting, setSetting } from '../../data/deviceSettings';
import { dedupeStyles, type BaseMapSpec, type BaseMapStyle } from './baseMap';
import type { LabelOptions } from './latinLabels';
import { triangulairStyle } from './triangulairStyle';

export const BASE_MAP_PRESETS = ['triangulair', 'positron', 'liberty', 'bright', 'custom'] as const;
export type BaseMapPreset = (typeof BASE_MAP_PRESETS)[number];
export const DEFAULT_PRESET: BaseMapPreset = 'triangulair';

export interface BaseMapChoice {
  preset: BaseMapPreset;
  /** A custom style address, https only ('' = none). */
  customUrl: string;
  /** Show shops and places on the map (only drawn when the style has none of its own). On by default. */
  pois: boolean;
  /** Show public toilets. On by default. */
  toilets: boolean;
  /** Show public drinking water. On by default. */
  water: boolean;
  /** Show metro and tram lines and their stations. Off by default. */
  transit: boolean;
  /**
   * Show names in the Latin alphabet (the map's labels and the OpenStreetMap names in the app:
   * latinLabels.ts, places/names.ts). On by default.
   */
  latin: boolean;
}

const KEYS = {
  preset: 'map.basePreset',
  customUrl: 'map.customStyleUrl',
  pois: 'map.showPois',
  toilets: 'map.showToilets',
  water: 'map.showWater',
  transit: 'map.showTransit',
  latin: 'map.latinNames',
} as const;

/** The Jawg access token of 0.9.0-beta.11, deleted at the first read. */
export const LEGACY_JAWG_TOKEN_KEY = 'map.jawgToken';

type Get = (key: string) => string | null;

function isPreset(v: string | null): v is BaseMapPreset {
  return !!v && (BASE_MAP_PRESETS as readonly string[]).includes(v);
}

/**
 * The choice saved on this device; a preset that is gone (Jawg) or whose address is missing is the
 * default. A Jawg access token left by an earlier version is deleted.
 */
export function readChoice(get: Get = getSetting, remove: (key: string) => void = removeSetting): BaseMapChoice {
  if (get(LEGACY_JAWG_TOKEN_KEY) !== null) remove(LEGACY_JAWG_TOKEN_KEY);
  const customUrl = (get(KEYS.customUrl) ?? '').trim();
  let preset: BaseMapPreset = isPreset(get(KEYS.preset)) ? (get(KEYS.preset) as BaseMapPreset) : DEFAULT_PRESET;
  if (preset === 'custom' && !isHttpsUrl(customUrl)) preset = DEFAULT_PRESET;
  return {
    preset,
    customUrl,
    pois: get(KEYS.pois) !== '0',
    toilets: get(KEYS.toilets) !== '0',
    water: get(KEYS.water) !== '0',
    transit: get(KEYS.transit) === '1',
    latin: get(KEYS.latin) !== '0',
  };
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
  if (patch.customUrl !== undefined) set(KEYS.customUrl, next.customUrl.trim());
  if (patch.pois !== undefined) set(KEYS.pois, next.pois ? '1' : '0');
  if (patch.toilets !== undefined) set(KEYS.toilets, next.toilets ? '1' : '0');
  if (patch.water !== undefined) set(KEYS.water, next.water ? '1' : '0');
  if (patch.transit !== undefined) set(KEYS.transit, next.transit ? '1' : '0');
  if (patch.latin !== undefined) set(KEYS.latin, next.latin ? '1' : '0');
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

export function isHttpsUrl(url: string): boolean {
  try {
    const u = new URL(url.trim());
    return u.protocol === 'https:' && !!u.hostname && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** An address with its access key hidden (logs, error messages; a custom style may carry one). */
export function redactToken(url: string): string {
  return url.replace(/([?&](?:access[-_]token|key|token|api_key)=)[^&#]*/gi, '$1***');
}

/** The labels of the map for the choice and the app's language. */
export function labelOptions(choice: Pick<BaseMapChoice, 'latin'>, lang: string): LabelOptions {
  return { lang, latin: choice.latin };
}

/** The style of the choice for a theme (null: the configured default). */
export function presetStyle(choice: BaseMapChoice, dark: boolean, lang = 'en'): BaseMapStyle | null {
  switch (choice.preset) {
    case 'triangulair':
      return triangulairStyle(dark, undefined, labelOptions(choice, lang));
    case 'positron':
      return null;
    case 'liberty':
      return OFM_LIBERTY_URL;
    case 'bright':
      return OFM_BRIGHT_URL;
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
  lang = 'en',
): BaseMapSpec {
  return {
    styles: dedupeStyles([presetStyle(choice, dark, lang), config.primary, ...config.fallbacks]),
    dark,
    overlays: { pois: choice.pois, toilets: choice.toilets, water: choice.water, transit: choice.transit },
    labels: labelOptions(choice, lang),
  };
}

/** Which attribution the map shows (MapAttribution). */
export type AttributionKind = 'openfreemap' | 'custom';

export function attributionKind(choice: BaseMapChoice, onPrimary: boolean): AttributionKind {
  if (!onPrimary) return 'openfreemap';
  if (choice.preset === 'custom') return 'custom';
  return 'openfreemap';
}

/** Checks a style address answers with a MapLibre style (Settings: before using an address). */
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
