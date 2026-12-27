import { describe, expect, it } from 'vitest';

import { latestUpdate, shortDay } from './lastUpdate';

const save = (createdAt: number, updatedAt: number, extra: { deletedAt?: number | null; sharing?: 'friends' | 'private' } = {}) => ({
  createdAt,
  updatedAt,
  deletedAt: extra.deletedAt ?? null,
  sharing: extra.sharing ?? ('friends' as const),
});

describe('latestUpdate', () => {
  it('is null when the friend shares no place', () => {
    expect(latestUpdate([])).toBeNull();
    expect(latestUpdate([save(5, 9, { deletedAt: 10 }), save(5, 9, { sharing: 'private' })])).toBeNull();
  });

  it('takes the newest of additions and changes', () => {
    expect(latestUpdate([save(100, 100), save(300, 300), save(200, 200)])).toBe(300);
    // An older place edited (comment, tags) after the newest addition: the edit wins.
    expect(latestUpdate([save(100, 500), save(300, 300)])).toBe(500);
    // Never older than its creation, even with an odd modification time.
    expect(latestUpdate([save(400, 0)])).toBe(400);
  });

  it('ignores deleted saves', () => {
    expect(latestUpdate([save(100, 100), save(900, 900, { deletedAt: 950 })])).toBe(100);
  });
});

describe('shortDay', () => {
  const now = new Date(2026, 11, 27, 12);
  it('omits the year in the current year', () => {
    expect(shortDay(new Date(2026, 11, 24, 18).getTime(), 'en', now)).toBe('Dec 24');
    expect(shortDay(new Date(2026, 11, 24, 18).getTime(), 'fr', now)).toBe('24 déc.');
  });
  it('shows it otherwise', () => {
    expect(shortDay(new Date(2025, 11, 24, 18).getTime(), 'en', now)).toBe('Dec 24, 2025');
    expect(shortDay(new Date(2025, 11, 24, 18).getTime(), 'fr', now)).toBe('24 déc. 2025');
  });
});
