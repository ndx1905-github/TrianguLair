/** Wording of closed-place signals on the card (translated by code; the osm package's English detail is a fallback). Pure. */
import type { ClosureSignal } from '@triangulair/osm';

import type { Translator } from '../places/card';

export function signalText(s: ClosureSignal, tr: Translator): string {
  const d = s.data ?? {};
  switch (s.code) {
    case 'lifecycle_prefix':
      return tr.t('closure.signal.lifecycle_prefix', { tag: d.key && d.value ? `${d.key}=${d.value}` : '' });
    case 'temporarily_closed':
      return d.reopening
        ? tr.t('closure.signal.temporarily_closed_until', { date: osmDate(d.reopening, tr.locale) ?? d.reopening })
        : tr.t('closure.signal.temporarily_closed');
    case 'end_date_past':
      return tr.t('closure.signal.end_date_past', { date: d.value ?? '' });
    case 'name_changed':
      return d.current
        ? tr.t('closure.signal.name_changed', { previous: d.previous ?? '', current: d.current })
        : tr.t('closure.signal.name_removed', { previous: d.previous ?? '' });
    default: {
      const key = `closure.signal.${s.code}`;
      return tr.has(key) ? tr.t(key) : s.detail;
    }
  }
}

/** An OSM date (YYYY, YYYY-MM or YYYY-MM-DD, e.g. `opening_date`) in the UI language, as precise as it is. */
export function osmDate(value: string | null | undefined, locale: string): string | null {
  const m = /^\s*(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?\s*$/.exec(value ?? '');
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), m[2] ? Number(m[2]) - 1 : 0, m[3] ? Number(m[3]) : 1));
  if (Number.isNaN(d.getTime())) return null;
  const opts: Intl.DateTimeFormatOptions = m[3] ? { day: 'numeric', month: 'long', year: 'numeric' } : m[2] ? { month: 'long', year: 'numeric' } : { year: 'numeric' };
  return new Intl.DateTimeFormat(locale, { ...opts, timeZone: 'UTC' }).format(d);
}

/** "23 October 2026" in the UI language. */
export function signalDate(iso: string | null, locale: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' }).format(d);
}
