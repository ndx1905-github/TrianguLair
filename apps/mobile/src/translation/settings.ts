/**
 * Translation settings of this device (never synced, never published): automatic translation of
 * comments I read, and the background translation of my own comments (with its target languages).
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

/** The other app language (French ↔ English): the default target of my comments. */
export const defaultTargets = (uiLocale: string): string[] => [uiLocale.startsWith('fr') ? 'en' : 'fr'];

export function backgroundSettings(): BackgroundSettings {
  try {
    const v = JSON.parse(getSetting(BG) ?? 'null') as Partial<BackgroundSettings> | null;
    const targets = Array.isArray(v?.targets) ? v.targets.map((t) => normalizeLangTag(t)).filter((t): t is string => !!t) : [];
    return { on: v?.on === true, targets: [...new Set(targets)].slice(0, 6) };
  } catch {
    return { on: false, targets: [] };
  }
}
export function setBackgroundSettings(s: BackgroundSettings): void {
  setSetting(BG, JSON.stringify({ on: s.on, targets: s.targets }));
}

/** Target languages in effect (the saved ones, else the default). */
export function backgroundTargets(uiLocale: string, s: BackgroundSettings = backgroundSettings()): string[] {
  return s.targets.length ? s.targets : defaultTargets(uiLocale);
}
