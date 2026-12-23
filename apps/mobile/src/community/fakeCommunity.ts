/**
 * For unit tests only (never imported by the app): a minimal community service with places, my
 * reviews and my links, enough for community/fromMine.ts and community/fromFilter.ts.
 */
import type { CommunityPlace, CommunityTag, MyPlaceLink, NewPlaceInput } from '@triangulair/sync';

/** A minimal community service: places, my reviews, my links. */
export function fakeCommunityService(me = 'me', map = 'community:AAAAAAAAAAAAAAAAAAAAAA') {
  const places = new Map<string, CommunityPlace>();
  const links = new Map<string, MyPlaceLink>();
  const others = new Set<string>();
  let n = 0;
  const svc = {
    places,
    links,
    others,
    view: () => ({ places }) as never,
    addPlace: (_m: string, i: NewPlaceInput) => {
      const p = `local:p${++n}`;
      const [lon, lat] = (i.geometry as unknown as { coordinates: [number, number] }).coordinates;
      places.set(p, { p, name: i.name, geom: i.geometry, cat: i.category ?? null, osm: i.osm ?? null, kind: i.kind ?? 'place', tags: [...(i.tags ?? [])], url: i.url ?? null, status: i.status ?? null, favs: { love: i.review?.fav === 'love' ? 1 : 0, try: i.review?.fav === 'try' ? 1 : 0 }, created: { at: '', by: me }, updated: { at: '', by: me }, reviews: i.review ? [{ member: me, name: 'Me', at: '', ...i.review } as never] : [], lat, lon });
      return p;
    },
    review: (_m: string, p: string, r: { comment?: string }) => {
      const pl = places.get(p)!;
      pl.reviews = [...pl.reviews.filter((x) => x.member !== me), ...(r.comment ? [{ member: me, name: 'Me', at: '', comment: r.comment } as never] : [])];
    },
    setTag: (_m: string, p: string, t: CommunityTag, on: boolean) => {
      const pl = places.get(p)!;
      pl.tags = on ? [...pl.tags.filter((x) => x.name !== t.name), t] : pl.tags.filter((x) => x.name !== t.name);
    },
    editPlace: (_m: string, p: string, patch: { name?: string }) => {
      const pl = places.get(p)!;
      if (patch.name) pl.name = patch.name;
    },
    setLink: (map: string, placeId: string, l: Omit<MyPlaceLink, 'map'> | null) => (l ? links.set(placeId, { map, ...l }) : links.delete(placeId)),
    linksOf: (placeId: string) => (links.has(placeId) ? [links.get(placeId)!] : []),
    withdraw: (_m: string, p: string) => {
      if (others.has(p)) {
        svc.review(map, p, {});
        return 'kept' as const;
      }
      places.delete(p);
      return 'removed' as const;
    },
  };
  return svc;
}

