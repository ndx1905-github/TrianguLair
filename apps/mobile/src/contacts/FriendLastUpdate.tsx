/** One small muted line under a friend's name: "Last edit: Dec 24" (lastUpdate.ts); nothing when they share no place. */
import { useMemo } from 'react';
import { Text } from 'react-native';

import { useData } from '../data/DataProvider';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { friendLastUpdate, shortDay } from './lastUpdate';

export function FriendLastUpdate({ owner, testID }: { owner: string; testID: string }) {
  const { t, locale } = useI18n();
  const ui = useUiColors();
  const { repo, version } = useData();
  const at = useMemo(() => friendLastUpdate(repo.db, owner), [repo, owner, version]);
  if (at === null) return null;
  return (
    <Text style={{ color: ui.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2} testID={testID}>
      {t('contacts.lastUpdate', { date: shortDay(at, locale) })}
    </Text>
  );
}
