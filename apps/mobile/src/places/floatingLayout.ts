/**
 * The map's controls never disappear (UX audit, E): the search bar at the top, then the banner
 * slot under it (notices, sync, friend requests…), then, at the bottom, locate and "+". The
 * banners stack in a slot capped to the room left above the bottom row: past that the slot
 * scrolls, so a pile of notices can neither push "+" off the screen nor cover it. Heights in
 * points, measured on screen; pure, unit-tested.
 */

/** Height of the bottom row (the + button, the tallest of them). */
export const ROW_HEIGHT = 58;
/** Space kept between the banners and the bottom row. */
export const FLOATING_GAP = 8;
/** Below one banner line of room (a tall place sheet open on a small phone), the slot folds away until there is room again. */
export const MIN_BANNER_SLOT = 48;

/**
 * Max height of the banner slot: from its top (`slotTop`, under the search bar) down to the
 * bottom row's top. `screenHeight` is the map screen's own height (above the tab bar);
 * `actionsBottom` the distance of the bottom row from the screen's bottom.
 */
export function bannerSlotMaxHeight(o: { screenHeight: number; slotTop: number; actionsBottom: number }): number {
  const room = o.screenHeight - o.actionsBottom - ROW_HEIGHT - FLOATING_GAP - o.slotTop;
  if (o.screenHeight <= 0) return MIN_BANNER_SLOT; // not measured yet
  return room >= MIN_BANNER_SLOT ? Math.floor(room) : 0;
}
