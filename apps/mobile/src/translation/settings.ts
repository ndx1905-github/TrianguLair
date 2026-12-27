/**
 * Translation settings (never published): automatic translation of comments I read, and the
 * background translation of my own comments (with its target languages), which follow my account
 * (data/accountSettings.ts: the same on all my devices); the pause of the background queue and
 * the queue's device id stay on this device.
 */
import { getSetting, removeSetting, setSetting } from '../data/deviceSettings';
import { normalizeLangTag } from '@triangulair/data';

const AUTO = 'translation.autoRead';
const BG = 'translation.background';

/** "Translate comments automatically": on unless I turned it off (it acts only when a translator is available). */
export function autoTranslateComments(): boolean {
  return getSetting(AUTO) !== '0';
}
export function setAutoTranslateComments(on: boolean): void {
  if (on) removeSetting(AUTO);
  else setSetting(AUTO, '0');
}

export interface BackgroundSettings {
  on: boolean;
  /** Target languages (empty: the default, the other app language). */
  targets: string[];
}

/**
 * The default targets of my comments: French and English (a comment in one is translated into the
 * other; `uiLocale` no longer matters, kept for callers).
 */
export const defaultTargets = (_uiLocale?: string): string[] => ['en', 'fr'];

export function backgroundSettings(): BackgroundSettings {
  try {
    const v = JSON.parse(getSetting(BG) ?? 'null') as Partial<BackgroundSettings> | null;
    const targets = Array.isArray(v?.targets) ? v.targets.map((t) => normalizeLangTag(t)).filter((t): t is string => !!t) : [];
    // On unless I turned it off (it acts only when a translation source works).
    return { on: v?.on !== false, targets: [...new Set(targets)].slice(0, 6) };
  } catch {
    return { on: true, targets: [] };
  }
}
export function setBackgroundSettings(s: BackgroundSettings): void {
  setSetting(BG, JSON.stringify({ on: s.on, targets: s.targets }));
}

/** Target languages in effect (the saved ones, else the default). */
export function backgroundTargets(uiLocale: string, s: BackgroundSettings = backgroundSettings()): string[] {
  return s.targets.length ? s.targets : defaultTargets(uiLocale);
}

const PAUSED = 'translation.stockPaused';
/** The background queue paused by me (Settings › Translation › Pause): this device only. */
export function stockPaused(): boolean {
  return getSetting(PAUSED) === '1';
}
export function setStockPaused(paused: boolean): void {
  if (paused) setSetting(PAUSED, '1');
  else removeSetting(PAUSED);
}

const DEVICE = 'translation.deviceId';
/** A random id of this device for the queue's claims (no meaning outside them). */
export function stockDeviceId(): string {
  let id = getSetting(DEVICE);
  if (!id) {
    id = Array.from({ length: 16 }, () => Math.floor(Math.random() * 36).toString(36)).join('');
    setSetting(DEVICE, id);
  }
  return id;
}
