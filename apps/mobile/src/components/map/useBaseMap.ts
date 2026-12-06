import { useMemo } from 'react';

import { useI18n } from '../../i18n';
import type { BaseMapSpec } from './baseMap';
import { baseMapSpecFor, useBaseMapChoice } from './baseMapChoice';

/** The base map of this device for a theme (follows Settings › Map and the app's language). */
export function useBaseMap(dark: boolean): BaseMapSpec {
  const choice = useBaseMapChoice();
  const { locale } = useI18n();
  return useMemo(() => baseMapSpecFor(dark, choice, undefined, locale), [dark, choice, locale]);
}
