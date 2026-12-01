/**
 * "Linked to … (OpenStreetMap). Undo": the last link made from a place card, kept outside the card
 * (the card is remounted for the place my save is on now). Tiny external store.
 */
import { useSyncExternalStore } from 'react';
import type { PlaceRecord } from '@triangulair/data';

export interface LinkedPlace {
  /** My place as it was (a place of its own, not linked to OpenStreetMap). */
  from: PlaceRecord;
  /** The OpenStreetMap place my save is on now. */
  to: string;
  name: string;
  /** Document snapshot immediately after relinking; any intervening edit disables Undo. */
  after: Uint8Array;
}

let current: LinkedPlace | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

/** How long the undo stays offered. */
export const LINK_UNDO_MS = 20_000;

export function setLinked(v: LinkedPlace | null): void {
  current = v;
  if (timer) clearTimeout(timer);
  timer = v ? setTimeout(() => setLinked(null), LINK_UNDO_MS) : null;
  listeners.forEach((l) => l());
}

export function useLinked(): LinkedPlace | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => current,
  );
}
