/**
 * Names the first launch guesses (pure): the first name from a Nextcloud display name, and this
 * device's name from the browser ("Safari on Mac"), in the app's language. The user can change both.
 */

/** "Camille Martin" → "Camille"; nothing for an email or a path (better an empty field than a wrong name). */
export function firstName(displayName: string): string {
  const d = displayName.trim();
  if (!d || /[@/\\]/.test(d)) return '';
  return d.split(/\s+/)[0] ?? '';
}

type T = (key: string, params?: Record<string, string | number>) => string;

/**
 * A browser's name from its user agent: "<browser> on <system>" when both are known
 * ("Safari on Mac", "Chrome on Android"), else "Phone (web)" / "Web browser", translated.
 */
export function webDeviceName(ua: string, t: T): string {
  const os = /iPad/.test(ua) || (/Macintosh/.test(ua) && /Mobile\//.test(ua))
    ? 'iPad'
    : /iPhone|iPod/.test(ua)
      ? 'iPhone'
      : /Android/.test(ua)
        ? 'Android'
        : /Macintosh|Mac OS X/.test(ua)
          ? 'Mac'
          : /Windows/.test(ua)
            ? 'Windows'
            : /CrOS/.test(ua)
              ? 'ChromeOS'
              : /Linux/.test(ua)
                ? 'Linux'
                : null;
  const browser = /Edg(e|A|iOS)?\//.test(ua)
    ? 'Edge'
    : /Firefox\/|FxiOS\//.test(ua)
      ? 'Firefox'
      : /OPR\/|Opera/.test(ua)
        ? 'Opera'
        : /SamsungBrowser\//.test(ua)
          ? 'Samsung Internet'
          : /Chrome\/|CriOS\//.test(ua)
            ? 'Chrome'
            : /Safari\//.test(ua)
              ? 'Safari'
              : null;
  if (browser && os) return t('device.default.browserOn', { browser, os });
  return /Mobi/i.test(ua) ? t('device.default.phoneWeb') : t('device.default.web');
}
