import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { PlaceRecord, SaveRecord } from '@triangulair/data';

import { useData } from '../data/DataProvider';
import { useTags } from '../data/usePlaces';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { applyCuisinePlans, cuisinePlan } from '../tags/cuisine';
import { Button } from './ui';

/**
 * "Add the cuisine as sub-tags" in the card's manage mode: a place linked to OpenStreetMap whose
 * `cuisine` my tags do not have yet. Says under which tag and which sub-tags (new ones marked),
 * and adds them only when I tap it.
 */
export function CuisineSection({ place, save }: { place: PlaceRecord; save: SaveRecord }) {
  const c = useUiColors();
  const { t, locale } = useI18n();
  const { mutate } = useData();
  const { tags } = useTags();
  const [done, setDone] = useState<string | null>(null);
  const plan = place.osmType ? cuisinePlan({ cuisine: place.osmTags?.cuisine, category: place.category, saveTagIds: save.tagIds }, tags, locale) : null;

  if (done) {
    return (
      <Text style={[styles.note, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="cuisine-done">
        {done}
      </Text>
    );
  }
  if (!plan) return null;
  const names = plan.items.map((i) => (i.tagId ? i.name : t('cuisineTags.newTag', { name: i.name }))).join(', ');
  return (
    <View style={[styles.box, { borderColor: c.border, backgroundColor: c.surfaceAlt }]} testID="cuisine-offer">
      <Text style={{ color: c.text, fontSize: 14 }} maxFontSizeMultiplier={2}>
        {t('cuisineTags.offer', { parent: plan.parent.name, names })}
      </Text>
      <View style={styles.row}>
        <Button
          kind="secondary"
          label={t('cuisineTags.add', { count: plan.items.length })}
          onPress={() => {
            mutate((s) => s.change((tx) => applyCuisinePlans(tx, [{ placeId: place.id, plan }], tags), 'cuisine sub-tags'));
            setDone(t('cuisineTags.added', { names: plan.items.map((i) => i.name).join(', '), parent: plan.parent.name }));
          }}
          testID="cuisine-add"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginTop: 12, padding: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  note: { fontSize: 13, marginTop: 10 },
});
