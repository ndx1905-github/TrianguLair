import { describe, expect, it } from 'vitest';

import { guestKitReminder } from './pending';

describe('hosted guest: recovery kit reminder', () => {
  it('stays until the kit is saved, only for a hosted guest', () => {
    expect(guestKitReminder({ hosted: true, kitPending: true })).toBe(true);
    expect(guestKitReminder({ hosted: true, kitPending: false })).toBe(false);
    expect(guestKitReminder({ hosted: false, kitPending: true })).toBe(false);
  });
});
