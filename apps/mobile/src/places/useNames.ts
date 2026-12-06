/** The name display of the current settings (names.ts): the app's language, Settings › Map. */
import { useCallback, useMemo } from 'react';

import { useBaseMapChoice } from '../components/map/baseMapChoice';
import { useI18n } from '../i18n';
import { shownOsmName, type NameDisplay, type ShownName, type Tags } from './names';

export function useNameDisplay(): NameDisplay {
  const { locale } = useI18n();
  const { latin } = useBaseMapChoice();
  return useMemo(() => ({ lang: locale, latin }), [locale, latin]);
}

/** `shownOsmName` for the current settings. */
export function useShownOsmName(): (name: string, tags?: Tags) => ShownName {
  const d = useNameDisplay();
  return useCallback((name: string, tags?: Tags) => shownOsmName(name, tags, d), [d]);
}
