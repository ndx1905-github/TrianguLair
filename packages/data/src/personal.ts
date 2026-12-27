// SPDX-License-Identifier: MPL-2.0
/**
 * "Personal place" vs "not on OpenStreetMap" (spec "Existence of a place"). Two save fields:
 *
 * - `osmAbsentAt`: not found on / not on OpenStreetMap: never proposed again by the matching;
 * - `personal`: true when I chose "Personal place" (a home, a friend's flat: no OpenStreetMap
 *   linking or re-check, no "I saw it open", no Google link), false when I said it is a public
 *   place; absent: not decided.
 *
 * Before 0.9.0-beta.64 one flag (`osmAbsentAt`) meant both, so a save with `osmAbsentAt` and no
 * `personal` (legacy) stays personal until I decide (Settings › Personal places): never
 * reclassified automatically. Pure, unit-tested.
 */
export interface PersonalFields {
  osmAbsentAt?: number | null;
  personal?: boolean | null;
}

/** Whether a place (or save) is treated as personal: decided, or legacy `osmAbsentAt` alone. */
export function isPersonalPlace(p: PersonalFields): boolean {
  return typeof p.personal === 'boolean' ? p.personal : !!p.osmAbsentAt;
}

/** Marked "not on OpenStreetMap" before the distinction existed, and not decided since. */
export function isLegacyPersonal(p: PersonalFields): boolean {
  return typeof p.personal !== 'boolean' && !!p.osmAbsentAt;
}
