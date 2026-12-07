import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Banner, Button, Pill } from '../components/ui';
import { useData } from '../data/DataProvider';
import { useTags } from '../data/usePlaces';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { parentName, restaurantLook } from '../tags/restaurantLook';
import { applyCuisinePlans, cuisinePlansFor, pickedPlans, toggleAll, togglePlace, toggleValue, type CuisinePicks } from '../tags/cuisine';

/** A square check box (checked, partly checked, or not). */
export function CheckBox({ state }: { state: 'on' | 'some' | 'off' }) {
  const c = useUiColors();
  const on = state !== 'off';
  return (
    <View style={[styles.check, { borderColor: on ? c.accent : c.textMuted, backgroundColor: on ? c.accent : 'transparent' }]}>
      {on && (
        <Text style={styles.mark} maxFontSizeMultiplier={1.4}>
          {state === 'on' ? '✓' : '–'}
        </Text>
      )}
    </View>
  );
}

/**
 * "Add cuisines to restaurants": my places linked to OpenStreetMap (among `placeIds`) whose
 * `cuisine` my tags lack, each with a check box for the restaurant and one per cuisine value
 * ("italian;pizza": tick only Pizza if I want). Nothing is ticked until I tick it ("Select all"
 * ticks everything); the ticked sub-tags are added in one change when I confirm.
 */
export function CuisineBulk({ placeIds }: { placeIds: readonly string[] }) {
  const c = useUiColors();
  const { t, locale } = useI18n();
  const { repo, version, mutate } = useData();
  const { tags } = useTags();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [picks, setPicks] = useState<CuisinePicks>(new Map());
  const plans = useMemo(
    () => cuisinePlansFor(repo, placeIds, tags, locale),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [repo, version, placeIds, tags, locale],
  );

  if (done) return <Banner testID="cuisine-bulk-done">{done}</Banner>;
  if (plans.length === 0) return null;
  const chosen = pickedPlans(plans, picks);
  const allOn = plans.every((p) => p.plan.items.every((i) => picks.get(p.placeId)?.has(i.value)));

  return (
    <View style={[styles.box, { borderColor: c.border, backgroundColor: c.surface }]} testID="cuisine-bulk">
      <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }} maxFontSizeMultiplier={2}>
        {t('cuisineTags.bulkTitle')}
      </Text>
      {open ? (
        <>
          <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
            {t('cuisineTags.bulkHelp')}
          </Text>
          <View style={styles.row}>
            <Button kind="secondary" label={allOn ? t('osmReview.selectNone') : t('osmReview.selectAll')} onPress={() => setPicks(toggleAll(picks, plans))} testID="cuisine-bulk-all" />
          </View>
          {plans.map((p) => {
            const ticked = p.plan.items.filter((i) => picks.get(p.placeId)?.has(i.value)).length;
            const state = ticked === 0 ? 'off' : ticked === p.plan.items.length ? 'on' : 'some';
            return (
              <View key={p.placeId} style={[styles.place, { borderColor: c.border }]} testID={`cuisine-bulk-row-${p.name}`}>
                <Pressable
                  onPress={() => setPicks(togglePlace(picks, p))}
                  accessibilityRole="checkbox"
                  aria-checked={state === 'on' ? true : state === 'some' ? 'mixed' : false}
                  accessibilityLabel={p.name}
                  style={styles.placeHead}
                  testID={`cuisine-bulk-place-${p.name}`}
                >
                  <CheckBox state={state} />
                  <Text style={{ color: c.text, fontSize: 15, fontWeight: '600', flexShrink: 1 }} maxFontSizeMultiplier={2}>
                    {p.name}
                  </Text>
                </Pressable>
                <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
                  {t('cuisineTags.under', { parent: parentName(p.plan.parent, t) })}
                </Text>
                <View style={styles.row}>
                  {p.plan.items.map((i) => (
                    <Pill
                      key={i.value}
                      label={i.tagId ? i.name : t('cuisineTags.newTag', { name: i.name })}
                      selected={picks.get(p.placeId)?.has(i.value) ?? false}
                      onPress={() => setPicks(toggleValue(picks, p.placeId, i.value))}
                      testID={`cuisine-bulk-value-${p.name}-${i.value}`}
                    />
                  ))}
                </View>
              </View>
            );
          })}
          <View style={styles.row}>
            <Button
              label={t('cuisineTags.bulkConfirm', { count: chosen.length })}
              disabled={chosen.length === 0}
              onPress={() => {
                const r = mutate((s) => s.change((tx) => applyCuisinePlans(tx, chosen, tags, restaurantLook(t)), 'cuisine sub-tags'));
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
  place: { gap: 6, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth },
  placeHead: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  check: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  mark: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
});
