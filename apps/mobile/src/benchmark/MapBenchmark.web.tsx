import { Text, View } from 'react-native';
import { useI18n } from '../i18n';

export default function MapBenchmarkWeb() {
  const { t } = useI18n();
  return <View style={{ padding: 24 }}><Text>{t('benchmark.map.disabled')}</Text></View>;
}
