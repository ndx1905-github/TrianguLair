/**
 * Translation on this device with the browser's built-in Translator API (Chrome and Edge on
 * desktop: `Translator` in `self`). The model runs in the browser, on the device; nothing is sent
 * to a translation service. Other browsers and the phone apps have no such API: the Translate
 * action is not shown there (the comment carries its `lang`, so the browser's or the system's own
 * translation can still be used by the reader).
 *
 * Feature detection only (`'Translator' in self`), never a user-agent check. A language pair can be
 * "available", "downloadable" or "downloading" (the browser fetches the model once, from its own
 * vendor, then works offline: the page says so while it downloads) or "unavailable".
 */
import { primaryLang } from '@triangulair/data';

export type OnDeviceAvailability = 'available' | 'downloadable' | 'downloading' | 'unavailable';

interface TranslatorInstance {
  translate(text: string): Promise<string>;
  destroy?: () => void;
}
interface DownloadMonitor {
  addEventListener(type: 'downloadprogress', cb: (e: { loaded: number }) => void): void;
}
interface TranslatorApi {
  availability(o: { sourceLanguage: string; targetLanguage: string }): Promise<string>;
  create(o: { sourceLanguage: string; targetLanguage: string; monitor?: (m: DownloadMonitor) => void; signal?: AbortSignal }): Promise<TranslatorInstance>;
}

/** The browser's Translator API, or null (not a browser that has it). */
export function translatorApi(scope: unknown = globalThis): TranslatorApi | null {
  const g = scope as { Translator?: TranslatorApi } | null;
  if (!g || typeof g !== 'object' || !('Translator' in g)) return null;
  const api = g.Translator;
  return api && typeof api.availability === 'function' && typeof api.create === 'function' ? api : null;
}

/** The tag the Translator API expects: the primary language, except Chinese scripts (`zh-Hant`). */
export function apiLang(tag: string): string {
  const p = primaryLang(tag);
  return p === 'zh' && /-Hant\b/i.test(tag) ? 'zh-Hant' : p;
}

/** Whether `source` → `target` can be translated on this device (null: no Translator API at all). */
export async function onDeviceAvailability(source: string, target: string, scope: unknown = globalThis): Promise<OnDeviceAvailability | null> {
  const api = translatorApi(scope);
  if (!api) return null;
  if (apiLang(source) === apiLang(target)) return 'unavailable';
  try {
    const a = await api.availability({ sourceLanguage: apiLang(source), targetLanguage: apiLang(target) });
    return a === 'available' || a === 'downloadable' || a === 'downloading' ? a : 'unavailable';
  } catch {
    return 'unavailable';
  }
}

/**
 * Translates on the device (call it from a tap: a model download needs the user's gesture).
 * `onProgress`: download progress, 0 to 1, while the browser fetches the language model.
 */
export async function translateOnDevice(
  text: string,
  source: string,
  target: string,
  opts: { onProgress?: (loaded: number) => void; signal?: AbortSignal; scope?: unknown } = {},
): Promise<string> {
  const api = translatorApi(opts.scope ?? globalThis);
  if (!api) throw new Error('no on-device translator');
  const tr = await api.create({
    sourceLanguage: apiLang(source),
    targetLanguage: apiLang(target),
    ...(opts.signal && { signal: opts.signal }),
    monitor(m) {
      m.addEventListener('downloadprogress', (e) => opts.onProgress?.(Math.max(0, Math.min(1, Number(e.loaded) || 0))));
    },
  });
  try {
    // Paragraph by paragraph keeps the line breaks of the comment.
    const parts = text.split(/(\n+)/);
    const out: string[] = [];
    for (const p of parts) out.push(p.trim() && !/^\n+$/.test(p) ? await tr.translate(p) : p);
    return out.join('');
  } finally {
    tr.destroy?.();
  }
}
