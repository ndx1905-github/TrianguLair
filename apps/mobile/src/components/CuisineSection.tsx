import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { PlaceRecord, SaveRecord } from '@triangulair/data';

import { useData } from '../data/DataProvider';
import { useTags } from '../data/usePlaces';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { applyCuisinePlans, cuisinePlan, NEW_PARENT_ID } from '../tags/cuisine';
import { parentName, restaurantLook } from '../tags/restaurantLook';
import { Button, Pill } from './ui';

/**
 * "Add the cuisine as sub-tags" in the card's manage mode: a place linked to OpenStreetMap whose
 * `cuisine` my tags do not have yet. Says under which tag, with a check box per sub-tag (new ones
 * marked; "italian;pizza": tick only Pizza if I want), nothing ticked until I tick it ("Select
 * all" for every one), and adds the ticked ones only when I tap "Add". Always under my restaurant
 * tag (a café's cuisine too), said when it is to be created or added to the place.
 */
export function CuisineSection({ place, save }: { place: PlaceRecord; save: SaveRecord }) {
  const c = useUiColors();
  const { t, locale } = useI18n();
  const { mutate } = useData();
  const { tags } = useTags();
  const [done, setDone] = useState<string | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const plan = place.osmType ? cuisinePlan({ cuisine: place.osmTags?.cuisine, category: place.category, saveTagIds: save.tagIds }, tags, locale) : null;

  if (done) {
    return (
      <Text style={[styles.note, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="cuisine-done">
        {done}
      </Text>
    );
  }
  if (!plan) return null;
  const chosen = plan.items.filter((i) => picked.has(i.value));
  const parent = parentName(plan.parent, t);
  const isNew = plan.parent.id === NEW_PARENT_ID;
  const all = chosen.length === plan.items.length;
  const toggle = (value: string) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  return (
    <View style={[styles.box, { borderColor: c.border, backgroundColor: c.surfaceAlt }]} testID="cuisine-offer">
      <Text style={{ color: c.text, fontSize: 14 }} maxFontSizeMultiplier={2}>
        {t(isNew ? 'cuisineTags.offerPickNew' : 'cuisineTags.offerPick', { parent })}
      </Text>
      {plan.addParent && !isNew && (
        <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2} testID="cuisine-adds-parent">
          {t('cuisineTags.addsParent', { parent })}
        </Text>
      )}
      <View style={styles.row}>
        {plan.items.map((i) => (
          <Pill
            key={i.value}
            label={i.tagId ? i.name : t('cuisineTags.newTag', { name: i.name })}
            selected={picked.has(i.value)}
            onPress={() => toggle(i.value)}
            testID={`cuisine-value-${i.value}`}
          />
        ))}
      </View>
      <View style={styles.row}>
        <Button
          kind="secondary"
          label={t('cuisineTags.add', { count: chosen.length })}
          disabled={chosen.length === 0}
          onPress={() => {
            const p = { ...plan, items: chosen };
            mutate((s) => s.change((tx) => applyCuisinePlans(tx, [{ placeId: place.id, plan: p }], tags, restaurantLook(t)), 'cuisine sub-tags'));
            setDone(t('cuisineTags.added', { names: chosen.map((i) => i.name).join(', '), parent }));
          }}
          testID="cuisine-add"
        />
        {plan.items.length > 1 && (
          <Button
            kind="secondary"
            label={all ? t('osmReview.selectNone') : t('osmReview.selectAll')}
            onPress={() => setPicked(all ? new Set() : new Set(plan.items.map((i) => i.value)))}
            testID="cuisine-all"
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginTop: 12, padding: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  note: { fontSize: 13, marginTop: 10 },
});
