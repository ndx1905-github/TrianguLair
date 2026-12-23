/**
 * The public, read-only page of a community map: `https://<app>/v#c.<map link>` (0.9.0-beta.49).
 * The visitor has no account: the page reads the map's feeds anonymously at its contributors' read
 * addresses and opens them with the map key of the link (after the `#`, never sent to a server),
 * like the preview before "Subscribe" (@triangulair/sync `readCommunityByLink`). It shows the map's
 * places with their contributors' reviews (pseudonym and comment) and its recent changes, through
 * the public page's own defensive parser (viewer/publicFile.ts). Nothing is written anywhere.
 *
 * Pure apart from `fetch` (injected), unit-tested.
 */
import { ready } from '@triangulair/crypto';
import { HttpsReadOnlyAdapter, type FetchLike } from '@triangulair/storage';
import { CommunityError, communityReady, communityTagForCategory, communityTagsByUse, readCommunityByLink, type CommunityState, type CommunityTag, type GuestInboxes } from '@triangulair/sync';

import type { GuestPublished } from './guest';
import { parseViewerFile, type ViewerFile } from './publicFile';

/** The page's fragment prefix for a community map (`/v#c.<map link fragment>`). */
export const COMMUNITY_PAGE_PREFIX = 'c.';

export function isCommunityPageFragment(fragment: string | null | undefined): boolean {
  return (fragment ?? '').replace(/^#/, '').startsWith(COMMUNITY_PAGE_PREFIX);
}

/** The map link fragment of a page fragment, or null. */
export function communityOfPageFragment(fragment: string): string | null {
  const f = fragment.replace(/^#/, '');
  if (!f.startsWith(COMMUNITY_PAGE_PREFIX)) return null;
  const rest = f.slice(COMMUNITY_PAGE_PREFIX.length);
  return /^[A-Za-z0-9_-]{1,1024}$/.test(rest) ? rest : null;
}

/** `https://<app>/v#c.<map link>`. */
export function communityPageLink(mapFragment: string, appOrigin: string): string {
  return `${appOrigin.replace(/\/+$/, '')}/v#${COMMUNITY_PAGE_PREFIX}${mapFragment}`;
}

/**
 * Whether a community link fragment is a map link (kind 1), not a join request: its second byte,
 * read from the first base64url characters (no libsodium needed).
 */
export function isMapLinkFragment(fragment: string): boolean {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  if (!/^[A-Za-z0-9_-]{4,1024}$/.test(fragment)) return false;
  const n = (A.indexOf(fragment[0]!) << 18) | (A.indexOf(fragment[1]!) << 12) | (A.indexOf(fragment[2]!) << 6) | A.indexOf(fragment[3]!);
  return ((n >> 16) & 255) === 1 && ((n >> 8) & 255) === 1;
}

export interface CommunityRecent {
  place: string;
  name: string;
  action: string;
  detail?: string;
  /** Accepted from a suggestion without an account: `name` is the visitor's pseudonym. */
  guest?: true;
  at: string;
}

export type CommunityLoad =
  | {
      kind: 'ok';
      id: string;
      uuid: string;
      file: ViewerFile;
      location: string;
      recent: CommunityRecent[];
      guests: GuestInboxes;
      places: { p: string; name: string }[];
      published: GuestPublished[];
      /** The map's categories, most used first, and its tag per OpenStreetMap category. */
      tags: CommunityTag[];
      catTags: Record<string, CommunityTag>;
    }
  | { kind: 'gone' }
  /** A tombstone signed by the creator: "This map has been deleted." (nothing else, no suggestions). */
  | { kind: 'deleted' }
  | { kind: 'badLink' }
  | { kind: 'unreachable' };

/** What the map holds from suggestions without an account: who (pseudonym), which place, where (viewer/guest.ts reconcileKept). */
export function guestPublished(s: CommunityState): GuestPublished[] {
  const out: GuestPublished[] = [];
  for (const [p, entries] of s.history) {
    const pl = s.places.get(p);
    if (!pl) continue;
    for (const e of entries) if (e.guest && !e.ignored && (e.action === 'add' || e.action === 'review')) out.push({ kind: e.action, p, name: e.g ?? e.name, lat: pl.lat, lon: pl.lon });
  }
  return out;
}

/** The merged map as a public file (one list: the map), read by the page's own parser (bounded, cleaned). */
export function communityAsFile(id: string, s: CommunityState): ViewerFile {
  const features = [...s.places.values()].map((pl) => ({
    type: 'Feature',
    id: `${id}/${pl.p}`,
    geometry: pl.geom,
    properties: {
      name: pl.name,
      ...(pl.cat && { category: pl.cat }),
      ...(pl.kind === 'zone' && { kind: 'zone' }),
      ...(pl.tags.length && { tags: pl.tags.map((x) => ({ name: x.name, ...(x.color && { color: x.color }), ...(x.icon && { icon: x.icon }) })) }),
      ...(pl.osm?.startsWith('osm:') && { url: `https://www.openstreetmap.org/${pl.osm.slice(4)}` }),
      list: id,
    },
    // Comments only: no ratings on these pages (0.9.0-beta.49).
    triangulair: {
      reviews: [...pl.reviews]
        .filter((r) => r.comment || r.fav)
        .sort((a, b) => (a.at > b.at ? -1 : 1))
        .map((r) => ({ name: r.name, ...(r.comment && { comment: r.comment }), ...(r.lang && { lang: r.lang }), ...(r.guest && !r.claimedBy && { guest: true }), ...(r.fav && { fav: r.fav }), at: r.at })),
      ...(pl.favs.love + pl.favs.try > 0 && { favs: pl.favs }),
      ...(pl.status && { closure: pl.status }),
      ...(pl.url && { link: pl.url }),
    },
  }));
  const doc = { type: 'FeatureCollection', triangulair: { kind: 'public-lists', lists: [{ id, name: s.name }] }, features };
  return parseViewerFile(JSON.stringify(doc));
}

/** The map's categories (most used first) and, per OpenStreetMap category of its places, the tag they carry most. */
export function mapCategories(s: CommunityState): { tags: CommunityTag[]; catTags: Record<string, CommunityTag> } {
  const places = [...s.places.values()];
  const tags = communityTagsByUse(places).map(({ count: _count, ...t }) => t);
  const catTags: Record<string, CommunityTag> = {};
  for (const cat of new Set(places.map((pl) => pl.cat).filter((c): c is string => !!c))) {
    const t = communityTagForCategory(places, cat);
    if (t) catTags[cat] = t;
  }
  return { tags, catTags };
}

export async function loadCommunity(mapFragment: string, opts: { fetch?: FetchLike } = {}): Promise<CommunityLoad> {
  // This page mounts nothing of the app: libsodium is readied here.
  await ready();
  await communityReady();
  if (!isMapLinkFragment(mapFragment)) return { kind: 'badLink' };
  try {
    const r = await readCommunityByLink(mapFragment, {
      readAdapter: (location) => new HttpsReadOnlyAdapter({ baseUrl: location, ...(opts.fetch && { fetch: opts.fetch }) }),
    });
    return {
      kind: 'ok',
      id: r.id,
      uuid: r.link.uuid,
      file: communityAsFile(r.id, r.state),
      guests: r.state.guests,
      places: [...r.state.places.values()].map((pl) => ({ p: pl.p, name: pl.name })).sort((a, b) => a.name.localeCompare(b.name)),
      published: guestPublished(r.state),
      ...mapCategories(r.state),
      location: r.link.location,
      recent: r.recent.map((e) => ({ place: e.place, name: e.name, action: e.action, ...(e.guest && !e.claimedBy && { guest: true }), ...(e.detail && e.action !== 'review' && { detail: e.detail }), at: e.at })),
    };
  } catch (e) {
    if (e instanceof CommunityError) return e.code === 'gone' ? { kind: 'gone' } : e.code === 'deleted' ? { kind: 'deleted' } : { kind: 'badLink' };
    if (e instanceof Error && /community link/.test(e.message)) return { kind: 'badLink' };
    return { kind: 'unreachable' };
  }
}

/**
 * The author shown with a comment (or a change) on a public page: a visitor's pseudonym marked
 * "(no account)", a contributor's community pseudonym; never an initial or a placeholder: a name
 * of one character (an initial: "N", "N."), or none, shows no author line at all.
 */
export function publicAuthor(r: { name: string; guest?: true }, t: (k: string, v?: Record<string, string | number>) => string): string | null {
  const name = r.name.trim();
  if (r.guest) return name ? t('viewer.guest.by', { name }) : null;
  return [...name.replace(/[.\s]/g, '')].length < 2 ? null : name;
}
