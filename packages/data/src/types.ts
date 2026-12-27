// SPDX-License-Identifier: MPL-2.0
/**
 * Domain types shared by the SQLite layer, the Yjs document and the
 * list filters. Field names follow docs/SPEC.md, "Data model".
 */
import type { Geometry, LineString, MultiLineString, MultiPolygon, Point, Polygon } from 'geojson';

export type OsmType = 'node' | 'way' | 'relation';

/** Geometries a place or a zone may have (spec: point, line or polygon). */
export type PlaceGeometry = Point | LineString | MultiLineString | Polygon | MultiPolygon;
/** Area geometries usable as a filter zone. */
export type AreaGeometry = Polygon | MultiPolygon;

export type PlaceKind = 'place' | 'zone';
/** Edge indicator of a zone: "blurred" for a zone painted with a finger. */
export type ZoneEdge = 'sharp' | 'blurred';
/** Status of the place itself (OSM side, closed-place detection). */
export type PlaceStatus = 'open' | 'maybe_closed' | 'closed';

export type SaveStatus = 'to_try' | 'tried' | 'favorite';
export type CommentVisibility = 'private' | 'friends' | 'public';
/** "friends" by default; a private save never leaves the device and never enters a list. */
export type Sharing = 'private' | 'friends';
export type ListVisibility = 'link' | 'public';
export type ListKind = 'filter' | 'manual';
export type PriceLevel = 1 | 2 | 3 | 4;

/** [west, south, east, north] in degrees. west > east crosses the antimeridian. */
export type BBox = readonly [west: number, south: number, east: number, north: number];

export interface LatLon {
  lat: number;
  lon: number;
}

/**
 * The part of a place that travels with a save (in the Yjs document and,
 * later, in packs): identity, name and geometry. Everything else about a place
 * (opening hours, website, OSM tags…) is a local cache fetched from OSM.
 */
export interface PlaceSnapshot {
  /** Stable place id, see `placeIdFromOsm` / `newLocalPlaceId`. */
  id: string;
  osmType: OsmType | null;
  osmId: number | null;
  name: string;
  /** Main OSM category, `key=value` (e.g. `amenity=restaurant`). */
  category: string | null;
  kind: PlaceKind;
  edge: ZoneEdge;
  geometry: PlaceGeometry;
}

/** OSM-derived fields cached locally on the place card (never in the document). */
export interface PlaceOsmData {
  address?: string | null;
  openingHours?: string | null;
  website?: string | null;
  phone?: string | null;
  osmTags?: Record<string, string> | null;
  photos?: readonly string[] | null;
  status?: PlaceStatus;
  closedSignals?: readonly unknown[] | null;
  osmSyncedAt?: number | null;
}

export interface PlaceRecord extends PlaceSnapshot {
  /** Representative point (the point itself, or a point on/inside the shape). */
  lat: number;
  lon: number;
  bbox: BBox;
  address: string | null;
  openingHours: string | null;
  website: string | null;
  phone: string | null;
  osmTags: Record<string, string> | null;
  photos: string[] | null;
  status: PlaceStatus;
  closedSignals: unknown[] | null;
  osmSyncedAt: number | null;
  /**
   * My name for this place (`customName` of my save), set by
   * `Repository.getPlace` when I gave one: show it instead of `name`
   * (`shownName`). `name` stays the place's own (OSM) name.
   */
  myName?: string;
  /** My save's `osmAbsentAt` (marked "not on OpenStreetMap"), when I saved it. */
  osmAbsentAt?: number;
  /**
   * My save's `personal` when I decided (true: "Personal place", false: a public place); absent:
   * not decided (`isPersonalPlace`: a legacy `osmAbsentAt` alone still counts as personal).
   */
  personal?: boolean;
  /** My save's `seenOpenAt` (seen open on site), when I saved it. */
  seenOpenAt?: number;
}

/**
 * A photo of a save (spec "Data model", `media`). My photos: `file` and
 * `thumb` are the content hashes of the local copies (recompressed, no
 * metadata), `upload` where they are on my storage (absent: not uploaded
 * yet). A friend's photo: `file` and `thumb` are the hashes of their
 * encrypted media files, `upload` holds the key and the same hashes.
 */
export interface MediaRecord {
  id: string;
  saveId: string;
  file: string;
  thumb?: string | null;
  mime?: string | null;
  bytes?: number | null;
  upload?: { key: string; full: string; thumb: string; fp?: string } | null;
  blurhash: string | null;
  width: number | null;
  height: number | null;
  createdAt: number;
  /**
   * Where the photo was taken (WGS84), kept only when that is at the place
   * (the app's rule: within about 300 m of it; see docs/SPEC.md "Protections").
   * Absent or null: unknown, or taken elsewhere and dropped. Never read from
   * the image itself (the stored images carry no metadata).
   */
  lat?: number | null;
  lon?: number | null;
  /** When it was taken (ms), kept with the position only. */
  takenAt?: number | null;
  /**
   * "Only me": a photo of mine kept for my own devices (its key is only in my
   * own document, never in a friend's places pack), even on a shared save.
   * Absent or false: shared with the place (follows the save's sharing).
   * Always false on a friend's photo.
   */
  private?: boolean;
}

