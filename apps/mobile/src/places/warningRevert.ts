/**
 * Undoing the one-time "Lire commentaire" → "⚠ Read before going" migration of 0.9.0-beta.46,
 * which was not wanted (the flag stays an option of the form, never set by itself). The places it
 * changed are found from my document's history (packages/data crdt/warningRevert.ts): the tag comes
 * back from the trash, it is set again on exactly the places that had it, and the flag is cleared
 * where the migration set it (a flag set again by hand since stays). Once per migration, on any of
 * my devices: a marker on the tag syncs with it, and two devices doing it at once merge cleanly.
 */
import { revertWarningMigration, type WarningRevertResult } from '@triangulair/data';

import { foldText } from '../tags/text';

const NAMES = new Set(['lire commentaire', 'lire le commentaire', 'read comment', 'read the comment']);

/** The tag names the migration took (any case, any accents). */
export function isWarningTagName(name: string): boolean {
  return NAMES.has(foldText(name));
}

/** 0.9.0-beta.46 was released on 23 December 2026: an unused tag trashed before is not the migration's. */
export const MIGRATION_SINCE = Date.UTC(2026, 11, 22);

/** Runs the revert if there is anything to undo; null when nothing was written. */
export function runWarningRevert(store: Parameters<typeof revertWarningMigration>[0], now = Date.now()): WarningRevertResult | null {
  return revertWarningMigration(store, isWarningTagName, MIGRATION_SINCE, now);
}
