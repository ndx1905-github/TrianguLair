import { describe, expect, it } from 'vitest';

import { floatingMode } from './floatingLayout';

describe('floating map buttons never cover the top stack', () => {
  it('full when there is room, one row when tight, hidden when a sheet leaves no room', () => {
    // iPhone portrait, no sheet: plenty of room.
    expect(floatingMode({ windowHeight: 844, topBottom: 590, actionsBottom: 62, fullHeight: 102 })).toBe('full');
    // A place sheet open on a small phone: the column would reach What's new.
    expect(floatingMode({ windowHeight: 667, topBottom: 170, actionsBottom: 410, fullHeight: 102 })).toBe('row');
    expect(floatingMode({ windowHeight: 667, topBottom: 170, actionsBottom: 460, fullHeight: 102 })).toBe('hidden');
    // Not measured yet: as before.
    expect(floatingMode({ windowHeight: 667, topBottom: 0, actionsBottom: 62, fullHeight: 0 })).toBe('full');
  });
});
