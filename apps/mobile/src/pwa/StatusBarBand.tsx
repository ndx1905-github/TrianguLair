/**
 * iPhone / iPad Home Screen web app: what sits under the status bar (clock, battery).
 *
 * iOS ignores `theme-color` for the status bar of a Home Screen web app. It reads
 * `apple-mobile-web-app-status-bar-style` once, at launch: "default" gives a light bar (on iOS 26
 * a light, frosted band) over the dark theme. The PWA build (scripts/pwa.mjs) therefore asks for
 * "black-translucent" with `viewport-fit=cover`: the page runs under the status bar, whose text is
 * then always white, and the screens keep their content below it (safe-area insets, as on the phone
 * apps). This band paints that area: the app's background in the dark theme, and a dark scrim in
 * the light theme so that the white clock stays readable. Only in a standalone iOS web app (Safari
 * tabs and other browsers draw their own bar; there the top inset is 0 anyway).
 *
 * Some iOS 26 / 27 releases ignore this (WebKit bug 301994): the top inset reads 0, iOS draws its
 * own frosted band over the top of the page, and the viewport can end above the bottom of the
 * screen. Then this band is not drawn; what iOS shows in those areas is the page's background,
 * which the PWA build sets to the theme's from the first frame (scripts/pwa.mjs, style#tl-theme).
 */
import { Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useIsDark, useUiColors } from '../hooks/useUiColors';

/** Light theme: dark enough under white status bar text (contrast ≥ 4.5:1 over a light page). */
export const LIGHT_STATUS_SCRIM = 'rgba(15,23,42,0.78)';

function iosStandalone(): boolean {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined') return false;
  return (navigator as { standalone?: boolean }).standalone === true;
}

const STANDALONE = iosStandalone();

export function StatusBarBand() {
  const insets = useSafeAreaInsets();
  const dark = useIsDark();
  const c = useUiColors();
  if (!STANDALONE || insets.top <= 0) return null;
  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top, zIndex: 1000, backgroundColor: dark ? c.background : LIGHT_STATUS_SCRIM }}
      testID="status-bar-band"
    />
  );
}
