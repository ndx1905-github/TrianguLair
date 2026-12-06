import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Banner, Button } from '../components/ui';
import { useData } from '../data/DataProvider';
import { useTags } from '../data/usePlaces';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { applyCuisinePlans, cuisinePlansFor } from '../tags/cuisine';

/**
 * "Add cuisines to N restaurants": for my places linked to OpenStreetMap (among `placeIds`) whose
 * `cuisine` my tags lack, the sub-tags to add, listed first; added in one change when I confirm.
 */
export function CuisineBulk({ placeIds }: { placeIds: readonly string[] }) {
  const c = useUiColors();
  const { t, locale } = useI18n();
  const { repo, version, mutate } = useData();
  const { tags } = useTags();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const plans = useMemo(
    () => cuisinePlansFor(repo, placeIds, tags, locale),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [repo, version, placeIds, tags, locale],
  );

  if (done) return <Banner testID="cuisine-bulk-done">{done}</Banner>;
  if (plans.length === 0) return null;
  const newNames = (p: (typeof plans)[number]) =>
    p.plan.items.map((i) => (i.tagId ? i.name : t('cuisineTags.newTag', { name: i.name }))).join(', ');

  return (
    <View style={[styles.box, { borderColor: c.border, backgroundColor: c.surface }]} testID="cuisine-bulk">
      <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }} maxFontSizeMultiplier={2}>
        {t('cuisineTags.bulkTitle')}
      </Text>
      {open ? (
        <>
          {plans.map((p) => (
            <Text key={p.placeId} style={{ color: c.text, fontSize: 14 }} maxFontSizeMultiplier={2} testID={`cuisine-bulk-row-${p.name}`}>
              {t('cuisineTags.bulkRow', { name: p.name, names: newNames(p), parent: p.plan.parent.name })}
            </Text>
          ))}
          <View style={styles.row}>
            <Button
              label={t('cuisineTags.bulkConfirm', { count: plans.length })}
              onPress={() => {
                const r = mutate((s) => s.change((tx) => applyCuisinePlans(tx, plans, tags), 'cuisine sub-tags'));
                setDone(t('cuisineTags.bulkDone', { count: r.places }));
              }}
              testID="cuisine-bulk-confirm"
            />
            <Button kind="secondary" label={t('common.cancel')} onPress={() => setOpen(false)} />
          </View>
        </>
      ) : (
        <View style={styles.row}>
          <Button kind="secondary" label={t('cuisineTags.bulkOffer', { count: plans.length })} onPress={() => setOpen(true)} testID="cuisine-bulk-offer" />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { padding: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
