/** What "Open a link" (and every paste field) says about a link it could not open right away (notice.ts). */
import { View } from 'react-native';
import { useRouter } from 'expo-router';

import { Banner, Button } from '../components/ui';
import { ProblemBanner } from '../contacts/ui';
import { useI18n } from '../i18n';
import type { OpenNotice } from './notice';

export function OpenNoticeView({ notice, testID }: { notice: OpenNotice; testID: string }) {
  const { t } = useI18n();
  const router = useRouter();
  if (notice.kind === 'problem') return <ProblemBanner problem={notice.problem} testID={testID} />;
  return (
    <View style={{ gap: 8 }} testID={`${testID}-${notice.kind}`}>
      <Banner tone={notice.kind === 'no-link' ? 'warning' : 'info'} testID={testID}>
        {notice.kind === 'setup-first' ? t('open.notice.setup-first', { kind: t(`open.kind.${notice.link}`) }) : t(`open.notice.${notice.kind}`)}
      </Banner>
      {notice.kind === 'setup-first' && (
        <View style={{ alignSelf: 'flex-start' }}>
          <Button label={t('open.notice.setUp')} onPress={() => router.replace('/welcome')} testID={`${testID}-setup`} />
        </View>
      )}
      {notice.kind === 'device-request-lost' && (
        <View style={{ alignSelf: 'flex-start' }}>
          <Button kind="secondary" label={t('devices.add')} onPress={() => router.push('/devices/add')} testID={`${testID}-add-device`} />
        </View>
      )}
    </View>
  );
}
