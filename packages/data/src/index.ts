// SPDX-License-Identifier: MPL-2.0
/**
 * @triangulair/data — local data of the TrianguLair app.
 *
 * Storage-agnostic: bring a `SqlDriver` (`@triangulair/data/node` for
 * better-sqlite3, `@triangulair/data/expo` for expo-sqlite).
 */
export * from './types.ts';
export * from './personal.ts';
export type { SqlDriver, SqlValue, SqlParams, Row, RunResult } from './driver/types.ts';
export * from './ids.ts';
export * from './geo.ts';
export * from './text.ts';
export * from './latin.ts';
export * from './lang.ts';
export * from './dedup.ts';
export * from './filter.ts';
export * from './place.ts';
export * from './tagPalette.ts';
export { migrate, detectCapabilities, readCapabilities, rebuildIndexes, SCHEMA_VERSION } from './sqlite/schema.ts';
export type { Capabilities, MigrateOptions } from './sqlite/schema.ts';
export { Repository, parseTheirTags } from './sqlite/repository.ts';
export type {
  PlaceQuery,
  PlaceHit,
  PlaceSort,
  PlaceSource,
  MySaveSummary,
  MapPin,
  ForeignSaveInput,
  ForeignTag,
  SavePlaceSnapshot,
  FriendTagRow,
  OpenRepositoryOptions,
} from './sqlite/repository.ts';
export {
  createDataDoc,
  readTagLabelsAuto,
  loadDataDoc,
  baseDocUpdate,
  clientIdFor,
  healDoc,
  mergeDataDocs,
  DocTx,
  DOC_SCHEMA,
  TRASH_RETENTION_MS,
  TOMBSTONE_RETENTION_MS,
  roots,
  saveEntry,
  saveEntryKeys,
  savePlaceIds,
  hasSave,
  tagIdsOf,
  listIdsOf,
  readTombstones,
  readDeletedAt,
  readSharing,
  LEGACY_RATING,
  readCustomName,
  readCommentLang,
  readCommentTr,
  readCommentTrOutdated,
  readCommentTrAuto,
  updateText,
} from './crdt/doc.ts';
export type { DataDoc, EditContext, SaveInput, SavePatch, TagInput, TagDeletion, TagInheritance, ListInput, ListPatch, MediaInput, DocMedia, MediaUpload, TrashItemRef } from './crdt/doc.ts';
export {
  projectAll,
  projectChanges,
  trackChanges,
  emptyTouched,
  readSave,
  readTags,
  readList,
  readTagMappings,
} from './crdt/project.ts';
export type { Touched, ProjectedSave } from './crdt/project.ts';
export { tryReadPlace, UnreadablePlaceError } from './crdt/doc.ts';
export {
  COMMUNITY_ROOT,
  MAX_COMMUNITY_MAPS,
  MAX_COMMUNITY_KEYS,
  MAX_COMMUNITY_KEY_CHARS,
  MAX_COMMUNITY_VALUE_CHARS,
  isCommunityEntryId,
  type CommunityEntry,
  type CommunityValue,
} from './crdt/community.ts';
export { planWarningRevert, applyWarningRevert, revertWarningMigration, type WarningRevertPlan, type WarningRevertResult, type WarningRevertStore } from './crdt/warningRevert.ts';
export { AUTO_TR_ROOT, MAX_AUTO_TR, readAutoTr, writeAutoTr } from './crdt/autoTr.ts';
export { MAX_TR_SUGGESTIONS, TR_SUGGESTIONS_ROOT, readTrSuggestions, writeTrSuggestions } from './crdt/trSuggestions.ts';
export { ACCOUNT_MARKS_KEEP_MS, ACCOUNT_MARKS_ROOT, ACCOUNT_PREFS_ROOT, MAX_ACCOUNT_MARKS, MAX_ACCOUNT_PREFS, readAccountMarks, readAccountPrefs, writeAccountMarks, writeAccountPrefs, type AccountPref } from './crdt/accountState.ts';
export { CLOSURE_ANSWERS_ROOT, CLOSURE_DECISIONS, MAX_CLOSURE_ANSWERS, asClosureAnswer, isNewerAnswer, readClosureAnswers, writeClosureAnswers, type ClosureAnswer, type ClosureDecision } from './crdt/closureAnswers.ts';
export { applyBulkEdit, type BulkEdit, type BulkResult } from './bulk.ts';
export { DataStore, DOC_FORMAT, PROJECTION_VERSION, snapshotOfUpdates } from './store.ts';
export { reassignOwner, databaseOwner } from './owner.ts';
export type { ReassignOwnerResult } from './owner.ts';
export type { OpenStoreOptions } from './store.ts';
export { simpleStatusOf, statusWith, isTested, type SimpleStatus } from './saveStatus.ts';
