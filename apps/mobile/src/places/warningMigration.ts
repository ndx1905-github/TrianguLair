/**
 * One-time migration to "⚠ Read before going" (the save's `warning`): the places of mine tagged
 * with a tag named "Lire commentaire" or "Read comment" (any case, any accents) get the flag and
 * lose the tag; a tag no place of mine uses any more then goes to the trash (restorable for 30
 * days, Settings › Trash). One change of my document. Run once per device (`useWarningMigration`);
 * idempotent: on another device the tag is already gone or unused.
 */
import type { DataStore } from '@triangulair/data';

import { foldText } from '../tags/text';

const NAMES = new Set(['lire commentaire', 'lire le commentaire', 'read comment', 'read the comment']);

export function isWarningTagName(name: string): boolean {
  return NAMES.has(foldText(name));
}

export interface WarningMigration {
  /** Places that got the flag. */
  places: number;
  /** Tags moved to the trash (no place uses them any more). */
  trashed: string[];
}

export function migrateWarningTags(store: Pick<DataStore, 'repo' | 'change'>): WarningMigration {
  const tags = store.repo.tags().filter((t) => t.deletedAt === null && isWarningTagName(t.name));
  if (tags.length === 0) return { places: 0, trashed: [] };
  const ids = new Set(tags.map((t) => t.id));
  const saves = store.repo
    .queryPlaces({ source: 'mine', limit: 100_000 })
    .map((h) => store.repo.getMySaveForPlace(h.id))
    .filter((s): s is NonNullable<typeof s> => !!s && s.deletedAt === null);
  const flagged = saves.filter((s) => s.tagIds.some((id) => ids.has(id)));
  const trashed: string[] = [];
  store.change((tx) => {
    for (const s of flagged) {
      tx.updateSave(s.placeId, { warning: true });
      const keep = s.tagIds.filter((id) => !ids.has(id));
      tx.setSaveTags(s.placeId, keep, keep.includes(s.mainTagId ?? '') ? s.mainTagId : (keep[0] ?? null));
    }
    // Every save of mine that had it lost it: the tag is unused now (trashed, restorable).
    for (const t of tags) {
      tx.deleteTag(t.id);
      trashed.push(t.name);
    }
  });
  return { places: flagged.length, trashed };
}
