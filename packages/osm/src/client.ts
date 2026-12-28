/**
 * One-call setup of every OSM service client, sharing one HTTP layer (so
 * rate limits, coalescing and the cache are global to the app).
 */
import { ClosureChecker, type ClosureCheckerOptions } from './closure/checker.ts';
import { type Endpoints, resolveEndpoints } from './endpoints.ts';
import type { OsmCache } from './http/cache.ts';
import { type ClientIdentity, HttpClient, type HttpClientOptions, type ServiceId } from './http/client.ts';
import type { RateLimit } from './http/limiter.ts';
import type { PlaceInfo } from './normalize.ts';
import { OsmApiClient } from './osmapi.ts';
import { OverpassClient } from './overpass.ts';
import { CommonsClient } from './photos/commons.ts';
import type { Photo } from './photos/types.ts';
import { NominatimClient, PhotonClient, PlaceSearch, SearchSession, type SearchSessionOptions } from './search.ts';
import type { FetchLike, RequestOptions } from './types.ts';

export interface OsmClientConfig extends ClientIdentity {
  /** Sent to Nominatim as `email=`. */
  contactEmail?: string;
  fetch?: FetchLike;
  platform?: 'native' | 'web';
  /** Persisted cache from the app (SQLite…); in-memory by default. */
  cache?: OsmCache;
  endpoints?: Partial<Endpoints>;
  rateLimits?: Partial<Record<ServiceId, RateLimit>>;
  timeoutMs?: number;
  photonLanguages?: string[];
  /** Set false to never call the OSM editing API (deletions then stay "not found"). */
  confirmDeletions?: boolean;
  closure?: Pick<ClosureCheckerOptions, 'maxDeletionChecks' | 'successorRadius' | 'remapRadius' | 'now'>;
  /** Advanced: extra HttpClient options (clock, retries). */
  http?: Partial<HttpClientOptions>;
}

export interface PlacePhotosOptions extends RequestOptions {
  limit?: number;
  width?: number;
}

export interface OsmClient {
  endpoints: Endpoints;
  http: HttpClient;
  overpass: OverpassClient;
  photon: PhotonClient;
  nominatim: NominatimClient;
  search: PlaceSearch;
  commons: CommonsClient;
  osmApi: OsmApiClient;
  closure: ClosureChecker;
  newSearchSession(opts?: SearchSessionOptions): SearchSession;
  /**
   * Photos that depict the place: only Wikimedia Commons files its OSM tags tie to it
   * (`wikimedia_commons=File:…`, the image of its `wikidata` item). Never street-level imagery.
   */
  placePhotos(place: Pick<PlaceInfo, 'tags'>, opts?: PlacePhotosOptions): Promise<Photo[]>;
}

export function createOsmClient(config: OsmClientConfig): OsmClient {
  const endpoints = resolveEndpoints(config.endpoints);
  const http = new HttpClient({
    identity: { userAgent: config.userAgent, ...(config.referer ? { referer: config.referer } : {}) },
    ...(config.fetch ? { fetch: config.fetch } : {}),
    ...(config.platform ? { platform: config.platform } : {}),
    ...(config.cache ? { cache: config.cache } : {}),
    ...(config.rateLimits ? { rateLimits: config.rateLimits } : {}),
    ...(config.timeoutMs ? { timeoutMs: config.timeoutMs } : {}),
    ...config.http,
  });
  const overpass = new OverpassClient({ http, endpoints: endpoints.overpass });
  const photon = new PhotonClient({ http, baseUrl: endpoints.photon, ...(config.photonLanguages ? { languages: config.photonLanguages } : {}) });
  const nominatim = new NominatimClient({ http, baseUrl: endpoints.nominatim, ...(config.contactEmail ? { email: config.contactEmail } : {}) });
  const search = new PlaceSearch(photon, nominatim);
  const commons = new CommonsClient({ http, commonsApi: endpoints.commonsApi, wikidataApi: endpoints.wikidataApi });
  const osmApi = new OsmApiClient({ http, baseUrl: endpoints.osmApi });
  const closure = new ClosureChecker({
    overpass,
    ...(config.confirmDeletions === false ? {} : { osmApi }),
    ...config.closure,
  });

  return {
    endpoints,
    http,
    overpass,
    photon,
    nominatim,
    search,
    commons,
    osmApi,
    closure,
    newSearchSession: (opts) => new SearchSession(search, opts),
    placePhotos(place, opts = {}) {
      return commons.photosFor(place.tags, { ...opts, limit: opts.limit ?? 5 });
    },
  };
}
