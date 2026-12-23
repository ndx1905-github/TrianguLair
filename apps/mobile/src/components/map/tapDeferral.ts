/**
 * A tap on a zone (or on an empty spot of the map) on the web map waits until it cannot be the
 * first tap of a zoom gesture any more, so that zooming inside a zone does not open the zone.
 *
 * The browser makes a `click` from the first tap of a double-tap zoom, of a one-finger zoom (tap,
 * then the finger back down, held and slid: maplibre-gl's tap-drag zoom) and from the first click
 * of a desktop double-click. The pinch was already safe (no click comes from two fingers); the first
 * tap of these gestures was not. So the click's action is held for `windowMs` (maplibre-gl's own
 * double-tap window, 500 ms between the two taps) and dropped if, meanwhile:
 *
 * - a new press starts (the second tap of a double-tap, the finger of a one-finger zoom, the
 *   second click of a double-click); the click made by that second press is dropped too;
 * - a second finger comes down (a pinch, a two-finger tap that zooms out);
 * - the map starts moving or zooming (`cancel`).
 *
 * My pins are buttons above the canvas and keep their immediate tap. Pure logic with an injected
 * timer, unit-tested (tapDeferral.test.ts).
 */
export interface TapTimer {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** maplibre-gl's TapRecognizer: two taps closer than this (ms) are a double-tap. */
export const DOUBLE_TAP_MS = 500;

export class TapDeferral {
  private pending: unknown = null;
  /** The press going on is part of a gesture: the click it makes is not a tap. */
  private gesture = false;

  constructor(
    private readonly timer: TapTimer,
    private readonly windowMs = DOUBLE_TAP_MS,
  ) {}

  /** A pointer goes down; `primary` false for a second finger. */
  down(primary = true): void {
    if (!primary) {
      this.gesture = true;
      this.cancel();
      return;
    }
    this.gesture = this.pending !== null;
    this.cancel();
  }

  /** A click on the map: `run` once the double-tap window has passed, unless a gesture starts. */
  click(run: () => void): void {
    if (this.gesture) {
      this.gesture = false;
      return;
    }
    if (this.pending !== null) {
      // A second click with no press seen (synthetic events): a double-click.
      this.cancel();
      return;
    }
    this.pending = this.timer.setTimeout(() => {
      this.pending = null;
      run();
    }, this.windowMs);
  }

  /** The map starts moving or zooming: the waiting tap is not one, nor is the press's own click. */
  cancel(): void {
    if (this.pending !== null) {
      this.timer.clearTimeout(this.pending);
      this.pending = null;
    }
  }

  /** The map moved because of the press going on (pan, pinch, one-finger zoom). */
  moved(): void {
    this.cancel();
    this.gesture = true;
  }

  /** Whether a tap is waiting. */
  get waiting(): boolean {
    return this.pending !== null;
  }
}
