/**
 * The review of my places not linked to OpenStreetMap (review.ts), shared by the screens and the
 * place card: one copy in memory, written to the device on every change. Tiny external store.
 */
import { useSyncExternalStore } from 'react';

import { loadReview, saveReview, type ReviewState } from './review';

let state: ReviewState | null = null;
const listeners = new Set<() => void>();

export function reviewState(): ReviewState {
  if (!state) state = loadReview();
  return state;
}

/** Applies a change (a pure function of review.ts) and keeps it on the device. */
export function updateReview(fn: (s: ReviewState) => ReviewState): ReviewState {
  state = fn(reviewState());
  saveReview(state);
  listeners.forEach((l) => l());
  return state;
}

/** Kept as my own point ("not on OpenStreetMap"): never proposed again. */
export function isKept(placeId: string): boolean {
  return reviewState().kept.includes(placeId);
}

export function useReview(): ReviewState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    reviewState,
    reviewState,
  );
}

/** Tests and a remote wipe: forget the copy in memory. */
export function resetReviewCache(): void {
  state = null;
}
