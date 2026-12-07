// SPDX-License-Identifier: MPL-2.0
/**
 * The common model every parser produces (docs/SPEC.md "Importing your
 * places"): one `ImportedPlace` per place found in the file, whatever the
 * source, plus the source's tags/lists with their colors when it has them.
 */
import type { ListFilter, PlaceGeometry, PlaceKind, CommentVisibility, OsmType, PriceLevel, Rating, SaveStatus, Sharing, ZoneEdge } from '@triangulair/data';

export type ZoneGeometry = Exclude<PlaceGeometry, { type: 'Point' }>;

export type SourceFormat =
  | 'google-saved-geojson'
  | 'google-labeled-geojson'
  | 'google-saved-csv'
  | 'kml'
  | 'kmz'
  | 'geojson'
  | 'csv'
  | 'mapstr'
  | 'pindrop'
  | 'triangulair';

/** Whether the parser was written against real exports or only from documentation and guesses. */
export const FORMAT_VERIFIED: Record<SourceFormat, boolean> = {
  'google-saved-geojson': true,
  'google-labeled-geojson': true,
  'google-saved-csv': true,
  kml: true,
  kmz: true,
  geojson: true,
  csv: true,
  // Checked against a real Mapstr export (T-009).
  mapstr: true,
  // Checked against a real Pin Drop export (T-009).
  pindrop: true,
  triangulair: true,
};

/** Identifiers the source gave the place, kept to recognize it on a re-import. */
export interface SourceIds {
  /** OSM identity when the source has it (TrianguLair export, uMap/OSM-derived GeoJSON). */
  osm?: { type: OsmType; id: number };
  /** Google Maps CID (decimal string), from `?cid=` or the `0x…:0x…` feature id. */
  googleCid?: string;
  /** Google feature id `0x…:0x…`. */
  googleFid?: string;
  /** Google Places place id (`ChIJ…`). */
  googlePlaceId?: string;
  /** The source's own id (Mapstr, Pin Drop, a CSV `id` column…). */
  sourceId?: string;
  /** The TrianguLair place id (`osm:…` or `local:…`) of an exported place. */
  placeId?: string;
}

export interface ImportedPlace {
  /** Index in the file (stable key for the preview). */
  key: string;
  name: string;
  /**
   * The source had no name for this place, so `name` is its address (Pin Drop, Google Takeout).
   * The matcher then compares addresses instead of names, and the OSM place's name wins when
   * the place is matched (a real source name always wins).
   */
  nameFromAddress?: true;
  /** Representative point. Absent when the source only has an address or a URL without coordinates. */
  lat?: number;
  lon?: number;
  /**
   * A zone (street segment, neighborhood, drawn area) instead of a point;
   * `lat`/`lon` is then its representative point.
   */
  shape?: { geometry: ZoneGeometry; edge?: ZoneEdge };
  address?: string;
  /**
   * Source tags and lists, by key (a list in Google or My Maps becomes a tag).
   * The key is the tag's name, except in a TrianguLair export where it is the
   * exported tag id (two sub-tags may share a name). See `ParseResult.tags`.
   */
  tags: string[];
  /** Key of the tag shown first, when the source has a notion of main tag/category. */
  mainTag?: string;
  comment?: string;
  status?: SaveStatus;
  url?: string;
  ids: SourceIds;
  /** ms since the epoch. */
  createdAt?: number;
  /** OSM `key=value` category when the source has it. */
  category?: string;
  /** Default: "zone" with a shape, "place" otherwise. */
  kind?: PlaceKind;
  // Only from a TrianguLair export (lossless round trip):
  /** Was in the trash. */
  trashed?: boolean;
  priceLevel?: PriceLevel;
  sharing?: Sharing;
  commentVisibility?: CommentVisibility;
  /**
   * My photos in a TrianguLair export. Only a photo whose images came with it (the `.zip` archive)
   * is imported; a plain GeoJSON export carries their metadata only.
   */
  media?: ImportedPhoto[];
  /**
   * My rating of the place, 1 to 5 stars: from a TrianguLair export as it was, from Mapstr after
   * `normalizeRatings` (the scale is decided for the whole file). Written on a new save, and on a
   * save already in my places only when it has no rating yet (even without "merge").
   */
  rating?: Rating;
  /** The comment's language (BCP-47) and my versions of it in other languages (TrianguLair export). */
  commentLang?: string;
  /** My name for the place, shown instead of the OSM name (TrianguLair export, minor 4). */
  customName?: string;
  commentTr?: Record<string, string>;
  /**
   * Photos the source keeps on its own server (Mapstr, Pin Drop). Counted in the preview; downloaded
   * only if the user asks for it there (`setDownloadRemotePhotos`). Their URLs stay in memory: never
   * written to my data or an export.
   */
  remotePhotos?: RemotePhoto[];
}

