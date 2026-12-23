/**
 * The simple place form (the default) and the detailed one (Settings › My places, "Detailed
 * form"; docs/SPEC.md "Simple and detailed form").
 *
 * Simple: name, tags, comment, ♥ "Favourite", "⚠ Read first", "Not tested yet", sharing and "Add a photo" are
 * always there; the star rating, price level, status, comment visibility, lists and community
 * maps only when they hold something. "More details" on a card shows them all for that place;
 * the detailed form shows them all everywhere. Pure rules here; the setting is per device.
 */
import { useSyncExternalStore } from 'react';
import type { CommentVisibility, PriceLevel, Rating, SaveStatus } from '@triangulair/data';

import { getSetting, setSetting } from '../data/deviceSettings';

export const DETAILED_FORM_KEY = 'form-detailed';

/** Fields that the simple form hides while they are empty. */
export type OptionalField = 'rating' | 'price' | 'status' | 'commentVisibility' | 'lists' | 'community';

export interface OptionalValues {
  rating?: Rating | null;
  priceLevel: PriceLevel | null;
  status: SaveStatus | null;
  commentVisibility: CommentVisibility;
  /** Is the place in at least one list? (unknown: false) */
  inLists?: boolean;
  /** Is the place in at least one community map? (unknown: false) */
  inCommunity?: boolean;
}

/** The switches under the comment (above the tags), in this order (simple and detailed form alike). */
export type QuickToggle = 'favorite' | 'warning' | 'notTested';

/**
 * "Not tested yet", "⚠ Read first" ("Read before going": the comment is a warning) and ♥
 * "Favourite", one group; the warning only where it is offered (my places, not zones).
 */
export function quickToggles(opts: { warning: boolean }): QuickToggle[] {
  return opts.warning ? ['notTested', 'warning', 'favorite'] : ['notTested', 'favorite'];
}

/** The comment visibility a new save gets (docs/SPEC.md): not worth showing in the simple form. */
export const DEFAULT_COMMENT_VISIBILITY: CommentVisibility = 'friends';

/**
 * Which optional fields show: all of them in the detailed form or after "More details", else
 * only those filled. "Status" beyond the two toggles is only an explicit "tried" (the default
 * reading) — nothing to show — so it shows in the detailed form only.
 */
export function visibleOptionalFields(v: OptionalValues, opts: { detailed: boolean; expanded: boolean }): Set<OptionalField> {
  const all: OptionalField[] = ['rating', 'price', 'status', 'commentVisibility', 'lists', 'community'];
  if (opts.detailed || opts.expanded) return new Set(all);
  const out = new Set<OptionalField>();
  if (v.rating != null) out.add('rating');
  if (v.priceLevel != null) out.add('price');
  if (v.commentVisibility !== DEFAULT_COMMENT_VISIBILITY) out.add('commentVisibility');
  if (v.inLists) out.add('lists');
  if (v.inCommunity) out.add('community');
  return out;
}

/** Does "More details" have anything to reveal? */
export function hasHiddenFields(v: OptionalValues, opts: { detailed: boolean; expanded: boolean }): boolean {
  return !opts.detailed && !opts.expanded && visibleOptionalFields(v, opts).size < 6;
}

const listeners = new Set<() => void>();

export function isDetailedForm(): boolean {
  return getSetting(DETAILED_FORM_KEY) === '1';
}

export function setDetailedForm(on: boolean): void {
  setSetting(DETAILED_FORM_KEY, on ? '1' : '0');
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The setting, updated when it changes. */
export function useDetailedForm(): boolean {
  return useSyncExternalStore(subscribe, isDetailedForm, isDetailedForm);
}
