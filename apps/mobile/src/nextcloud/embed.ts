/**
 * The page inside Nextcloud: the Nextcloud app's page (nextcloud/templates/main.php) shows the web
 * app in a frame of the same origin, under the Nextcloud header. From there the web app follows
 * the Nextcloud theme (light or dark, as the user chose it in Nextcloud › Settings › Appearance):
 * it reads the background colour Nextcloud gives its page (`--color-main-background`).
 */

/** Whether a CSS colour ("#171717", "#fff", "rgb(23, 23, 23)") is dark. Null when it cannot tell. */
export function isDarkColor(color: string): boolean | null {
  const c = color.trim().toLowerCase();
  let rgb: number[] | null = null;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(c);
  if (hex) {
    const h = hex[1]!.length === 3 ? hex[1]!.split('').map((x) => x + x).join('') : hex[1]!;
    rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  } else {
    const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(c);
    if (m) rgb = [Number(m[1]), Number(m[2]), Number(m[3])];
  }
  if (!rgb || rgb.some((n) => !(n >= 0 && n <= 255))) return null;
  // Relative luminance (sRGB), dark below the middle grey.
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.18;
}

interface Host {
  document: { documentElement: unknown; body?: unknown };
  getComputedStyle?: (e: unknown) => { getPropertyValue(p: string): string };
}

function host(): Host | null {
  const w = globalThis as { window?: { parent?: unknown; self?: unknown } };
  const win = w.window;
  if (!win || win.parent === win.self) return null;
  try {
    // Same origin only (a cross-origin parent throws here): Nextcloud's own page.
    const parent = win.parent as Host;
    return parent.document ? parent : null;
  } catch {
    return null;
  }
}

/** Shown in a frame of a page of the same origin (the Nextcloud app's page). */
export function isEmbedded(): boolean {
  return host() !== null;
}

/**
 * The language of the Nextcloud page around (`<html lang="fr">`, the user's Nextcloud language),
 * null when not in Nextcloud. Used when the app's language is "auto" (src/i18n).
 */
export function hostLanguage(): string | null {
  const h = host();
  try {
    const lang = (h?.document.documentElement as { getAttribute?: (n: string) => string | null } | undefined)?.getAttribute?.('lang');
    return lang && /^[a-z]{2,3}([-_][a-z0-9]+)*$/i.test(lang) ? lang.replace('_', '-') : null;
  } catch {
    return null;
  }
}

/** The Nextcloud theme of the page around: true dark, false light, null not in Nextcloud (or unknown). */
export function hostIsDark(): boolean | null {
  const h = host();
  if (!h?.getComputedStyle) return null;
  try {
    for (const el of [h.document.body, h.document.documentElement]) {
      if (!el) continue;
      const v = h.getComputedStyle(el).getPropertyValue('--color-main-background');
      const dark = v ? isDarkColor(v) : null;
      if (dark !== null) return dark;
    }
  } catch {
    // fall through
  }
  return null;
}
