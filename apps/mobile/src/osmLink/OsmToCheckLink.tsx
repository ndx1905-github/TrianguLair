/**
 * The way to the review, in Settings › Advanced › My places and under "Edit these N places…":
 * "OpenStreetMap: N places to check · Review" while the bulk search left places with several
 * candidates (osm-review.tsx, showing those).
 */
import { useMemo } from 'react';
import { Pressable, Text } from 'react-native';
import { useRouter } from 'expo-router';

import { useData } from '../data/DataProvider';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { placesInScope } from './match';
import { useReview } from './useReview';

export function OsmToCheckLink() {
  const c = useUiColors();
  const { t } = useI18n();
  const router = useRouter();
  const { repo, version } = useData();
  const review = useReview();
  const count = useMemo(
    () => {
      const kept = new Set(review.kept);
      return placesInScope(repo, null, kept).filter((p) => review.matches[p.id]?.kind === 'doubtful').length;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [repo, version, review],
  );
  if (count === 0) return null;
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/osm-review', params: { show: 'doubtful' } })}
      accessibilityRole="link"
      style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', minHeight: 44 }}
      testID="osm-to-check"
    >
      <Text style={{ color: c.text, fontSize: 14, flexShrink: 1 }} maxFontSizeMultiplier={2}>
        {t('osmLink.toReview', { count })}
      </Text>
      <Text style={{ color: c.accent, fontSize: 14, fontWeight: '700' }} maxFontSizeMultiplier={2}>
        {t('osmLink.toReviewOpen')}
      </Text>
    </Pressable>
  );
}
