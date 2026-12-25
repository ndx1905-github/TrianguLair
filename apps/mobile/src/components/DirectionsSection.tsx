import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { PlaceRecord } from '@triangulair/data';

import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { googleMapsSearchUrl } from '../places/verifyLinks';
import { directionsLink, webDevice, type DirectionsLink, type LinkPlace, type Os } from '../places/directions';
import { Button, SectionTitle } from './ui';

function os(): Os {
  return Platform.OS === 'ios' || Platform.OS === 'android' || Platform.OS === 'web' ? Platform.OS : 'other';
}

async function open({ url, fallback, sameTab }: DirectionsLink) {
  try {
    if (Platform.OS === 'web') {
      // An app link replaces nothing (the browser hands it over); a web page opens in a new tab,
      // so the app (and its unsaved state) stays open.
      if (sameTab) globalThis.location.href = url;
      else globalThis.open?.(url, '_blank', 'noopener');
      return;
    }
    await Linking.openURL(url);
  } catch {
    if (fallback) await Linking.openURL(fallback).catch(() => undefined);
  }
}

/**
 * "Go there" on the card (T-116): one "Directions" button, opening the system's default navigation
 * app. `compact`: the button alone, without its section title (the card's read mode). `googleCheck`:
 * a small muted "Check on Google Maps" text link beside it, anchored at the place's position (every
 * place but personal ones and zones, once: places/verifyLinks.ts `discreetGoogleCheck`).
 */
export function DirectionsSection({ place, compact = false, googleCheck = false }: { place: PlaceRecord; compact?: boolean; googleCheck?: boolean }) {
  const { t } = useI18n();
  const c = useUiColors();
  const p: LinkPlace = { name: place.name, lat: place.lat, lon: place.lon };
  const onPress = () => {
    const nav = Platform.OS === 'web' ? (globalThis.navigator as Navigator | undefined) : undefined;
    const device = nav ? webDevice(nav.userAgent ?? '', nav.maxTouchPoints ?? 0) : undefined;
    void open(directionsLink(os(), p, device));
  };
  return (
    <View testID="directions" style={compact ? { marginTop: 12 } : undefined}>
      {!compact && <SectionTitle>{t('dir.title')}</SectionTitle>}
      <View style={styles.wrap}>
        <Button
          label={`➜ ${t('dir.directions')}`}
          onPress={onPress}
          accessibilityLabel={t('dir.directionsA11y', { name: place.name })}
          testID="dir-directions"
        />
        {googleCheck && (
          <Pressable onPress={() => void Linking.openURL(googleMapsSearchUrl(place))} accessibilityRole="link" hitSlop={8} style={styles.check} testID="card-google-discreet">
            <Text style={{ color: c.textMuted, fontSize: 13, textDecorationLine: 'underline' }} maxFontSizeMultiplier={2}>
              {t('existence.checkGoogle')}
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  check: { justifyContent: 'center', minHeight: 32, paddingHorizontal: 4 },
});
