// SPDX-License-Identifier: MPL-2.0
/**
 * @triangulair/sync — publishing and reading packs (T-204). Pure JavaScript
 * (no WebAssembly): libsodium (crypto), Yjs (data), fflate (compression).
 * Call `ready()` from @triangulair/crypto once before use.
 */
export { SyncEngine, type SyncEngineOptions, type SyncReport, type WipeHooks } from './engine.ts';
export { OwnSync, VAULT_PATH, keyPath, type OwnSyncOptions, type PublishReport, type PullResult, type PreviousVaultKey, type SpaceUsed, type SpaceKind } from './own.ts';
export { FriendReader, READ_MAJORS, type ReaderOptions, type FriendTarget, type FriendReport, type WhatsNew, type ChangedItem } from './reader.ts';
export { SyncScheduler, type SchedulerOptions, type SyncStatus, type SyncReason, type Timers, type RunOptions } from './scheduler.ts';
export { ContactBook, mergeBooks, laterAnchor, listsSeenBy, OWN_ANCHOR_STEP, MAX_FOLLOWED_LISTS, FOLLOWED_REMOVED_KEEP_MS, TooManyFollowedListsError, type Contact, type ContactPolicy, type SharePolicy, type FollowedListEntry, type PublishPrefs, type PersonalLinkEntry, type PersonalLinkInfo, type DropRecord } from './contacts.ts';
export {
  MAX_REQUEST_NAME,
  friendRequestKey,
  friendRequestsOf,
  inviteDropsOf,
  withFriendRequest,
  withInviteDrop,
  type FriendRequestEntry,
  type InviteDropEntry,
} from './contacts.ts';
export {
  INVITES_DIR,
  MAX_DROPPED_RESPONSE_BYTES,
  InviteDropError,
  clearInviteDrop,
  dropInviteFile,
  inviteDropPath,
  inviteInboxPrefix,
  openInviteAnswer,
  openInviteDrop,
  readInviteInbox,
  sealInviteAnswer,
  sealInviteDrop,
  type DroppedAnswer,
} from './invite-inbox.ts';
export {
  DEVICES_KEY,
  VALUES_KEY,
  MAX_DEVICE_NAME,
  MAX_DEVICES,
  MAX_SKEW_MS,
  cleanName,
  devicesOf,
  valueOf,
  mergeDeviceParts,
  type DeviceEntry,
  type EntrySigner,
  type TrustContext,
} from './devices.ts';
export { ListReader, ListGoneError, previewPersonalLink, type ListGone, type ListPreview, type ListReport, type ListMeta, type FollowedListInfo, type ListReaderOptions } from './followed.ts';
export {
  encodeListLink,
  decodeListLink,
  listLinkFragment,
  parseListLinkFragment,
  followIdOf,
  isFollowId,
  listsReady,
  listKeyPair,
  newListKey,
  listSecretOf,
  listsCollection,
  parseLists,
  parsePublicList,
  parsePublicManifest,
  publicListsUrl,
  umapUrl,
  umapCanReach,
  isListId,
  isTombstone,
  ListLinkError,
  UMAP_INSTANCE,
  LIST_LINK_VERSION,
  LISTS_VERSION,
  LIST_TOMBSTONE_MS,
  LIST_PACK_CAPACITY,
  type ListLink,
  type ListDef,
  type ListTombstone,
  type ListEntry,
} from './lists.ts';
export { desiredListPacks, type DesiredListPack } from './list-packs.ts';
export {
  MAX_TR_SUGGESTIONS_PER_FRIEND,
  TR_SUGGESTION_TTL_MS,
  decodeTrSuggestion,
  desiredSuggestionPacks,
  encodeTrSuggestion,
  parseTrSuggestionKey,
  readSuggestionsMember,
  suggestionsBody,
  trSuggestionKey,
  type TrSuggestion,
} from './tr-suggestions.ts';
export {
  PERSONAL_PREFIX,
  MAX_PERSONAL_LINKS,
  MAX_LINK_NAME,
  MAX_SUGGESTION_BYTES,
  MAX_SEALED_BYTES,
  DROP_MAX_BYTES,
  MAX_INBOX_FILES,
  INBOX_DIR,
  SuggestionError,
  checkDrop,
  checkSuggestion,
  decodePersonalLink,
  encodePersonalLink,
  inboxKeyPair,
  inboxPrefix,
  isInboxFile,
  isLinkId,
  isPersonalFragment,
  newInboxFile,
  newLinkId,
  newPersonalSecret,
  openSuggestion,
  parsePersonalLinkFragment,
  parseSuggestionLinkFragment,
  personalLinkFragment,
  personalRecipient,
  readLinkOf,
  s3DropFields,
  s3DropPolicy,
  sealSuggestion,
  signS3Drop,
  suggestionLinkFragment,
  type DropTarget,
  type PersonalLink,
  type Suggestion,
} from './personal-links.ts';
export { readSuggestions, dropSuggestion, storeSuggestion, clearInbox, type ReceivedSuggestion } from './inbox.ts';
export { DEFAULT_LIMITS, resolveLimits, type SyncLimits } from './limits.ts';
export { ByteBudget, LimitError, Semaphore } from './util.ts';
export { computeAudiences, friendsAudience, audienceOf, fingerprint, type Audience } from './audience.ts';
export { checkTranslateShare, TRANSLATE_TOKEN_RE, type TranslateShare } from './translate-share.ts';
export { planPacks, type ExistingPack, type DesiredItem, type PackPlan, type PackWrite, type PlanOptions } from './planner.ts';
export {
  featureFor,
  dayOf,
  featureHash,
  parsePlaces,
  parsePlacesPack,
  placesCollection,
  readOwnItems,
  toForeignSave,
  PLACES_VERSION,
  PLACES_MINOR,
  MAX_FEATURES_PER_PACK,
  COLOR_RE,
  ICON_RE,
  type PlaceFeature,
  type OwnItem,
  type TagOut,
} from './features.ts';
export { encodePayload, decodePayload, inflateBounded, PAYLOAD_VERSION, MAX_PAYLOAD_BYTES, PAYLOAD_LIMITS, PAYLOAD_PAD_FLOOR, type PayloadKind } from './payload.ts';
export { looksLikeHome, itemLooksLikeHome, heldPublicPlaces, RESIDENTIAL_CATEGORIES, type HomeLikeSubject } from './home.ts';
export { buildPublicFiles, publicFilesOf, publicListPath, publicListUrl, ODBL_ATTRIBUTION, ODBL_URL, PUBLIC_LISTS_NAME, PUBLIC_MANIFEST_VERSION, type PublicFiles } from './public-lists.ts';
export { MemoryStateStore, SqliteStateStore, type SyncStateStore } from './state.ts';
export {
  PHOTO_TYPES,
  MAX_PHOTOS_PER_PLACE,
  MAX_PHOTO_SIDE,
  MAX_THUMB_SIDE,
  MAX_PHOTO_BYTES,
  MAX_THUMB_BYTES,
  checkImage,
  PHOTO_SIDE,
  THUMB_SIDE,
  mediaPath,
  newPhotoKey,
  photoKeyPair,
  imageHash,
  sealPhoto,
  openPhoto,
  checkPhotoRefs,
  isPhotoType,
  type PhotoRef,
  type PhotoType,
} from './photos.ts';
export { Photos, PhotoError, DEFAULT_FRIENDS_CACHE_BYTES, type PhotoInput, type PhotoImage, type PhotoItem, type PhotoState, type PhotosOptions } from './photo-service.ts';
export { MemoryMediaCache, SqliteMediaCache, friendCacheId, type MediaCache, type BlobMeta, type BlobKind, type CacheUsage } from './media-cache.ts';
export { sniffImage, imageMetadata, stripImageMetadata, jpegOrientationSegment, ImageFormatError, type ImageFormat, type MetadataKind } from './image-meta.ts';
export type { PhotosReport } from './own.ts';
export {
  classifyError,
  PayloadError,
  DeviceRevokedError,
  NeedsKeyError,
  TooManyRecipientsError,
  MassDeletionError,
  type SyncProblem,
  type SyncProblemKind,
} from './errors.ts';
export {
  Communities,
  CommunityError,
  type CommunityInfo,
  type CommunityPreview,
  type CommunityReport,
  type DesiredCommunityPack,
  type MyRole,
  type NewPlaceInput,
  type PlacePatch,
  type CommunitiesOptions,
  type MyPlaceLink,
  readCommunityByLink,
  recentChanges,
} from './community/service.ts';
export {
  mergeCommunity,
  findCommunityDuplicate,
  COMMUNITY_DUPLICATE_RADIUS_M,
  COMMUNITY_DUPLICATE_SIMILARITY,
  type CommunityState,
  type CommunityMember,
  type CommunityPlace,
  type CommunityReview,
  type HistoryEntry,
  type HistoryAction,
  type IgnoredBecause,
  type MemberRole,
  type MergeInput,
  type DuplicateCandidate,
} from './community/merge.ts';
export {
  feedBody,
  parseFeed,
  COMMUNITY_VERSION,
  MAX_FEED_OPS,
  MAX_PSEUDONYM_CHARS,
  MAX_MAP_NAME_CHARS,
  MAX_COMMUNITY_COMMENT_CHARS,
  type CommunityFeed,
  type CommunityOp,
  type CommunityTag,
  type AdminDoc,
  type MemberRef,
  type RevertRule,
  type Exclusion,
} from './community/feed.ts';
export {
  encodeCommunityLink,
  decodeCommunityLink,
  communityLinkFragment,
  parseCommunityFragment,
  communityIdOf,
  isCommunityId,
  communityMemberOwner,
  communityOfOwner,
  isCommunityMemberOwner,
  joinProof,
  checkJoinProof,
  CommunityLinkError,
  communityReady,
  type CommunityLink,
  type JoinRequest,
} from './community/link.ts';
