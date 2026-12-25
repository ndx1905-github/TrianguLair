/**
 * Places on screen and how often each was viewed in this session, for the order of the background
 * translation queue (stock.ts: comments of places on screen first, then the most viewed). In
 * memory only: nothing is stored or sent.
 */
const onScreen = new Map<string, number>();
const viewed = new Map<string, number>();
const listeners = new Set<() => void>();

/** A place's comments are on screen (a card, the comments section); returns the function that ends it. */
export function markVisible(placeId: string): () => void {
  onScreen.set(placeId, (onScreen.get(placeId) ?? 0) + 1);
  viewed.set(placeId, (viewed.get(placeId) ?? 0) + 1);
  for (const l of listeners) l();
  return () => {
    const n = (onScreen.get(placeId) ?? 1) - 1;
    if (n <= 0) onScreen.delete(placeId);
    else onScreen.set(placeId, n);
  };
}

export const visiblePlaces = (): ReadonlySet<string> => new Set(onScreen.keys());
export const placeViews = (): ReadonlyMap<string, number> => viewed;
/** Called when a place comes on screen (the queue looks again sooner). */
export function onVisibleChange(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
