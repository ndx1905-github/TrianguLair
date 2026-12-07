/**
 * The one-by-one review's small map and details (osm-review.tsx), pure and unit-tested:
 *
 * - my place: my pin (my tag's colour and icon) with a "Mine" caption;
 * - each candidate: a round numbered marker (1, 2…) in a neutral grey, the one shown darker and
 *   bigger, with a thin dashed line from my place to it and the distance on the line;
 * - the camera: every point fitted (padding, a sensible zoom cap), with a key that changes with
 *   the place, its candidates, the candidate shown and the map's size, so that moving to the next
 *   place (or opening one from the list) moves the map: `CameraTarget.key` is what makes the map
 *   apply a camera again (components/map/types.ts);
 * - the details of my place and of the candidate shown, side by side (stacked on phones).
 */
import type { CameraTarget, LatLon, MapPin } from '../components/map/types';
import { fitCamera } from '../places/camera';
import { shownOsmName, type NameDisplay } from '../places/names';
import type { MapShape } from '../zones/shapes';
import type { StoredCandidate } from './review';

export const MINE_PIN_ID = 'review:mine';
export const DISTANCE_PIN_ID = 'review:distance';
export const LINK_SHAPE_ID = 'review:link';
/** Candidates: a neutral grey; the one shown: near-black (never one of the tag colours). */
export const CANDIDATE_COLOR = '#64748B';
export const SHOWN_COLOR = '#111827';

export const candidatePinId = (c: Pick<StoredCandidate, 'ref'>): string => `review:cand:${c.ref.type}/${c.ref.id}`;

export interface ReviewMapInput {
  place: { id: string; name: string; lat: number; lon: number };
  /** My pin's look (pins/build.ts): my tags' colours and the icon. */
  mine: Pick<MapPin, 'colors' | 'iconPath'>;
  candidates: readonly Pick<StoredCandidate, 'ref' | 'name' | 'lat' | 'lon'>[];
  /** Index of the candidate shown. */
  chosen: number;
  nameDisplay: NameDisplay;
  labels: {
    /** "Mine": the caption over my pin. */
    mine: string;
    /** Accessible label of my pin. */
    minePin: (name: string) => string;
    candidatePin: (n: number, name: string) => string;
    /** The distance to the candidate shown ("40 m"), or null. */
    distance: string | null;
  };
}

export interface ReviewMap {
  pins: MapPin[];
  shapes: MapShape[];
  selectedPinId: string | null;
  /** The points to fit: my place and every candidate. */
  points: LatLon[];
}

export function reviewMapModel({ place, mine, candidates, chosen, nameDisplay, labels }: ReviewMapInput): ReviewMap {
  const shown = candidates[chosen];
  const minePin: MapPin = {
    id: MINE_PIN_ID,
    lat: place.lat,
    lon: place.lon,
    label: labels.minePin(place.name),
    colors: mine.colors.length > 0 ? mine.colors : [SHOWN_COLOR],
    iconPath: mine.iconPath,
    faded: false,
    greyed: false,
    caption: labels.mine,
    kind: 'mine',
  };
  const candidatePins = candidates.map(
    (c, i): MapPin => ({
      id: candidatePinId(c),
      lat: c.lat,
      lon: c.lon,
      label: labels.candidatePin(i + 1, shownOsmName(c.name, null, nameDisplay).name),
      colors: [i === chosen ? SHOWN_COLOR : CANDIDATE_COLOR],
      iconPath: '',
      faded: i !== chosen,
      greyed: false,
      chip: { text: String(i + 1) },
      kind: 'candidate',
    }),
  );
  const pins: MapPin[] = [...candidatePins, minePin];
  const shapes: MapShape[] = [];
  if (shown) {
    shapes.push({
      id: LINK_SHAPE_ID,
      geometry: { type: 'LineString', coordinates: [[place.lon, place.lat], [shown.lon, shown.lat]] },
      color: SHOWN_COLOR,
      style: 'link',
    });
    if (labels.distance) {
      pins.push({
        id: DISTANCE_PIN_ID,
        lat: (place.lat + shown.lat) / 2,
        lon: (place.lon + shown.lon) / 2,
        label: labels.distance,
        colors: [SHOWN_COLOR],
        iconPath: '',
        faded: false,
        greyed: true,
        chip: { text: labels.distance, label: true },
        kind: 'distance',
      });
    }
  }
  return {
    pins,
    shapes,
    selectedPinId: shown ? candidatePinId(shown) : null,
    points: [{ lat: place.lat, lon: place.lon }, ...candidates.map((c) => ({ lat: c.lat, lon: c.lon }))],
  };
}

/** Pixels between two points at this zoom (Web Mercator, 512 px tiles as MapLibre). */
export function pixelsApart(a: LatLon, b: LatLon, zoom: number): number {
  const scale = 512 * 2 ** zoom;
  const x = (lon: number) => ((lon + 180) / 360) * scale;
  const y = (lat: number) => {
    const s = Math.sin((lat * Math.PI) / 180);
    return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale;
  };
  return Math.hypot(x(a.lon) - x(b.lon), y(a.lat) - y(b.lat));
}

