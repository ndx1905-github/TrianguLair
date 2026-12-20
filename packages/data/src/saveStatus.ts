// SPDX-License-Identifier: MPL-2.0
/**
 * The simple status model of the place form (docs/SPEC.md, "Simple and detailed form"): a place
 * of mine is "tested" unless I say otherwise, with two toggles on top, ♥ "Favourite" and "Not
 * tested yet". It is a reading of the stored `status` (`SaveStatus | null`), which does not change,
 * so older versions and friends' apps keep reading and writing the same values:
 *
 * | stored status | ♥ favourite | not tested yet |
 * |---------------|-------------|----------------|
 * | null          | no          | no (tested by default) |
 * | `tried`       | no          | no             |
 * | `to_try`      | no          | yes            |
 * | `favorite`    | yes         | no             |
 *
 * No data is migrated: an existing "to try" is "not tested yet", a favourite is ♥, "tried" and no
 * status are both "tested". The two toggles exclude each other (a favourite has been tested).
 */
import type { SaveStatus } from './types.ts';

export interface SimpleStatus {
  favorite: boolean;
  notTested: boolean;
}

/** The two toggles of a stored status. */
export function simpleStatusOf(status: SaveStatus | null | undefined): SimpleStatus {
  return { favorite: status === 'favorite', notTested: status === 'to_try' };
}

/**
 * The stored status after setting the toggles in `next` (the others keep their value from
 * `current`). Turning one on turns the other off; turning both off keeps an explicit `tried`, and
 * otherwise stores no status (tested by default, nothing new sent to friends).
 */
export function statusWith(current: SaveStatus | null | undefined, next: Partial<SimpleStatus>): SaveStatus | null {
  const cur = simpleStatusOf(current);
  let favorite = next.favorite ?? cur.favorite;
  let notTested = next.notTested ?? cur.notTested;
  if (favorite && notTested) {
    // The toggle just turned on wins (both at once: the favourite).
    if (next.notTested === true && next.favorite !== true) favorite = false;
    else notTested = false;
  }
  if (favorite) return 'favorite';
  if (notTested) return 'to_try';
  return current === 'tried' ? 'tried' : null;
}

/** Is the place "tested" (the default)? */
export function isTested(status: SaveStatus | null | undefined): boolean {
  return status !== 'to_try';
}
