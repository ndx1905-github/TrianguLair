/**
 * Pins and zone shapes of the public page, drawn like a list preview in the app (`featurePins`):
 * the author's tag colours as bands and the main tag's icon. A file without tag names (the
 * default: the author did not opt in) still carries the main tag's colour in its uMap style; the
 * pin takes it, with the OSM category's icon. Pure, unit-tested.
 */
import type { PlaceFeature } from '@triangulair/sync';

import type { MapPin, MapShape } from '../components/map/types';
import { featurePins } from '../lists/sharing';
import { iconForCategory, iconPath, isIconName } from '../theme/tags';
import type { ShapeGeometry } from '../zones/shapes';
import type { ViewerPlace } from './publicFile';

function asFeature(p: ViewerPlace): PlaceFeature {
  return {
    type: 'Feature',
    id: p.id,
    geometry: p.geometry,
    properties: {
      name: p.name,
      ...(p.category && { category: p.category }),
      ...(p.kind === 'zone' && { kind: 'zone' as const }),
      ...(p.tags.length > 0 && { tags: p.tags }),
      created: '',
      updated: '',
    },
  };
}

export function viewerPins(places: readonly ViewerPlace[]): MapPin[] {
  const pins = featurePins(places.map(asFeature));
  return pins.map((pin, i) => {
    const p = places[i]!;
    const tagIcon = p.tags.find((t) => isIconName(t.icon))?.icon;
    return {
      ...pin,
      // A community map's place: a coup de cœur shows the ♥ bubble, else "to test" the "?" (as a
      // friend's favourite or to-try place in the app); temporarily closed the "×".
      ...(p.favs?.love && { favorite: true }),
      ...(!p.favs?.love && p.favs?.try && { notTested: true }),
      ...(p.closure === 'temp' && { tempClosed: true }),
      ...(p.tags.length === 0 && p.color && { colors: [p.color] }),
      ...(!tagIcon && { iconPath: iconPath(iconForCategory(p.category ?? null)) }),
    };
  });
}

/** The outlines of the zones (areas and streets), in their pin's colour; the selected one on top. */
export function viewerShapes(places: readonly ViewerPlace[], pins: readonly MapPin[], selectedId: string | null): MapShape[] {
  const colors = new Map(pins.map((p) => [p.id, p.colors[0]]));
  const out: MapShape[] = [];
  for (const p of places) {
    if (p.kind !== 'zone' || p.geometry.type === 'Point') continue;
    const street = p.geometry.type === 'LineString' || p.geometry.type === 'MultiLineString';
    out.push({
      id: p.id,
      geometry: p.geometry as ShapeGeometry,
      color: colors.get(p.id) ?? '#475569',
      style: street ? 'street' : 'zone',
      selected: p.id === selectedId,
      pressable: true,
    });
  }
  return out.sort((a, b) => Number(a.selected) - Number(b.selected));
}
