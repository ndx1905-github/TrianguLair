import { useState } from 'react';
import { useLocalSearchParams } from 'expo-router';

import { DataGate } from '../../components/DataGate';
import { ListEditor, type ListPreset } from '../../lists/ListEditor';

type Params = { id?: string; output?: string; map?: string; kind?: string; contrib?: string };

/**
 * New list, or `?id=` to edit one (T-112; Friends & lists › My lists › "New list"; a selection by
 * hand can take the places its own filters show); `?output=community`: a community map;
 * `?map=<id>`: add places to that community map (`&kind=manual`: by hand); `?map=<id>&contrib=1`: my
 * contribution filter for that map ("What I contribute").
 */
function Editor({ params }: { params: Params }) {
  const [preset] = useState<ListPreset>(() => ({
    ...(params.output === 'community' ? { output: 'community' as const } : {}),
    ...(params.map ? { mapId: String(params.map) } : {}),
    ...(params.kind === 'manual' || params.kind === 'filter' ? { kind: params.kind } : {}),
    ...(params.contrib === '1' ? { contrib: true } : {}),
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
