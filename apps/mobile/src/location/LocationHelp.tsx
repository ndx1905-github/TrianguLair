/**
 * When « Centrer sur moi » cannot read the position because it is not allowed, or location is off:
 * the steps of THIS platform only (install/platform.ts `locationHelp`: an iPhone's Safari or its
 * Home Screen app, an Android browser or installed app, a desktop browser, the phone apps), and
 * « Réessayer ».
 */
import { useState } from 'react';
import { Platform, Text, View } from 'react-native';

import { Button } from '../components/ui';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { currentBrowser } from '../links/iosLinks';
import { LOCATION_STEP_COUNT, locationHelp, platformOf, type LocationHelp as Help } from '../install/platform';

export function useLocationHelp(): Help {
  const [h] = useState<Help>(() => locationHelp(platformOf(Platform.OS === 'web' ? currentBrowser() : null), Platform.OS === 'ios' ? 'ios' : 'android'));
  return h;
}

export function LocationHelp({ reason, onRetry, onClose }: { reason: 'denied' | 'disabled'; onRetry: () => void; onClose: () => void }) {
  const c = useUiColors();
  const { t } = useI18n();
  const help = useLocationHelp();
  const n = LOCATION_STEP_COUNT[help];
  return (
    <View style={{ gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: c.warning, backgroundColor: c.surface }} accessibilityRole="alert" testID="location-help" {...(Platform.OS === 'web' && { dataSet: { help } })}>
      <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }} maxFontSizeMultiplier={2}>
        {t(reason === 'disabled' ? 'locate.disabled' : 'locate.denied')}
      </Text>
      {Array.from({ length: n }, (_, i) => (
        <Text key={i} style={{ color: c.text, fontSize: 14 }} maxFontSizeMultiplier={2} testID={`location-help-${i + 1}`}>
          {`${i + 1}. ${t(`locate.help.${help}.${i + 1}`)}`}
        </Text>
      ))}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button label={t('locate.retry')} onPress={onRetry} testID="location-help-retry" />
        <Button kind="secondary" label={t('locate.close')} onPress={onClose} testID="location-help-close" />
      </View>
    </View>
  );
}
