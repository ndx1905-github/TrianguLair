import { describe, expect, it } from 'vitest';

import { DOUBLE_TAP_MS, TapDeferral } from './tapDeferral';

/** A fake timer: `advance(ms)` runs what is due. */
function fakeTimer() {
  let now = 0;
  let next = 1;
  const jobs = new Map<number, { at: number; fn: () => void }>();
  return {
    timer: {
      setTimeout: (fn: () => void, ms: number) => {
        const id = next++;
        jobs.set(id, { at: now + ms, fn });
        return id;
      },
      clearTimeout: (h: unknown) => void jobs.delete(h as number),
    },
    advance(ms: number) {
      now += ms;
      for (const [id, j] of [...jobs]) {
        if (j.at <= now) {
          jobs.delete(id);
          j.fn();
        }
      }
    },
  };
}

function setup() {
  const t = fakeTimer();
  const taps = new TapDeferral(t.timer);
  const runs: string[] = [];
  /** A press and its click (a tap, a mouse click). */
  const tap = (name: string) => {
    taps.down(true);
    taps.click(() => runs.push(name));
  };
  return { t, taps, runs, tap };
}

describe('TapDeferral (a tap on a zone waits out the double-tap window)', () => {
  it('matches maplibre-gl’s double-tap window', () => {
    expect(DOUBLE_TAP_MS).toBe(500);
  });

  it('a single tap runs once the window has passed, not before', () => {
    const { t, runs, tap } = setup();
    tap('zone');
    t.advance(DOUBLE_TAP_MS - 1);
    expect(runs).toEqual([]);
    t.advance(1);
    expect(runs).toEqual(['zone']);
  });

  it('a double-tap (or a desktop double-click) runs nothing: neither the first click nor the second', () => {
    const { t, runs, tap } = setup();
    tap('first');
    t.advance(150);
    tap('second');
    t.advance(2000);
    expect(runs).toEqual([]);
  });

  it('a one-finger zoom (tap, then the finger back down and slid: no second click) runs nothing; the next tap works', () => {
    const { t, taps, runs, tap } = setup();
    tap('first');
    t.advance(120);
    taps.down(true);
    taps.moved();
    t.advance(2000);
    expect(runs).toEqual([]);
    tap('later');
    t.advance(DOUBLE_TAP_MS);
    expect(runs).toEqual(['later']);
  });

  it('a second finger (pinch, two-finger tap) cancels the waiting tap and its own click', () => {
    const { t, taps, runs, tap } = setup();
    tap('first');
    t.advance(100);
    taps.down(true);
    taps.down(false);
    taps.click(() => runs.push('pinch'));
    t.advance(2000);
    expect(runs).toEqual([]);
  });

  it('a map movement or zoom cancels the waiting tap', () => {
    const { t, taps, runs, tap } = setup();
    tap('first');
    t.advance(100);
    taps.cancel();
    t.advance(2000);
    expect(runs).toEqual([]);
    expect(taps.waiting).toBe(false);
  });

  it('two clicks with no press between them (synthetic events) are a double-click', () => {
    const { t, taps, runs } = setup();
    taps.click(() => runs.push('a'));
    taps.click(() => runs.push('b'));
    t.advance(2000);
    expect(runs).toEqual([]);
  });

  it('two taps further apart than the window are two taps', () => {
    const { t, runs, tap } = setup();
    tap('a');
    t.advance(DOUBLE_TAP_MS + 50);
    tap('b');
    t.advance(DOUBLE_TAP_MS);
    expect(runs).toEqual(['a', 'b']);
  });
});
