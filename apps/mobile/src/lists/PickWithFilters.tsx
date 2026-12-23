/**
 * The list editor's "Choose with filters" (a list by hand, or the places copied to a community
 * map): the map's Filters components on a filter of its own (it does not change the map's), then
 * "Add these N places". This is where a list or community map is made from filtered places; the
 * map's Filters panel only filters what the map displays.
 */
import { useState } from 'react';
import { View } from 'react-native';

import { FilterBar } from '../components/FilterBar';
import { Button } from '../components/ui';
import { useTags } from '../data/usePlaces';
import { useLayout } from '../hooks/useLayout';
import { useI18n } from '../i18n';
import { EMPTY_FILTER, type FilterState } from '../places/filters';
import { useShownPlaces } from '../places/useShownPlaces';

export function PickWithFilters({ onAdd }: { onAdd: (placeIds: string[]) => void }) {
  const { t } = useI18n();
  const { height } = useLayout();
  const { tags } = useTags();
  const [filter, setFilter] = useState<FilterState>({ ...EMPTY_FILTER });
  const [open, setOpen] = useState(false);
  const shown = useShownPlaces(filter);
  const n = shown.mine.length;
  return (
    <View style={{ gap: 8 }} testID="list-pick">
      <FilterBar
        summary={shown.summary}
        filter={filter}
        onChange={setFilter}
        open={open}
        onOpenChange={setOpen}
        tags={tags}
        maxHeight={Math.max(240, Math.round(height * 0.45))}
        textSearch
        whose={false}
        embedded
      />
      {n > 0 && (
        <View style={{ alignSelf: 'flex-start' }}>
          <Button
            kind="secondary"
            label={t('listEdit.pick.add', { count: n })}
            onPress={() => onAdd(shown.mine)}
            testID="list-pick-add"
          />
        </View>
      )}
    </View>
  );
}
