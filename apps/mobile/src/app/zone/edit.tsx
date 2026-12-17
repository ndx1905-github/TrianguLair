import { useLocalSearchParams } from 'expo-router';

import { DataGate } from '../../components/DataGate';
import { ZoneEditor } from '../../zones/ZoneEditor';

/** "Edit shape" of a zone of mine: the zone editor on its current geometry (`?id=<place id>`). */
export default function EditZoneRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return (
    <DataGate>
      <ZoneEditor editPlaceId={typeof id === 'string' ? id : ''} />
    </DataGate>
  );
}
