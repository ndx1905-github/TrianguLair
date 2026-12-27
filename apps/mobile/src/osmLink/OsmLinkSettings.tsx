import { useMemo } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Button, SectionTitle } from '../components/ui';
import { useData } from '../data/DataProvider';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { OsmToCheckLink } from './OsmToCheckLink';
import { personalRows } from './personal';

/**
 * Settings › My places: link my places to OpenStreetMap in bulk, review those not linked, check the
 * links, and « Lieux personnels (N) » (app/personal-places.tsx) when I have some.
 */
export function OsmLinkSettings() {
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  const { repo, version } = useData();
  const personal = useMemo(() => personalRows(repo, () => null).length, [repo, version]);
  return (
    <View style={{ gap: 10 }} testID="settings-my-places">
      <SectionTitle>{t('osmLink.settingsTitle')}</SectionTitle>
      <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2}>
        {t('osmLink.settingsHelp')}
      </Text>
      <Button kind="secondary" label={t('osmLink.title')} onPress={() => router.push('/osm-link')} testID="settings-osm-link" />
      <Button kind="secondary" label={t('osmLink.review')} onPress={() => router.push('/osm-review')} testID="settings-osm-review" />
      <Button kind="secondary" label={t('osmLink.audit')} onPress={() => router.push('/osm-audit')} testID="settings-osm-audit" />
      <OsmToCheckLink />
      {personal > 0 && <Button kind="secondary" label={t('personal.open', { count: personal })} onPress={() => router.push('/personal-places')} testID="settings-personal-places" />}
    </View>
  );
}
