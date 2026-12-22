import { useState } from 'react';
import { useLocalSearchParams } from 'expo-router';

import { DataGate } from '../../components/DataGate';
import { ListEditor, type ListPreset } from '../../lists/ListEditor';
import { useShownPlaces } from '../../places/useShownPlaces';

type Params = { id?: string; from?: string; output?: string; map?: string };

/**
 * New list, or `?id=` to edit one (T-112). `?from=filters`: the places the filters show (the
 * Filters panel's "Create a list with these N places…"); `?output=community`: a community map;
 * `?map=<id>`: add places to that community map.
 */
function Editor({ params }: { params: Params }) {
  const shown = useShownPlaces();
  // Taken once: the selection does not follow later filter changes.
  const [preset] = useState<ListPreset>(() => ({
    ...(params.from === 'filters' ? { items: shown.mine } : {}),
    ...(params.output === 'community' ? { output: 'community' as const } : {}),
    ...(params.map ? { mapId: String(params.map) } : {}),
  }));
  const id = params.id ? String(params.id) : null;
  return <ListEditor key={id ?? 'new'} listId={id} preset={id ? undefined : preset} />;
}

export default function ListEditRoute() {
  const params = useLocalSearchParams<Params>();
  return (
    <DataGate>
      <Editor params={params} />
    </DataGate>
  );
}