export interface SaveRecord {
  id: string;
  ownerId: string;
  placeId: string;
  comment: string;
  commentVisibility: CommentVisibility;
  status: SaveStatus | null;
  priceLevel: PriceLevel | null;
  /**
   * My name for the place (an OSM place's display name override): the app
   * shows it instead of the OSM name. Null or absent: none. My saves only.
   */
  customName?: string | null;
  /** Language of the comment, a BCP-47 tag (null or absent: unknown). See lang.ts. */
  commentLang?: string | null;
  /** Versions of the comment in other languages, by language tag (absent: none). See lang.ts. */
  commentTr?: Readonly<Record<string, string>>;
  /**
   * Languages of `commentTr` marked possibly outdated: the comment changed since (absent: none).
   * My saves only.
   */
  commentTrOutdated?: readonly string[];
  /**
   * Versions of `commentTr` made automatically: language → hash of the comment they were made
   * from (a friend's: the hash is unknown, an empty string). Absent: none.
   */
  commentTrAuto?: Readonly<Record<string, string>>;
  /** When I marked it "not on OpenStreetMap" (ms): never proposed again by the matching. My saves only. */
  osmAbsentAt?: number | null;
  /**
   * "Personal place" (true: not a public place, never linked to or checked on OpenStreetMap, no
   * Google link; false: a public place, even if not on OpenStreetMap); null or absent: not decided
   * (`isPersonalPlace`). Mine, and a friend's from their pack (places minor 9: true only).
   */
  personal?: boolean | null;
  /** When its owner saw it open on site (ms; null or absent: never). */
  seenOpenAt?: number | null;
  /** "Read before going": the comment is a warning (pin bubble, comment first on the card). Absent: no. */
  warning?: boolean;
  sharing: Sharing;
  mainTagId: string | null;
  /** Main tag first, then the others by name. */
  tagIds: string[];
  createdAt: number;
  updatedAt: number;
  /** Set when in the trash. */
  deletedAt: number | null;
}

export interface TagRecord {
  id: string;
  ownerId: string;
  parentId: string | null;
  name: string;
  color: string | null;
  icon: string | null;
  osmCategories: string[];
  deletedAt: number | null;
  /**
   * The tag's labels per language (language tag → label), e.g. `{ fr: 'Glaces', en: 'Ice cream' }`:
   * one concept, shown in the app's language. Optional: tags from before have none (`name` alone),
   * and `name` stays the label as the user wrote it (what older versions show).
   */
  labels?: Record<string, string>;
}

export interface TagMappingRecord {
  personId: string;
  theirTag: string;
  myTagId: string;
}

/** A zone used inside a list filter: an OSM boundary or an outlined polygon. */
export type FilterZone =
  | {
      kind: 'osm';
      osmType: OsmType;
      osmId: number;
      name: string;
      /** Simplified boundary, kept so the filter works offline. */
      geometry: AreaGeometry;
    }
  | {
      kind: 'drawn';
      geometry: AreaGeometry;
      /** Optional label (e.g. the name of the saved zone it was taken from); not used for matching. */
      name?: string;
    };

/**
 * Saved filter of a list (spec: "The list filter is stored as JSON (tags,
 * categories, statuses, zones, exceptions)"). Groups are ANDed; values inside a
 * group are ORed; an empty or missing group does not constrain.
 */
export interface ListFilter {
  /** Tag ids; a tag also matches its sub-tags. */
  tags?: string[];
  /** OSM categories (`key=value`) of the place. */
  categories?: string[];
  statuses?: SaveStatus[];
  priceLevels?: PriceLevel[];
  zones?: FilterZone[];
  /** Place ids (of my saves) added by hand, kept even when the criteria do not match. */
  include?: string[];
  /** Place ids removed by hand; wins over `include`. */
  exclude?: string[];
}

export interface ListRecord {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  visibility: ListVisibility;
  linkKey: string | null;
  kind: ListKind;
  filter: ListFilter;
  /** Manual lists: the selected places (place ids of my saves; a filter list's items are computed). */
  manualItems: string[];
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface PersonRecord {
  id: string;
  displayName: string;
  avatar: string | null;
  publicKey: string | null;
  readUrl: string | null;
  isMe: boolean;
  iFollow: boolean;
  followsMe: boolean;
  requestState: 'received' | 'sent' | 'accepted' | null;
  lastEtag: string | null;
  lastSync: number | null;
}

export type { Geometry };
