import { View } from 'react-native';

import { SectionTitle } from '../components/ui';
import { ToggleRow } from '../firstLaunch/ToggleRow';
import { useI18n } from '../i18n';
import { setDetailedForm, useDetailedForm } from './formMode';

/** Settings › Place form: the detailed form (off: the simple form, places/formMode.ts). */
export function FormModeSetting() {
  const { t } = useI18n();
  const detailed = useDetailedForm();
  return (
    <View style={{ gap: 10 }} testID="settings-form-mode">
      <SectionTitle>{t('form.title')}</SectionTitle>
      <ToggleRow label={t('form.detailed')} help={t('form.detailedHelp')} value={detailed} onChange={setDetailedForm} testID="settings-form-detailed" />
    </View>
  );
}
