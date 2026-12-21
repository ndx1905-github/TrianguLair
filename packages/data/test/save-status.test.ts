// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';

import { isTested, simpleStatusOf, statusWith } from '../src/index.ts';

describe('simple status model', () => {
  it('reads every stored status (no migration: older versions write the same values)', () => {
    expect(simpleStatusOf(null)).toEqual({ favorite: false, notTested: false });
    expect(simpleStatusOf(undefined)).toEqual({ favorite: false, notTested: false });
    expect(simpleStatusOf('tried')).toEqual({ favorite: false, notTested: false });
    expect(simpleStatusOf('to_try')).toEqual({ favorite: false, notTested: true });
    expect(simpleStatusOf('favorite')).toEqual({ favorite: true, notTested: false });
    expect(isTested(null)).toBe(true);
    expect(isTested('tried')).toBe(true);
    expect(isTested('favorite')).toBe(true);
    expect(isTested('to_try')).toBe(false);
  });

  it('writes the toggles back as a stored status', () => {
    expect(statusWith(null, { favorite: true })).toBe('favorite');
    expect(statusWith(null, { notTested: true })).toBe('to_try');
    expect(statusWith('favorite', { favorite: false })).toBeNull();
    expect(statusWith('to_try', { notTested: false })).toBeNull();
    // An explicit "tried" stays when nothing else is on.
    expect(statusWith('tried', { favorite: false })).toBe('tried');
    expect(statusWith('tried', { favorite: true })).toBe('favorite');
  });

  it('keeps the two toggles exclusive: the one turned on wins', () => {
    expect(statusWith('to_try', { favorite: true })).toBe('favorite');
    expect(statusWith('favorite', { notTested: true })).toBe('to_try');
    expect(statusWith(null, { favorite: true, notTested: true })).toBe('favorite');
    expect(statusWith('favorite', {})).toBe('favorite');
  });
});
