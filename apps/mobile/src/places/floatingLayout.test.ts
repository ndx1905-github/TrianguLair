import { describe, expect, it } from 'vitest';

import { MIN_BANNER_SLOT, bannerSlotMaxHeight } from './floatingLayout';

describe('the banner slot never pushes the map buttons away', () => {
  it('takes the room left above locate and +', () => {
    // iPhone portrait above the tab bar (844 - 56 - 34 home indicator now in the bar): 754.
    expect(bannerSlotMaxHeight({ screenHeight: 754, slotTop: 110, actionsBottom: 28 })).toBe(754 - 28 - 58 - 8 - 110);
  });

  it('folds away when a place sheet leaves less than one line (the buttons stay)', () => {
    expect(bannerSlotMaxHeight({ screenHeight: 667, slotTop: 110, actionsBottom: 520 })).toBe(0);
    expect(bannerSlotMaxHeight({ screenHeight: 667, slotTop: 110, actionsBottom: 440 })).toBe(667 - 440 - 58 - 8 - 110);
  });

  it('is never negative before the first measure', () => {
    expect(bannerSlotMaxHeight({ screenHeight: 0, slotTop: 0, actionsBottom: 0 })).toBe(MIN_BANNER_SLOT);
  });
});