/** The distance is written on the line only when the line is long enough to hold it. */
export const MIN_LABELLED_LINE_PX = 72;

/** Room left around the points (the pins' heads, the caption, the attribution). */
export const FIT_PADDING = { x: 36, top: 56, bottom: 28 } as const;
/** A place alone, or candidates a few metres away, never zoom closer than this. */
export const REVIEW_MAX_ZOOM = 18;

/** A short, stable number for a string (the camera's key). */
export function hashKey(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) | 0;
  return h >>> 0;
}

/**
 * The camera fitting my place and its candidates in a map of this size, or null before the map
 * has a size. Its key changes with the place, the candidates, the candidate shown and the size.
 */
export function reviewCamera(
  placeId: string,
  points: readonly LatLon[],
  candidates: readonly Pick<StoredCandidate, 'ref'>[],
  chosen: number,
  size: { width: number; height: number },
): CameraTarget | null {
  if (size.width <= 0 || size.height <= 0 || points.length === 0) return null;
  const cam = fitCamera(points, {
    width: Math.max(60, size.width - 2 * FIT_PADDING.x),
    height: Math.max(60, size.height - FIT_PADDING.top - FIT_PADDING.bottom),
    maxZoom: REVIEW_MAX_ZOOM,
    fallback: { center: points[0]!, zoom: REVIEW_MAX_ZOOM - 1 },
  });
  const key = hashKey([placeId, candidates.map((c) => `${c.ref.type}/${c.ref.id}`).join(','), chosen, Math.round(size.width), Math.round(size.height)].join('|'));
  return { center: cam.center, zoom: cam.zoom, key };
}

// ---- Details ----

const EXCERPT = 160;

/** The start of a text, on one line, cut at a word ("…" when cut). */
export function excerpt(text: string | null | undefined, max = EXCERPT): string | null {
  const s = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.5 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** "48.84964, 2.37824". */
export function formatPosition(lat: number, lon: number): string {
  return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

/** The domain of a website ("www.example.org/menu" → "example.org"), or null. */
export function websiteDomain(url: string | null | undefined): string | null {
  const s = (url ?? '').trim().split(/[;\s]/)[0] ?? '';
  if (!s) return null;
  const m = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^@/]*@)?([^/:?#]+)/i.exec(s);
  const host = m?.[1]?.toLowerCase().replace(/^www\./, '') ?? '';
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(host) ? host : null;
}

/** The OSM element's page. */
export function osmUrl(ref: { type: string; id: number }): string {
  return `https://www.openstreetmap.org/${ref.type}/${ref.id}`;
}

export interface MineDetails {
  name: string;
  tags: { id: string; name: string; color: string }[];
  comment: string | null;
  position: string;
  address: string | null;
  /** Where the place comes from: the last import (when it made it), else when I added it. */
  source: { kind: 'import'; format: string; at: number } | { kind: 'added'; at: number } | null;
}

export function mineDetails(
  place: { id: string; name: string; myName?: string | null; lat: number; lon: number; address?: string | null },
  save: { comment: string; createdAt: number; tagIds: readonly string[] } | null,
  tagOf: (id: string) => { name: string; color: string } | null,
  lastImport: { format: string; at: number; createdPlaceIds: readonly string[] } | null,
): MineDetails {
  const tags = (save?.tagIds ?? []).flatMap((id) => {
    const t = tagOf(id);
    return t ? [{ id, name: t.name, color: t.color }] : [];
  });
  const imported = lastImport && lastImport.createdPlaceIds.includes(place.id);
  return {
    name: place.myName || place.name,
    tags,
    comment: excerpt(save?.comment),
    position: formatPosition(place.lat, place.lon),
    address: place.address?.trim() || null,
    source: imported ? { kind: 'import', format: lastImport.format, at: lastImport.at } : save ? { kind: 'added', at: save.createdAt } : null,
  };
}

export interface CandidateDetails {
  /** 1-based, as on the map. */
  n: number;
  /** The name shown (in the Latin alphabet when it is in another script), and the OSM name then. */
  name: string;
  original: string | null;
  category: string | null;
  address: string | null;
  hours: string | null;
  website: string | null;
  osmUrl: string;
  distanceM: number;
  similarity: number;
  shared: string[];
  nearby: boolean;
  alreadyMine: boolean;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

export function candidateDetails(c: StoredCandidate, index: number, nameDisplay: NameDisplay): CandidateDetails {
  const names = c.info && typeof c.info.names === 'object' && c.info.names ? c.info.names : null;
  const shown = shownOsmName(c.name, names, nameDisplay);
  return {
    n: index + 1,
    name: shown.name,
    original: shown.original,
    category: str(c.category),
    address: str(c.address),
    hours: str(c.info?.hours),
    website: websiteDomain(str(c.info?.website)),
    osmUrl: osmUrl(c.ref),
    distanceM: c.distanceM,
    similarity: c.similarity,
    shared: Array.isArray(c.shared) ? c.shared : [],
    nearby: !!c.nearby,
    alreadyMine: !!c.alreadyMine,
  };
}
