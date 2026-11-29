/**
 * Long press on the web map. maplibre-gl has no long-press event, so this tracks the pointer:
 *
 * - touch: one finger held `holdMs` (500 ms) without moving more than `moveTolerancePx`;
 *   a second finger, a move, a lift or a map gesture cancels it. A touch that starts soon after
 *   a tap (`afterTapMs`, maplibre-gl's own double-tap window) is the second tap of a double-tap or
 *   of a one-finger zoom (tap, then hold and slide): it never becomes a long press.
 * - mouse: the main button held the same way; a right click (`contextmenu`) too.
 *
 * A touch held on Android also fires `contextmenu`, at about the same time as the timer: it counts
 * only for a finger that is still a candidate (so holding the second tap of a one-finger zoom before
 * sliding never adds a place), and is ignored just after a touch. One press is reported once, and the click
 * that ends it is to be swallowed (`swallowClick`), so that it does not count as a tap as well.
 * Pure logic with an injected clock and timer, unit-tested.
 */
export interface LongPressOptions {
  holdMs?: number;
  moveTolerancePx?: number;
  afterTapMs?: number;
  /** Two reports closer than this are one press. */
  dedupeMs?: number;
}

export interface LongPressClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export type PointerKind = 'touch' | 'mouse';

/** A `contextmenu` this soon after a touch ends comes from that touch. */
const TOUCH_MENU_GRACE_MS = 400;

const DEFAULTS = { holdMs: 500, moveTolerancePx: 10, afterTapMs: 500, dedupeMs: 800 };

export class LongPressDetector {
  private readonly o: typeof DEFAULTS;
  private timer: unknown = null;
  private start: { x: number; y: number } | null = null;
  private lastTapEnd = -Infinity;
  private lastFired = -Infinity;
  private touching = false;
  private lastTouchUp = -Infinity;

  constructor(
    private readonly onLongPress: (x: number, y: number) => void,
    private readonly clock: LongPressClock,
    opts: LongPressOptions = {},
  ) {
    this.o = { ...DEFAULTS, ...opts };
  }

  /** A finger or the main mouse button goes down at (x, y); `pointers` = fingers on the screen. */
  down(kind: PointerKind, x: number, y: number, pointers = 1): void {
    this.cancel();
    if (kind === 'touch') this.touching = true;
    if (pointers !== 1) return;
    // The second tap of a double-tap, or a one-finger zoom (tap, then hold and slide).
    if (kind === 'touch' && this.clock.now() - this.lastTapEnd < this.o.afterTapMs) return;
    this.start = { x, y };
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      this.start = null;
      this.fire(x, y);
    }, this.o.holdMs);
  }

  move(x: number, y: number, pointers = 1): void {
    if (!this.start) return;
    if (pointers !== 1 || Math.hypot(x - this.start.x, y - this.start.y) > this.o.moveTolerancePx) this.cancel();
  }

  /** The finger or button is lifted. A short touch counts as a tap (see `down`). */
  up(kind: PointerKind): void {
    const wasPending = this.start !== null;
    this.cancel();
    if (kind !== 'touch') return;
    const t = this.clock.now();
    if (wasPending) this.lastTapEnd = t;
    // `pointers` left on the screen are not tracked: any lift ends the touch.
    this.touching = false;
    this.lastTouchUp = t;
  }

  /**
   * A right click, or the browser's own long-press menu. During a touch it only counts for a finger
   * that is a long-press candidate (held still, not the second tap of a zoom): then it fires now,
   * before the browser may cancel the touch. Otherwise, during or just after a touch, it is ignored.
   */
  contextMenu(x: number, y: number): void {
    if (this.touching) {
      const at = this.start;
      if (!at) return;
      this.cancel();
      this.fire(at.x, at.y);
      return;
    }
    if (this.clock.now() - this.lastTouchUp < TOUCH_MENU_GRACE_MS) return;
    this.cancel();
    this.fire(x, y);
  }

  /** The touch was interrupted by the system. */
  touchCancel(): void {
    this.cancel();
    this.touching = false;
    this.lastTouchUp = this.clock.now();
  }

  /** A map gesture (pan, zoom) started, or the pointer left. */
  cancel(): void {
    if (this.timer !== null) this.clock.clearTimeout(this.timer);
    this.timer = null;
    this.start = null;
  }

  /** Whether the click that follows a long press should be ignored. */
  swallowClick(): boolean {
    return this.clock.now() - this.lastFired < this.o.dedupeMs;
  }

  private fire(x: number, y: number): void {
    const t = this.clock.now();
    if (t - this.lastFired < this.o.dedupeMs) return;
    this.lastFired = t;
    this.onLongPress(x, y);
  }
}
