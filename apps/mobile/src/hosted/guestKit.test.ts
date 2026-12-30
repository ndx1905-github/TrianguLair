import { describe, expect, it } from 'vitest';

import { GUEST_KIT_STRONG_MS, guestKitLevel, guestKitReminder } from './pending';

describe('hosted guest: recovery kit reminder', () => {
  it('stays until the kit is saved, only for a hosted guest', () => {
    expect(guestKitReminder({ hosted: true, kitPending: true })).toBe(true);
    expect(guestKitReminder({ hosted: true, kitPending: false })).toBe(false);
    expect(guestKitReminder({ hosted: false, kitPending: true })).toBe(false);
  });

  it('after a one-step join: gentle first, strong once there is something to lose or after a few days', () => {
    const now = Date.parse('2026-12-30T12:00:00Z');
    const base = { hosted: true, kitPending: true, oneStepSince: now, myPlaces: 0, now };
    expect(guestKitLevel(base)).toBe('gentle');
    expect(guestKitLevel({ ...base, myPlaces: 1 })).toBe('strong');
    expect(guestKitLevel({ ...base, now: now + GUEST_KIT_STRONG_MS - 1 })).toBe('gentle');
    expect(guestKitLevel({ ...base, now: now + GUEST_KIT_STRONG_MS })).toBe('strong');
    // Saved, or not a guest: nothing.
    expect(guestKitLevel({ ...base, kitPending: false, myPlaces: 5 })).toBe('none');
    expect(guestKitLevel({ ...base, hosted: false })).toBe('none');
    // A guest who saw the kit step and chose « Later »: the map's reminder at once, as before.
    expect(guestKitLevel({ ...base, oneStepSince: null })).toBe('strong');
  });
});