/** A photo on the source's server (see `ImportedPlace.remotePhotos`). */
export interface RemotePhoto {
  /** URLs to try in order (full size first, then a smaller one). In memory only. */
  urls: string[];
  /** Stable name of the photo in the source (Pin Drop: its file name): a re-import does not add it twice. */
  key: string;
  /** Announced type (`image/jpeg`), when the source gives it. */
  mime?: string;
}

/** One of my photos from a TrianguLair export. */
export interface ImportedPhoto {
  /** Its id in the exported account (a re-import gives it a new one). */
  id: string;
  /** Content hash of the full image (`b2b256:…`): a photo already on the save is not added twice. */
  file: string;
  thumb?: string | null;
  mime?: string | null;
  blurhash?: string | null;
  width?: number | null;
  height?: number | null;
  /** When it was added (ms). */
  createdAt?: number;
  /** Owner id of its author (always the exporting account: friends' photos are not exported). */
  author?: string;
  /** Where and when it was taken (kept only when that is at the place). */
  lat?: number;
  lon?: number;
  takenAt?: number;
  /** "Only me": kept for my own devices, never shared with friends (TrianguLair export, minor 6). */
  private?: boolean;
  /** The images, from the archive (decrypted, without metadata). */
  images?: { full: Uint8Array; thumb: Uint8Array };
}

/**
 * A "maybe closed" signal, the same shape as `ClosureSignal` of `@triangulair/osm` (this package
 * does not depend on it: the app passes the osm package's `osmSignals` to `buildPlan`). Stored on
 * the place like the monthly check's signals.
 */
export interface ClosureSignalLike {
  code: string;
  reliability: 'low' | 'medium' | 'high';
  source: 'osm' | 'user' | 'friend';
  detail: string;
  since?: string;
  observedAt: string;
  osmVersion?: number;
  data?: Record<string, string>;
}

/** A tag or list as defined in the source, with what we know about it. */
export interface SourceTag {
  /** What `ImportedPlace.tags` refers to (the name, or the exported id). */
  key: string;
  name: string;
  color?: string;
  icon?: string;
  /** Key of the parent tag (TrianguLair export: sub-tags). */
  parentKey?: string;
  osmCategories?: string[];
  /** Was in the trash when exported. */
  deleted?: boolean;
}

export interface ParseWarning {
  /** Machine code for the UI's wording. */
  code:
    | 'no-coordinates'
    | 'bad-coordinates'
    | 'no-name'
    | 'unsupported-geometry'
    | 'unknown-columns'
    | 'unverified-format'
    | 'empty'
    | 'bad-row'
    | 'newer-version'
    /** A TrianguLair export whose photos are not in the file (a plain GeoJSON, or an image missing from the archive). */
    | 'photos-not-included'
    /** Mapstr ZIP: its GeoJSON is not valid JSON; the CSV was used alone (no positions). */
    | 'invalid-geojson'
    /** Places without coordinates in a file that has none (Mapstr CSV alone): found by name and address. `detail`: how many. */
    | 'positions-from-address'
    /** Mapstr ZIP: a CSV row with no matching GeoJSON feature (no position). */
    | 'row-not-joined'
    /** Photos left on the source's server (`detail`: how many). */
    | 'remote-photos'
    /** A place refers to tags that are not in the file (an edited export): those are left out. One per place. */
    | 'missing-tags'
    /** Places the source kept secret (Pin Drop): imported private. `detail`: how many. */
    | 'secret-places'
    /** Ratings that are not a number from 0 to 10 (`detail`: how many): left out. */
    | 'unreadable-ratings'
    /** The file rates out of 10 (some ratings above 5): each was halved and rounded to 1–5 stars. */
    | 'ratings-out-of-10';
  /** Place key or row number, when it concerns one entry. */
  at?: string;
  detail?: string;
}

/** Lists and other whole-account data of a TrianguLair export, kept for a lossless re-import. */
export interface ExportExtras {
  lists: ExportedList[];
  tagMappings: { personId: string; theirTag: string; myTag: string }[];
}

export interface ExportedList {
  id: string;
  name: string;
  description: string;
  visibility: 'link' | 'public';
  linkKey: string | null;
  kind: 'filter' | 'manual';
  /** The list filter as stored, tag ids being the exported tag keys and places their place ids. */
  filter: ListFilter;
  /** Place ids. */
  items: string[];
  createdAt: number;
  deletedAt: number | null;
}

export interface ParseResult {
  format: SourceFormat;
  places: ImportedPlace[];
  tags: SourceTag[];
  warnings: ParseWarning[];
  /** Present only for a TrianguLair export. */
  extras?: ExportExtras;
}

/** A file as handed over by the picker. */
export interface ImportFile {
  name: string;
  /** Raw bytes (needed for KMZ); text files may be given as `text` instead. */
  bytes?: Uint8Array;
  text?: string;
}
