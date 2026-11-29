import { describe, expect, it } from 'vitest';

import { LongPressDetector } from './longPress';

function setup() {
  let now = 0;
  let timers: { at: number; fn: () => void; id: number }[] = [];
  let next = 1;
  const fired: [number, number][] = [];
  const d = new LongPressDetector((x, y) => fired.push([x, y]), {
    now: () => now,
    setTimeout: (fn, ms) => {
      const id = next++;
      timers.push({ at: now + ms, fn, id });
      return id;
    },
    clearTimeout: (h) => {
      timers = timers.filter((t) => t.id !== h);
    },
  });
  const advance = (ms: number) => {
    now += ms;
    const due = timers.filter((t) => t.at <= now);
    timers = timers.filter((t) => t.at > now);
    for (const t of due) t.fn();
  };
  return { d, fired, advance };
}

describe('long press on the web map', () => {
  it('a finger held still for 500 ms is a long press, once', () => {
    const { d, fired, advance } = setup();
    d.down('touch', 100, 200);
    advance(499);
    expect(fired).toEqual([]);
    advance(1);
    expect(fired).toEqual([[100, 200]]);
    // Android also fires contextmenu for the same press: ignored.
    d.contextMenu(100, 200);
    d.up('touch');
    expect(fired).toHaveLength(1);
    // …and the click that ends it is not a tap.
    expect(d.swallowClick()).toBe(true);
    advance(1000);
    expect(d.swallowClick()).toBe(false);
  });

  it('moving, lifting early or a second finger cancels it', () => {
    const { d, fired, advance } = setup();
    d.down('touch', 0, 0);
    d.move(4, 4);
    d.move(12, 0);
    advance(600);
    d.up('touch');
    advance(1000);
    d.down('touch', 0, 0);
    advance(300);
    d.up('touch');
    advance(1000);
    d.down('touch', 0, 0);
    d.move(0, 0, 2);
    advance(600);
    d.down('touch', 0, 0, 2);
    advance(600);
    d.down('mouse', 0, 0);
    d.cancel(); // the map started moving
    advance(600);
    expect(fired).toEqual([]);
  });

  it('the second tap of a double-tap or of a one-finger zoom never becomes a long press', () => {
    const { d, fired, advance } = setup();
    // Tap, then put the finger back down and hold (Apple Maps' one-finger zoom).
    d.down('touch', 50, 50);
    advance(120);
    d.up('touch');
    advance(150);
    d.down('touch', 52, 50);
    advance(600);
    // Android's own long-press menu for that held finger: not a long press either.
    d.contextMenu(52, 50);
    advance(200);
    expect(fired).toEqual([]);
    d.up('touch');
    // Later, a plain hold works again.
    advance(600);
    d.down('touch', 50, 50);
    advance(500);
    expect(fired).toEqual([[50, 50]]);
  });

  it('Android\'s contextmenu for a finger held still fires at once (before the browser cancels the touch)', () => {
    const { d, fired, advance } = setup();
    d.down('touch', 7, 8);
    advance(450);
    d.contextMenu(9, 9);
    d.touchCancel();
    advance(200);
    expect(fired).toEqual([[7, 8]]);
  });

  it('a contextmenu right after a touch comes from it; later, a right click counts', () => {
    const { d, fired, advance } = setup();
    d.down('touch', 0, 0);
    d.move(30, 0);
    d.up('touch');
    advance(100);
    d.contextMenu(30, 0);
    d.down('touch', 0, 0);
    d.touchCancel();
    d.contextMenu(0, 0);
    expect(fired).toEqual([]);
    advance(1000);
    d.contextMenu(5, 5);
    expect(fired).toEqual([[5, 5]]);
  });

  it('mouse: held still, or a right click', () => {
    const { d, fired, advance } = setup();
    d.down('mouse', 10, 10);
    advance(500);
    d.up('mouse');
    advance(1000);
    d.contextMenu(30, 40);
    expect(fired).toEqual([
      [10, 10],
      [30, 40],
    ]);
    // A mouse click does not open the double-tap window (no touch).
    advance(1000);
    d.down('mouse', 0, 0);
    d.up('mouse');
    d.down('mouse', 5, 5);
    advance(500);
    expect(fired).toHaveLength(3);
  });
});
