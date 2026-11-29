import { Linking, Platform, StyleSheet, View } from 'react-native';
import type { PlaceRecord } from '@triangulair/data';

import { useI18n } from '../i18n';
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
 * app. `compact`: the button alone, without its section title (the card's read mode).
 */
export function DirectionsSection({ place, compact = false }: { place: PlaceRecord; compact?: boolean }) {
  const { t } = useI18n();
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
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
