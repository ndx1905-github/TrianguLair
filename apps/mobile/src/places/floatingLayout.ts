/**
 * The map's floating buttons (locate, list, zones, lists, +) never cover the controls stacked under
 * the filter bar (What's new, banners, notices): when a place sheet or a tall top stack leaves too
 * little room between them, the buttons fold into one row (locate, list, +), then step aside until
 * there is room again. Heights in points, measured on screen; pure, unit-tested.
 */
export type FloatingMode = 'full' | 'row' | 'hidden';

/** Height of the single row (the + button, the tallest of them). */
export const ROW_HEIGHT = 58;
/** Space kept between the top stack and the buttons. */
export const FLOATING_GAP = 8;

export function floatingMode(o: { windowHeight: number; topBottom: number; actionsBottom: number; fullHeight: number }): FloatingMode {
  const room = o.windowHeight - o.actionsBottom - o.topBottom - FLOATING_GAP;
  if (o.fullHeight <= 0 || room >= o.fullHeight) return 'full';
  return room >= ROW_HEIGHT ? 'row' : 'hidden';
}
