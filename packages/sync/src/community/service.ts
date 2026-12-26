// SPDX-License-Identifier: MPL-2.0
/**
 * Community maps (spec "Community maps"): creating, subscribing, contributing, moderating,
 * reading and showing. The design in one paragraph:
 *
 * A map has a random uuid and a symmetric-in-effect **map key** (an X25519 key pair whose secret
 * travels after `#` in the map link, link.ts). Every participant writes **their own feed**
 * (feed.ts: their operations, signed by their identity through their signed index) to **their own
 * storage**, sealed to the map key only; nobody ever writes to someone else's storage. The
 * creator's feed is the **manifest**: name, map keys, moderators, admitted contributors, exclusions,
 * revert rules. Readers read the creator's feed at the address of the link, then the moderators'
 * and the admitted contributors' feeds at the addresses the manifest gives (each checked against
 * an index signed for that contributor's key at that address), and merge them deterministically,
 * applying the moderation (merge.ts). A new contributor asks to join with a **join request** (a
 * link they send to the creator or a moderator, like an invitation's return link); the creator's
 * or moderator's app admits them at once when the request was made with the current map key (open
 * community). "New invitation link" draws a new map key: the next feeds are sealed to it only;
 * admitted contributors get it through the creator's feed, which is also sealed to each
 * contributor's own per-map key; a request made with the old link is refused.
 *
 * What readers see goes to the local cache as foreign saves: one per place owned by the map
 * (`community:…`: name, position, tags, OSM link), and one per review owned by its author
 * (`community:…~…`: their comment, under their pseudonym), so community places show exactly like
 * friends' places (same card, same filters, "Add to my places").
 */
import {
  DecryptionError,
  StorageMovedError,
  formatKey,
  fromB64Url,
  generateX25519KeyPair,
  indexAnchor,
  openPack,
  packHash,
  toB64Url,
  verifyIndex,
  type IndexAnchor,
  type KeyPair,
  type SignedIndex,
} from '@triangulair/crypto';
import { normalizeLangTag, saveIdFor, type DataStore, type PlaceGeometry } from '@triangulair/data';
import { NotFound, TooLarge, fetchHighestIndex, indexPath, type StorageAdapter } from '@triangulair/storage';
import { audienceOf, type Audience } from '../audience.ts';
import { classifyError, type SyncProblem } from '../errors.ts';
import { parseFeatureArray, toForeignSave, type PlaceFeature } from '../features.ts';
import { resolveLimits, type SyncLimits } from '../limits.ts';
import { decodePayload } from '../payload.ts';
import { READ_MAJORS, prunePlaces } from '../reader.ts';
import type { SyncStateStore } from '../state.ts';
import { ByteBudget, LimitError, Semaphore, mapLimit, randomLogicalId } from '../util.ts';
import type { DropTarget, Suggestion } from '../personal-links.ts';
import { admissionHash, guestClaimKey, newAdmissionTicket, signGuestClaim } from './guest.ts';
import { feedBody, parseFeed, checkGeometry, cleanLine, cleanText, MAX_COMMUNITY_COMMENT_CHARS, MAX_FEED_OPS, MAX_GUEST_CLAIMS, MAX_GUEST_DONE, MAX_MAP_NAME_CHARS, MAX_PSEUDONYM_CHARS, communityUrl, reviewSrc, type CommunityFav, type CommunityFeed, type CommunityOp, type CommunityStatus, type CommunityTag } from './feed.ts';
import { guestTags, type GuestDetails } from './guest.ts';
import {
  checkJoinProof,
  communityIdOf,
  communityLinkFragment,
  communityMemberOwner,
  communityOfOwner,
  communityReady,
  joinProof,
  mapKeyPair,
  parseCommunityFragment,
  type CommunityLink,
  type JoinRequest,
} from './link.ts';
import { localFeed, openingKeys, publishesFeed, readLocal, type LocalCommunity } from './local.ts';
import { communityTagsByUse, findCommunityDuplicate, mergeCommunity, type CommunityPlace, type CommunityState, type DuplicateCandidate, type HistoryEntry, type MemberRole } from './merge.ts';

/** An admission ticket waits this long for its join request. */
export const TICKET_KEEP_MS = 30 * 86400_000;

/** My role in a map: as in merge.ts, or a plain subscriber (no feed). */
export type MyRole = MemberRole | 'subscriber';

export interface CommunityInfo {
  id: string;
  name: string;
  creator: string;
  role: MyRole;
  pseudo: string | null;
  hidden: boolean;
  places: number;
  members: number;
  /** "The link no longer works": no feed of the creator opens with the keys I have (a new link was made). */
  gone: boolean;
  lastSuccess: number | null;
  lastError: number | null;
}

export interface CommunityPreview {
  id: string;
  name: string;
  creator: string;
  places: number;
  members: number;
  /** Already in my document (subscribed, hidden or not). */
  known: boolean;
}

export interface CommunityReport {
  id: string;
  /** `deleted`: a tombstone signed by the creator was read; the map left my app (`name`: its name). */
  status: 'unchanged' | 'updated' | 'gone' | 'deleted' | 'error';
  name?: string;
  /** Members whose feed could not be read this time (their last copy is kept). */
  failed: string[];
  problem?: SyncProblem;
}

export interface DesiredCommunityPack {
  map: string;
  audience: Audience;
  body: Uint8Array;
  /** Hash of the body (with the audience fingerprint, what makes a listed pack reusable). */
  h: string;
}

export interface NewPlaceInput {
  name: string;
  geometry: PlaceGeometry;
  category?: string | null;
  osm?: string | null;
  kind?: 'place' | 'zone';
  tags?: CommunityTag[];
  /** A link to the place (website, Google Maps, OpenStreetMap…). */
  url?: string | null;
  /** Temporarily closed or closed for good. */
  status?: CommunityStatus | null;
  /** My review: a comment and / or my opinion (coup de cœur / to test). */
  review?: ReviewInput;
}

export interface ReviewInput {
  comment?: string;
  lang?: string | null;
  fav?: CommunityFav | null;
  /** My versions of the comment in other languages (minor 4), and those made automatically. */
  tr?: Record<string, string>;
  tra?: string[];
}

/** One of my reviews with a comment, in a map I can write to (the background translation reads them). */
export interface MyCommunityReview {
  map: string;
  p: string;
  comment: string;
  lang: string | null;
  fav: CommunityFav | null;
  tr: Record<string, string>;
  tra: string[];
  at: string;
}

export interface PlacePatch {
  name?: string;
  geometry?: PlaceGeometry;
  category?: string | null;
  osm?: string | null;
  url?: string | null;
  status?: CommunityStatus | null;
}

/** One of my own places, also in a community map (`Communities.linksOf`). */
export interface MyPlaceLink {
  map: string;
  /** The place of the map. */
  p: string;
  via: 'added' | 'review';
  at: string;
  tags: string[];
  /** The review I pushed last (its comment), to tell an edit made in the map. */
  review?: { comment?: string };
}

const LINK_PREFIX = 'ln:';

function parseLink(map: string, v: string): MyPlaceLink | null {
  try {
    const o = JSON.parse(v) as Record<string, unknown>;
    if (typeof o.p !== 'string' || !o.p || (o.via !== 'added' && o.via !== 'review') || typeof o.at !== 'string') return null;
    const tags = Array.isArray(o.tags) ? o.tags.filter((x): x is string => typeof x === 'string') : [];
    const r = o.review as Record<string, unknown> | undefined;
    const review = r && typeof r === 'object' ? { ...(typeof r.comment === 'string' && r.comment && { comment: r.comment }) } : undefined;
    return { map, p: o.p, via: o.via, at: o.at, tags, ...(review && { review }) };
  } catch {
    return null;
  }
}

export class CommunityError extends Error {
  constructor(
    readonly code: 'unknown-map' | 'no-storage' | 'not-allowed' | 'bad-request' | 'old-link' | 'no-place' | 'gone' | 'deleted' | 'self',
    msg: string,
  ) {
    super(msg);
    this.name = 'CommunityError';
  }
}

interface PackSeen {
  notFor?: true;
  feed?: CommunityFeed;
}

interface MemberReadState {
  location: string;
  etag: string | null;
  path: string;
  hash: string | null;
  checkedAt: number;
  anchor: IndexAnchor | null;
  /** Fingerprint of the keys the packs were tried with (new keys: try the unopened packs again). */
  keysFp: string;
  packs: Record<string, PackSeen>;
  feed: CommunityFeed | null;
}

interface MapReadState {
  members: Record<string, MemberReadState>;
  /** saveId → feature hash (what is in my cache). */
  items: Record<string, string>;
  /** projected place id → community place id. */
  proj: Record<string, string>;
  /** Projected place ids of the places I added while nobody admitted me yet (only my app shows them). */
  pending?: string[];
  gone: boolean;
  lastSuccess: number | null;
  lastError: number | null;
}

export interface CommunitiesOptions {
  store: DataStore;
  state: SyncStateStore;
  readAdapter: (location: string) => StorageAdapter;
  /** My owner key. */
  me: () => string;
  /** My certified read address when I can publish (a storage is set up), else null. */
  myLocation: () => string | null;
  concurrency?: number;
  fullCheckMs?: number;
  now?: () => Date;
  limits?: Partial<SyncLimits>;
  newId?: () => string;
}

const iso = (ms: number) => new Date(ms).toISOString();
const stateKey = (id: string) => `community:${id}`;

export class Communities {
  readonly limits: SyncLimits;
  private readonly slots: Semaphore;
  constructor(private readonly o: CommunitiesOptions) {
    this.limits = resolveLimits(o.limits);
    this.slots = new Semaphore(o.concurrency ?? 6);
  }

  private nowMs(): number {
    return (this.o.now?.() ?? new Date()).getTime();
  }
  private newId(): string {
    return (this.o.newId ?? randomLogicalId)();
  }
  private st(id: string): MapReadState {
    return this.o.state.get<MapReadState>(stateKey(id)) ?? { members: {}, items: {}, proj: {}, gone: false, lastSuccess: null, lastError: null };
  }
  private setSt(id: string, s: MapReadState): void {
    this.o.state.set(stateKey(id), s);
  }

  // ------------------------------------------------------------------ local state

  /** My community entries (usable ones). */
  locals(): LocalCommunity[] {
    const out: LocalCommunity[] = [];
    for (const [id, e] of Object.entries(this.o.store.communities())) {
      const l = readLocal(id, e);
      if (l) out.push(l);
    }
    return out;
  }
  local(id: string): LocalCommunity | null {
    const e = this.o.store.community(id);
    return e ? readLocal(id, e) : null;
  }
  private need(id: string): LocalCommunity {
    const l = this.local(id);
    if (!l) throw new CommunityError('unknown-map', 'community: unknown map');
    if (l.deleted) throw new CommunityError('deleted', 'community: this map was deleted by its creator');
    return l;
  }

  /** The merged map from the feeds read last and my local state (no network). */
  view(id: string): CommunityState {
    const l = this.need(id);
    return this.merge(l, this.st(id));
  }

  private merge(l: LocalCommunity, st: MapReadState): CommunityState {
    const me = this.o.me();
    const feeds = new Map<string, CommunityFeed>();
    for (const [k, m] of Object.entries(st.members)) if (m.feed) feeds.set(k, m.feed);
    // My own feed always comes from my document: what I just did shows at once.
    if (publishesFeed(l, me)) feeds.set(me, localFeed(l, me));
    else feeds.delete(me);
    return mergeCommunity({ creator: l.creator, feeds, now: this.nowMs(), me });
  }

  /** My role in the merged map. */
  roleIn(state: CommunityState, l: LocalCommunity): MyRole {
    const me = this.o.me();
    const m = state.members.find((x) => x.key === me);
    if (!m) return 'subscriber';
    if (m.role === 'pending' && l.pseudo === null && l.ops.length === 0) return 'subscriber';
    return m.role;
  }

  list(): CommunityInfo[] {
    return this.locals().filter((l) => !l.deleted).map((l) => {
      const st = this.st(l.id);
      const s = this.merge(l, st);
      return {
        id: l.id,
        name: s.name || l.name,
        creator: l.creator,
        role: this.roleIn(s, l),
        pseudo: l.pseudo,
        hidden: l.hidden,
        places: s.places.size,
        members: s.members.filter((m) => m.role !== 'pending' && m.role !== 'excluded').length,
        gone: st.gone,
        lastSuccess: st.lastSuccess,
        lastError: st.lastError,
      };
    });
  }

  /**
   * The places of a map that I added while I am still pending (nobody admitted me yet): only my app
   * shows them until the creator or a moderator adds me. Community place ids; empty otherwise.
   */
  pendingPlaces(id: string): Set<string> {
    const l = this.local(id);
    if (!l) return new Set();
    return this.pendingIn(this.merge(l, this.st(id)), l);
  }

  private pendingIn(s: CommunityState, l: LocalCommunity): Set<string> {
    const me = this.o.me();
    if (this.roleIn(s, l) !== 'pending') return new Set();
    return new Set([...s.places.values()].filter((pl) => pl.created.by === me).map((pl) => pl.p));
  }

  /**
   * The place ids of my cache where a place of a map I added while pending shows (main map pins:
   * drawn with a dashed outline). From the read state only, like `placesAt`.
   */
  pendingPlaceIds(): Set<string> {
    const out = new Set<string>();
    for (const k of this.o.state.keys('community:')) for (const placeId of this.o.state.get<MapReadState>(k)?.pending ?? []) out.add(placeId);
    return out;
  }

  // ------------------------------------------------------------------ links

  /** The map link (`https://<app>/c#` + this), with the current map key. */
  linkOf(id: string): string {
    const l = this.need(id);
    return communityLinkFragment({ kind: 'map', creator: l.creator, uuid: l.uuid, secret: l.secret, location: l.loc });
  }

  /** My join request for this map (to send to the creator or a moderator). */
  joinRequestOf(id: string): string {
    const l = this.need(id);
    const loc = this.o.myLocation();
    if (!loc) throw new CommunityError('no-storage', 'community: contributing needs a storage');
    const me = this.o.me();
    return communityLinkFragment({ kind: 'join', uuid: l.uuid, creator: l.creator, member: me, proof: joinProof(l.secret, id, me, loc), location: loc });
  }

  /** What a link is (for the screen that opens it). */
  parse(fragment: string): CommunityLink | JoinRequest {
    return parseCommunityFragment(fragment);
  }

  // ------------------------------------------------------------------ creating, subscribing, joining

  /** A new map: I am its creator; my feed (the manifest) goes out at the next publication. */
  async create(name: string, pseudo: string): Promise<string> {
    await communityReady();
    const loc = this.o.myLocation();
    if (!loc) throw new CommunityError('no-storage', 'community: creating a map needs a storage');
    const me = this.o.me();
    const uuid = toB64Url(randomBytes(16));
    const id = communityIdOf(me, uuid);
    const secret = toB64Url(generateX25519KeyPair().secretKey);
    const box = toB64Url(generateX25519KeyPair().secretKey);
    this.o.store.editCommunity({
      [id]: {
        creator: me,
        uuid,
        loc,
        secret,
        [`k:${secret}`]: 1,
        name: cleanLine(name, MAX_MAP_NAME_CHARS).trim(),
        pseudo: cleanLine(pseudo, MAX_PSEUDONYM_CHARS).trim() || 'Admin',
        box,
        hidden: false,
        joined: iso(this.nowMs()),
      },
    });
    this.project(id);
    return id;
  }

  /** Reads the map from its link without subscribing (the preview before "Subscribe"). */
  async preview(fragment: string): Promise<CommunityPreview> {
    const { id, link, state: s } = await this.readByLink(fragment);
    return { id, name: s.name, creator: link.creator, places: s.places.size, members: s.members.filter((m) => m.role !== 'pending' && m.role !== 'excluded').length, known: !!this.local(id) };
  }

  /** The merged map read from its link alone (no local state is read or written). */
  async readByLink(fragment: string): Promise<{ id: string; link: CommunityLink; state: CommunityState }> {
    await communityReady();
    const link = parseCommunityFragment(fragment);
    if (link.kind !== 'map') throw new CommunityError('bad-request', 'community: not a map link');
    const id = communityIdOf(link.creator, link.uuid);
    const l = this.temporary(id, link);
    const { state, gone, deleted } = await this.fetchAll(l, { members: {}, items: {}, proj: {}, gone: false, lastSuccess: null, lastError: null }, new ByteBudget(this.limits.friendReadBytes, 'read'));
    if (deleted) throw new CommunityError('deleted', 'community: this map was deleted by its creator');
    if (gone) throw new CommunityError('gone', 'community: this link no longer works');
    return { id, link, state: this.merge(l, state) };
  }

  private temporary(id: string, link: CommunityLink): LocalCommunity {
    return { id, creator: link.creator, uuid: link.uuid, loc: link.location, secret: link.secret, keys: [link.secret], name: '', pseudo: null, box: null, hidden: false, joined: null, ops: [], admitted: [], excluded: [], reverts: [], moderators: [], guest: null, guestsOff: false, guestDone: [], deleted: null, claims: [], tickets: [] };
  }

  /** Subscribes (read only, no account, nothing written anywhere but my document); read now. */
  async subscribe(fragment: string, opts: { pass?: ByteBudget } = {}): Promise<CommunityReport> {
    await communityReady();
    const link = parseCommunityFragment(fragment);
    if (link.kind !== 'map') throw new CommunityError('bad-request', 'community: not a map link');
    const id = communityIdOf(link.creator, link.uuid);
    const cur = this.local(id);
    if (cur?.deleted) return { id, status: 'deleted', failed: [], name: cur.name };
    const secret = toB64Url(link.secret);
    const patch: Record<string, string | number | boolean> = { hidden: false };
    if (!cur) {
      Object.assign(patch, { creator: link.creator, uuid: link.uuid, loc: link.location, secret, [`k:${secret}`]: 1, name: '', joined: iso(this.nowMs()) });
    } else if (!cur.keys.some((k) => toB64Url(k) === secret)) {
      // A newer link of a map I know: its key becomes current (the creator's feed will order them).
      Object.assign(patch, { secret, [`k:${secret}`]: cur.keys.length + 1 });
    }
    this.o.store.editCommunity({ [id]: patch });
    const r = await this.read(id, opts);
    if (!cur && r.status === 'deleted') this.forget(id);
    if (!cur && r.status === 'gone') {
      // Never keep a map that cannot be read (as for lists, review L-05).
      this.forget(id);
      this.o.store.editCommunity({ [id]: { hidden: true } });
    }
    return r;
  }

  /** Stops showing the map (my contributions stay published; subscribe again to see it). */
  unsubscribe(id: string): void {
    this.need(id);
    this.o.store.editCommunity({ [id]: { hidden: true } });
    this.forget(id);
  }

  /**
   * Contribute: my pseudonym (and my per-map key), then my join request to send to the creator
   * or a moderator. Needs a storage (my feed is on it).
   */
  async join(id: string, pseudo: string): Promise<string> {
    await communityReady();
    const l = this.need(id);
    if (!this.o.myLocation()) throw new CommunityError('no-storage', 'community: contributing needs a storage');
    const name = cleanLine(pseudo, MAX_PSEUDONYM_CHARS).trim();
    if (!name) throw new CommunityError('bad-request', 'community: a pseudonym is needed');
    this.o.store.editCommunity({ [id]: { pseudo: name, hidden: false, ...(!l.box && { box: toB64Url(generateX25519KeyPair().secretKey) }) } });
    this.project(id);
    return this.joinRequestOf(id);
  }

  /**
   * Opens a join request (I am the creator or a moderator of its map): admits the contributor when
   * the request was made with the current map key and their index, at the address given, is signed
   * for their key. Returns the map id and the contributor's key.
   */
  async acceptJoin(fragment: string): Promise<{ id: string; member: string; already: boolean }> {
    await communityReady();
    const req = parseCommunityFragment(fragment);
    if (req.kind !== 'join') throw new CommunityError('bad-request', 'community: not a join request');
    const id = communityIdOf(req.creator, req.uuid);
    const l = this.local(id);
    if (!l) throw new CommunityError('unknown-map', 'community: unknown map');
    const me = this.o.me();
    if (req.member === me) throw new CommunityError('self', 'community: this is my own request');
    const s = this.merge(l, this.st(id));
    const role = this.roleIn(s, l);
    if (role !== 'creator' && role !== 'moderator') throw new CommunityError('not-allowed', 'community: only the creator or a moderator can admit');
    if (!checkJoinProof(req, l.secret)) throw new CommunityError('old-link', 'community: this request was made with an old link');
    const known = s.members.find((m) => m.key === req.member);
    if (known && known.role !== 'pending') return { id, member: req.member, already: true };
    // The contributor's index must be theirs, at that address (it cannot point readers elsewhere).
    const g = await this.o.readAdapter(req.location).get(indexPath(), { maxBytes: this.limits.indexBytes });
    if (!g) throw new NotFound(indexPath());
    verifyIndex(g.data, { expectedOwner: req.member, location: req.location, ...(this.o.now && { now: this.o.now() }) });
    this.o.store.editCommunity({ [id]: { [`am:${req.member}`]: JSON.stringify({ loc: req.location, at: iso(this.nowMs()) }) } });
    return { id, member: req.member, already: false };
  }

  // ------------------------------------------------------------------ contributing

  private canWrite(l: LocalCommunity): void {
    if (!this.o.myLocation()) throw new CommunityError('no-storage', 'community: contributing needs a storage');
    const me = this.o.me();
    if (l.creator !== me && l.pseudo === null) throw new CommunityError('not-allowed', 'community: choose a pseudonym first');
    if (l.ops.length >= MAX_FEED_OPS) throw new CommunityError('not-allowed', 'community: too many contributions in this map');
  }

  private writeOps(id: string, ops: CommunityOp[]): void {
    const patch: Record<string, string> = {};
    for (const op of ops) patch[`o:${op.id}`] = JSON.stringify(op);
    this.o.store.editCommunity({ [id]: patch });
    this.project(id);
  }

  private seq = 0;
  /**
   * A new operation id: a counter, then random characters. Operations made in the same millisecond
   * (an edit right after another) keep their order: same date and author, ids compared.
   */
  private opId(): string {
    const rnd = this.newId().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16);
    return `${(++this.seq).toString(36).padStart(6, '0')}${rnd}`.slice(0, 32).padEnd(8, '0');
  }

  private opBase(p: string): { id: string; at: string; p: string } {
    return { id: this.opId(), at: iso(this.nowMs()), p };
  }

  /** Adds a place to the map; returns its community place id (a `local:` id). */
  addPlace(id: string, input: NewPlaceInput): string {
    const l = this.need(id);
    this.canWrite(l);
    const geom = checkGeometry(input.geometry);
    const name = cleanLine(input.name, 500).trim();
    if (!name) throw new CommunityError('bad-request', 'community: a place needs a name');
    const p = `local:${randomBytes(16).reduce((s, b) => s + (b % 36).toString(36), '')}`;
    const url = communityUrl(input.url);
    const ops: CommunityOp[] = [{ ...this.opBase(p), t: 'add', name, geom, ...(input.category && { cat: input.category }), ...(input.osm && { osm: input.osm }), ...(input.kind === 'zone' && { kind: 'zone' as const }), ...(url && { url }), ...(input.status && { status: input.status }) }];
    for (const tag of input.tags ?? []) ops.push({ ...this.opBase(p), t: 'tag', tag, on: true });
    const r = input.review;
    if (r && (r.comment?.trim() || r.fav)) ops.push(this.reviewOp(p, r));
    this.writeOps(id, ops);
    return p;
  }

  /** Edits fields of a place of the map (only the fields given). */
  editPlace(id: string, p: string, patch: PlacePatch): void {
    const l = this.need(id);
    this.canWrite(l);
    const pl = this.merge(l, this.st(id)).places.get(p);
    if (!pl) throw new CommunityError('no-place', 'community: no such place');
    const ops: CommunityOp[] = [];
    if (patch.name !== undefined) {
      const name = cleanLine(patch.name, 500).trim();
      if (name && name !== pl.name) ops.push({ ...this.opBase(p), t: 'set', f: 'name', v: name });
    }
    if (patch.geometry !== undefined && JSON.stringify(patch.geometry) !== JSON.stringify(pl.geom)) ops.push({ ...this.opBase(p), t: 'set', f: 'geom', v: checkGeometry(patch.geometry) });
    if (patch.category !== undefined && (patch.category || null) !== pl.cat) ops.push({ ...this.opBase(p), t: 'set', f: 'cat', v: patch.category || null });
    if (patch.osm !== undefined && (patch.osm || null) !== pl.osm) ops.push({ ...this.opBase(p), t: 'set', f: 'osm', v: patch.osm || null });
    if (patch.url !== undefined && communityUrl(patch.url) !== pl.url) ops.push({ ...this.opBase(p), t: 'info', f: 'url', v: communityUrl(patch.url) });
    if (patch.status !== undefined && (patch.status || null) !== pl.status) ops.push({ ...this.opBase(p), t: 'info', f: 'status', v: patch.status || null });
    if (ops.length) this.writeOps(id, ops);
  }

  setTag(id: string, p: string, tag: CommunityTag, on: boolean): void {
    const l = this.need(id);
    this.canWrite(l);
    if (!this.merge(l, this.st(id)).places.has(p)) throw new CommunityError('no-place', 'community: no such place');
    this.writeOps(id, [{ ...this.opBase(p), t: 'tag', tag: { ...tag, name: cleanLine(tag.name, 100).trim() }, on }]);
  }

  /** My review of a place (a comment and / or my opinion); empty removes mine. */
  review(id: string, p: string, r: ReviewInput): void {
    const l = this.need(id);
    this.canWrite(l);
    if (!this.merge(l, this.st(id)).places.has(p)) throw new CommunityError('no-place', 'community: no such place');
    this.writeOps(id, [this.reviewOp(p, r)]);
  }

  private reviewOp(p: string, r: ReviewInput, g?: string, gk?: string): CommunityOp {
    const comment = r.comment ? cleanText(r.comment, 5000).trim() : '';
    const tr = comment && r.tr && Object.keys(r.tr).length ? { tr: { ...r.tr }, ...(r.tra?.length && { tra: r.tra.filter((l) => l in r.tr!) }) } : {};
    return { ...this.opBase(p), t: 'review', ...(comment && { comment }), ...(comment && r.lang && { lang: r.lang }), ...(g && { g }), ...(g && gk && { gk }), ...(r.fav && { fav: r.fav }), ...tr };
  }

  /** My reviews with a comment (not a visitor's I accepted), in the maps I can write to. */
  myReviews(): MyCommunityReview[] {
    const me = this.o.me();
    const out: MyCommunityReview[] = [];
    for (const l of this.locals()) {
      if (l.deleted) continue;
      try {
        this.canWrite(l);
      } catch {
        continue;
      }
      const s = this.merge(l, this.st(l.id));
      for (const pl of s.places.values()) {
        for (const r of pl.reviews) {
          if (r.member !== me || r.guest || !r.comment) continue;
          out.push({ map: l.id, p: pl.p, comment: r.comment, lang: r.lang ?? null, fav: r.fav ?? null, tr: { ...(r.tr ?? {}) }, tra: [...(r.tra ?? [])], at: r.at });
        }
      }
    }
    return out;
  }

  /**
   * Adds a version of my review's comment in another language (`auto`: made automatically), only
   * while the comment is still `comment` (an edit in between: nothing). The comment, its language
   * and my opinion are written again unchanged; a version I wrote myself is never replaced by an
   * automatic one. `detectedLang`: the comment's language found by the device or the translation
   * source, written with it when the review has none. Returns whether it was written.
   */
  translateReview(id: string, p: string, comment: string, lang: string, text: string, auto: boolean, detectedLang: string | null = null): boolean {
    const mine = this.myReviews().find((r) => r.map === id && r.p === p);
    if (!mine || mine.comment !== comment) return false;
    if (auto && mine.tr[lang] && !mine.tra.includes(lang)) return false;
    const tr = { ...mine.tr, [lang]: text.slice(0, 5000) };
    const tra = auto ? [...new Set([...mine.tra, lang])] : mine.tra.filter((l) => l !== lang);
    // The original's language, when it was detected (another language than French and English): kept with it.
    const ol = mine.lang || normalizeLangTag(detectedLang);
    this.review(id, p, { comment: mine.comment, ...(ol && { lang: ol }), ...(mine.fav && { fav: mine.fav }), tr, tra });
    return true;
  }

  /**
   * Publishes my automatic translation of someone else's review in the map's own data (a `tr`
   * operation, minor 4): readable by exactly the map's readers, attached by them to that review
   * only while its comment is `comment`. `owner`/`placeId`: the review as projected in my cache
   * (a contributor's owner id and the place id it shows on). False when I cannot write in that map
   * (not a contributor), the review is gone or changed, or it already has a version in `lang`:
   * then my translation stays in my own data only.
   */
  translateReviewOf(owner: string, placeId: string, comment: string, lang: string, text: string): boolean {
    const id = communityOfOwner(owner);
    if (!id) return false;
    const l = this.local(id);
    if (!l || l.deleted) return false;
    try {
      this.canWrite(l);
    } catch {
      return false;
    }
    const p = this.st(id).proj[placeId];
    if (!p) return false;
    const pl = this.merge(l, this.st(id)).places.get(p);
    const r = pl?.reviews.find((x) => communityMemberOwner(id, x.claimedBy ?? (x.guest ? `${x.member}\nguest\n${x.name}` : x.member)) === owner);
    if (!r || r.comment !== comment || r.member === this.o.me()) return false;
    const primary = lang.split('-')[0];
    if (Object.keys(r.tr ?? {}).some((k) => k.split('-')[0] === primary)) return false;
    this.writeOps(id, [{ ...this.opBase(p), t: 'tr', of: r.member, ...(r.guest && { g: r.name }), src: reviewSrc(comment), lang, text: cleanText(text, 5000).trim() }]);
    return true;
  }

  /** "This place is already in the map": the duplicate of a place I am about to add, or null. */
  duplicate(id: string, c: DuplicateCandidate): CommunityPlace | null {
    return findCommunityDuplicate(this.view(id).places.values(), c)?.place ?? null;
  }

  // ------------------------------------------------------------------ my places in a map

  /**
   * Links from one of my own places to its copy in my community maps ("Also in the map …"): kept in
   * the map's entry of my document under `ln:<my place id>` (all my devices), never published.
   * `via`: I added the place there, or it was already there and I left my review on it. `tags`: the
   * tag names I pushed (an update removes those I no longer have). `review`: the review I pushed
   * (my comment there is independent once I edit it in the map).
   */
  linksOf(placeId: string): MyPlaceLink[] {
    const out: MyPlaceLink[] = [];
    for (const [map, e] of Object.entries(this.o.store.communities())) {
      const v = e[`${LINK_PREFIX}${placeId}`];
      const link = typeof v === 'string' ? parseLink(map, v) : null;
      if (link) out.push(link);
    }
    return out;
  }

  /** Every link of one map (my place id → link). */
  linksIn(id: string): Map<string, MyPlaceLink> {
    const out = new Map<string, MyPlaceLink>();
    const e = this.o.store.community(id) ?? {};
    for (const [k, v] of Object.entries(e)) {
      if (!k.startsWith(LINK_PREFIX) || typeof v !== 'string') continue;
      const link = parseLink(id, v);
      if (link) out.set(k.slice(LINK_PREFIX.length), link);
    }
    return out;
  }

  /** Records (or, with null, forgets) the link between my place and a place of the map. */
  setLink(id: string, placeId: string, link: Omit<MyPlaceLink, 'map'> | null): void {
    this.need(id);
    const key = `${LINK_PREFIX}${placeId}`;
    if (key.length > 200) throw new CommunityError('bad-request', 'community: place id too long');
    const value = link ? JSON.stringify({ p: link.p, via: link.via, at: link.at, tags: link.tags.slice(0, 64), ...(link.review && { review: link.review }) }) : null;
    this.o.store.editCommunity({ [id]: { [key]: value } });
  }

  /**
   * "Remove from the map": takes my contribution to a place back. A place I added that nobody else
   * touched (no review, edit or tag of anyone else counted) disappears: my operations on it leave my
   * document, so my next feed no longer has them. Otherwise the place stays and only my review and
   * the tags I set on it are withdrawn (new operations, in the history like any other).
   */
  withdraw(id: string, p: string): 'removed' | 'kept' {
    const l = this.need(id);
    const me = this.o.me();
    const s = this.merge(l, this.st(id));
    const pl = s.places.get(p);
    if (!pl) throw new CommunityError('no-place', 'community: no such place');
    const others = (s.history.get(p) ?? []).some((h) => h.by !== me && !h.ignored);
    if (pl.created.by === me && !others) {
      const patch: Record<string, null> = {};
      for (const op of l.ops) if (op.p === p) patch[`o:${op.id}`] = null;
      this.o.store.editCommunity({ [id]: patch });
      this.project(id);
      return 'removed';
    }
    this.canWrite(l);
    const ops: CommunityOp[] = [];
    if (pl.reviews.some((r) => r.member === me)) ops.push(this.reviewOp(p, {}));
    const myTags = new Map<string, boolean>();
    for (const op of l.ops) if (op.p === p && op.t === 'tag') myTags.set(op.tag.name, op.on);
    for (const tag of pl.tags) if (myTags.get(tag.name) === true) ops.push({ ...this.opBase(p), t: 'tag', tag: { name: tag.name }, on: false });
    if (ops.length) this.writeOps(id, ops);
    return 'kept';
  }

  /**
   * The map's "Recent changes", newest first: built from the merged community feeds only (every
   * counted operation of every contributor, mine included), never from my own places or my What's
   * new. Each entry names its place as it is in the map now.
   */
  recent(id: string, limit = 100): (HistoryEntry & { p: string; place: string })[] {
    return recentChanges(this.view(id), limit);
  }

  /** History of one place, oldest first (ignored operations included, marked). */
  history(id: string, p: string): HistoryEntry[] {
    return this.view(id).history.get(p) ?? [];
  }

  /** The place id of my cache where a community place shows (its OSM place, or its own id), or null. */
  placeIdOf(id: string, p: string): string | null {
    for (const [placeId, q] of Object.entries(this.st(id).proj)) if (q === p) return placeId;
    return null;
  }

  /**
   * The community places shown at a place id of my cache (a card): map id and community place id.
   * From the read state only (a hidden map has none), so a card never loads my document for it.
   */
  placesAt(placeId: string): { id: string; p: string }[] {
    const out: { id: string; p: string }[] = [];
    for (const k of this.o.state.keys('community:')) {
      const p = this.o.state.get<MapReadState>(k)?.proj?.[placeId];
      if (p) out.push({ id: k.slice('community:'.length), p });
    }
    return out;
  }

  /**
   * Whether this device has met any community map (read state exists for each one shown, created or
   * read): screens skip loading my document when it has none.
   */
  any(): boolean {
    return this.o.state.keys('community:').length > 0;
  }

  // ------------------------------------------------------------------ moderation (creator, moderators)

  private authority(id: string): { l: LocalCommunity; s: CommunityState; creator: boolean } {
    const l = this.need(id);
    const s = this.merge(l, this.st(id));
    const role = this.roleIn(s, l);
    if (role !== 'creator' && role !== 'moderator') throw new CommunityError('not-allowed', 'community: only the creator or a moderator can do this');
    return { l, s, creator: role === 'creator' };
  }

  private target(a: { s: CommunityState; creator: boolean }, key: string): void {
    const m = a.s.members.find((x) => x.key === key);
    if (key === a.s.creator || key === this.o.me()) throw new CommunityError('not-allowed', 'community: not on this member');
    if (!a.creator && m?.role === 'moderator') throw new CommunityError('not-allowed', 'community: only the creator acts on a moderator');
  }

  /** "Undo their contributions" (all of them, or since a date): they stay in the history, restorable. */
  revert(id: string, key: string, since?: number): string {
    const a = this.authority(id);
    this.target(a, key);
    const rule = this.opId();
    this.o.store.editCommunity({ [id]: { [`ar:${rule}`]: JSON.stringify({ key, ...(since !== undefined && { since: iso(since) }), at: iso(this.nowMs()) }) } });
    this.project(id);
    return rule;
  }

  /** Lifts one of my revert rules: the contributions come back. */
  restore(id: string, ruleId: string): void {
    const a = this.authority(id);
    const r = a.l.reverts.find((x) => x.id === ruleId);
    if (!r) throw new CommunityError('not-allowed', 'community: not one of my rules');
    if (!r.lifted) this.o.store.editCommunity({ [id]: { [`ar:${ruleId}`]: JSON.stringify({ key: r.key, ...(r.since && { since: r.since }), at: r.at, lifted: iso(this.nowMs()) }) } });
    this.project(id);
  }

  /** "Exclude": their writes are ignored (all of them) until they are let back in. */
  exclude(id: string, key: string): void {
    const a = this.authority(id);
    this.target(a, key);
    const patch: Record<string, string | null> = { [`ax:${key}`]: JSON.stringify({ at: iso(this.nowMs()) }) };
    if (a.creator && a.l.moderators.some((m) => m.key === key)) patch[`mod:${key}`] = null;
    this.o.store.editCommunity({ [id]: patch });
    this.project(id);
  }

  /** Lets an excluded contributor back in (my exclusion only). */
  readmit(id: string, key: string): void {
    const a = this.authority(id);
    const x = a.l.excluded.find((e) => e.key === key);
    if (x && !x.lifted) this.o.store.editCommunity({ [id]: { [`ax:${key}`]: JSON.stringify({ at: x.at, lifted: iso(this.nowMs()) }) } });
    this.project(id);
  }

  /**
   * Names or removes a moderator (creator only). Removing one keeps the contributors they admitted:
   * the creator admits them again (a former moderator's decisions no longer count).
   */
  setModerator(id: string, key: string, on: boolean): void {
    const a = this.authority(id);
    if (!a.creator) throw new CommunityError('not-allowed', 'community: only the creator names moderators');
    const m = a.s.members.find((x) => x.key === key);
    if (!m || !m.loc || key === this.o.me()) throw new CommunityError('not-allowed', 'community: not a contributor of this map');
    const patch: Record<string, string | null> = {};
    if (on) patch[`mod:${key}`] = JSON.stringify({ loc: m.loc, at: iso(this.nowMs()) });
    else {
      patch[`mod:${key}`] = null;
      // Their admissions would no longer count: admit those contributors myself, and keep them.
      patch[`am:${key}`] = JSON.stringify({ loc: m.loc, at: m.admittedAt ?? iso(this.nowMs()) });
      for (const x of a.s.members) {
        if (x.admittedBy === key && x.loc && !a.l.admitted.some((y) => y.key === x.key)) patch[`am:${x.key}`] = JSON.stringify({ loc: x.loc, at: x.admittedAt ?? iso(this.nowMs()) });
      }
    }
    this.o.store.editCommunity({ [id]: patch });
    this.project(id);
  }

  rename(id: string, name: string): void {
    const a = this.authority(id);
    if (!a.creator) throw new CommunityError('not-allowed', 'community: only the creator renames the map');
    const n = cleanLine(name, MAX_MAP_NAME_CHARS).trim();
    if (n) this.o.store.editCommunity({ [id]: { name: n } });
    this.project(id);
  }

  // ------------------------------------------------------------------ deleting a map

  /**
   * "Delete the map" (creator only): my feed of it becomes a tombstone (published at the next pass,
   * signed through my index like the manifest, kept as long as my document keeps the entry), my
   * operations, decisions and links leave my document, and the map leaves my app. My guest inbox
   * stays recorded until my app removed it from my storage (`deletedCleanups`).
   */
  deleteMap(id: string): void {
    const a = this.authority(id);
    if (!a.creator) throw new CommunityError('not-allowed', 'community: only the creator deletes the map');
    this.markDeleted(a.l, a.s.name || a.l.name, iso(this.nowMs()));
  }

  /** Cuts my entry of a deleted map down to its identity (local.ts `deleted`) and empties my cache of it. */
  private markDeleted(l: LocalCommunity, name: string, at: string): void {
    const keep = new Set(['creator', 'uuid', 'loc', 'secret', 'guest']);
    const patch: Record<string, string | number | boolean | null> = {};
    for (const k of Object.keys(this.o.store.community(l.id) ?? {})) if (!keep.has(k) && !k.startsWith('k:')) patch[k] = null;
    Object.assign(patch, { name, deleted: at, hidden: true });
    this.o.store.editCommunity({ [l.id]: patch });
    this.forget(l.id);
    const st = this.st(l.id);
    this.setSt(l.id, { members: {}, items: {}, proj: {}, gone: false, lastSuccess: st.lastSuccess, lastError: st.lastError });
  }

  /** Deleted maps whose guest inbox (files and drop) my app has yet to remove from my storage. */
  deletedCleanups(): { id: string; guest: NonNullable<LocalCommunity['guest']> }[] {
    return this.locals().flatMap((l) => (l.deleted && l.guest ? [{ id: l.id, guest: l.guest }] : []));
  }

  /** That inbox is gone from my storage. */
  cleanedUp(id: string): void {
    if (this.local(id)?.deleted) this.o.store.editCommunity({ [id]: { guest: null } });
  }

  // ------------------------------------------------------------------ suggestions without an account (guest.ts)

  /** Whether my app should make my guest inbox for this map: I am its creator or a moderator, they are on, I have none. */
  needsGuestInbox(id: string): boolean {
    try {
      const a = this.authority(id);
      return !a.l.guest && (a.creator ? !a.l.guestsOff : a.s.guests.on);
    } catch {
      return false;
    }
  }

  /** Records my guest inbox (its key and drop are published in my feed; the drop's `share` is kept, not published). */
  setGuestInbox(id: string, g: { id: string; secret: string; drop?: DropTarget & { share?: string } }): void {
    this.authority(id);
    this.o.store.editCommunity({ [id]: { guest: JSON.stringify({ id: g.id, secret: g.secret, ...(g.drop && { drop: g.drop }) }) } });
  }

  /**
   * My guest inbox of this map while the feature is on and I am its creator or a moderator (null
   * otherwise): my app checks that its drop works, and makes one again when it has none
   * (src/sync/controller.ts `ensureGuestInbox`).
   */
  myGuestInbox(id: string): LocalCommunity['guest'] {
    try {
      const a = this.authority(id);
      if (!a.l.guest || a.l.deleted) return null;
      return (a.creator ? !a.l.guestsOff : a.s.guests.on) ? a.l.guest : null;
    } catch {
      return null;
    }
  }

  /** Maps where I keep a guest inbox that is in use (see myGuestInbox). */
  guestInboxMaps(): string[] {
    return this.locals()
      .filter((l) => l.guest && !l.deleted)
      .map((l) => l.id)
      .filter((id) => this.myGuestInbox(id) !== null);
  }

  /** Creator only: turns suggestions without an account on or off for the map (on by default). */
  setGuestsOn(id: string, on: boolean): void {
    const a = this.authority(id);
    if (!a.creator) throw new CommunityError('not-allowed', 'community: only the creator turns suggestions without an account on or off');
    this.o.store.editCommunity({ [id]: { goff: on ? null : true } as Record<string, string | boolean | null> });
  }

  /** A suggestion without an account processed (accepted or refused): published in my `done` list. */
  guestDone(id: string, sid: string): void {
    const a = this.authority(id);
    const patch: Record<string, string | null> = { [`gd:${sid}`]: iso(this.nowMs()) };
    const extra = a.l.guestDone.length + 1 - 2 * MAX_GUEST_DONE;
    for (const d of a.l.guestDone.slice(0, Math.max(0, extra))) patch[`gd:${d.sid}`] = null;
    this.o.store.editCommunity({ [id]: patch });
  }

  /**
   * Accepts a suggestion without an account (possibly edited by me): operations of my own feed,
   * marked with the visitor's pseudonym. A place already in the map (the duplicate rule) gets the
   * visitor's note as their review instead of a second place. Returns the map's place id.
   */
  acceptGuest(id: string, sid: string, s: Suggestion, x?: GuestDetails | null, tok?: string): { p: string; merged: boolean } {
    const a = this.authority(id);
    this.canWrite(a.l);
    const g = cleanLine(s.from ?? '', MAX_PSEUDONYM_CHARS).trim();
    if (!g) throw new CommunityError('bad-request', 'community: a suggestion needs a pseudonym');
    const text = s.text ? cleanText(s.text, MAX_COMMUNITY_COMMENT_CHARS).trim() : '';
    // The claim key of its token: the visitor's account can later prove these are theirs (guest.ts).
    const gk = tok ? guestClaimKey(tok) : undefined;
    const ops: CommunityOp[] = [];
    let p: string;
    let merged = false;
    const tags = guestTags(x, communityTagsByUse(a.s.places.values()));
    if (s.kind === 'place') {
      if (s.lat === undefined || s.lon === undefined) throw new CommunityError('bad-request', 'community: a place needs its position');
      const name = cleanLine(s.name, 500).trim();
      const dup = findCommunityDuplicate(a.s.places.values(), { name, lat: s.lat, lon: s.lon, ...(x?.osm && { osm: x.osm }) });
      if (dup) {
        p = dup.place.p;
        merged = true;
        const there = new Set(dup.place.tags.map((t) => t.name.toLowerCase()));
        for (const tag of tags) if (!there.has(tag.name.toLowerCase())) ops.push({ ...this.opBase(p), t: 'tag', tag, on: true });
        if (x?.status && x.status !== dup.place.status) ops.push({ ...this.opBase(p), t: 'info', f: 'status', v: x.status });
      } else {
        p = `local:${randomBytes(16).reduce((y, b) => y + (b % 36).toString(36), '')}`;
        const url = communityUrl(s.url);
        ops.push({
          ...this.opBase(p),
          t: 'add',
          name,
          geom: checkGeometry({ type: 'Point', coordinates: [s.lon, s.lat] }),
          ...(x?.cat && { cat: x.cat }),
          ...(x?.osm && { osm: x.osm }),
          g,
          ...(gk && { gk }),
          ...(url && { url }),
          ...(x?.status && { status: x.status }),
        });
        for (const tag of tags) ops.push({ ...this.opBase(p), t: 'tag', tag, on: true });
      }
    } else {
      p = s.place;
      const pl = a.s.places.get(p);
      if (!pl) throw new CommunityError('no-place', 'community: no such place');
      if (x?.status && x.status !== pl.status) ops.push({ ...this.opBase(p), t: 'info', f: 'status', v: x.status });
    }
    if (text || x?.fav) ops.push(this.reviewOp(p, { comment: text, ...(x?.fav && { fav: x.fav }) }, g, gk));
    if (ops.length) this.writeOps(id, ops);
    this.guestDone(id, sid);
    return { p, merged };
  }

  /**
   * My claims of suggestions I sent without an account from this browser (their tokens): published
   * in my feed, so that the ones a moderator accepted count as mine (guest.ts claims). Needs my
   * pseudonym in the map (`join`). Returns how many claims are new.
   */
  claimGuest(id: string, toks: readonly string[]): number {
    const l = this.need(id);
    if (l.pseudo === null && l.creator !== this.o.me()) throw new CommunityError('not-allowed', 'community: choose a pseudonym first');
    const have = new Set(l.claims.map((c) => c.k));
    const patch: Record<string, string> = {};
    for (const tok of toks) {
      if (have.size >= MAX_GUEST_CLAIMS) break;
      let c: { k: string; s: string };
      try {
        c = signGuestClaim(tok, l.uuid, this.o.me());
      } catch {
        continue;
      }
      if (have.has(c.k)) continue;
      have.add(c.k);
      patch[`cl:${c.k}`] = c.s;
    }
    if (Object.keys(patch).length) {
      this.o.store.editCommunity({ [id]: patch });
      this.project(id);
    }
    return Object.keys(patch).length;
  }

  /**
   * An account request accepted "also as contributor of this map" (creator or moderator): a new
   * admission ticket, sealed into the answer to the visitor; I keep its hash. The join request that
   * the new account's app sends with it to my guest inbox is admitted without another question.
   */
  issueTicket(id: string, name: string): string {
    const a = this.authority(id);
    const ticket = newAdmissionTicket();
    const patch: Record<string, string | null> = { [`pa:${admissionHash(ticket)}`]: JSON.stringify({ at: iso(this.nowMs()), name: cleanLine(name, MAX_PSEUDONYM_CHARS).trim() }) };
    const old = this.nowMs() - TICKET_KEEP_MS;
    for (const t of a.l.tickets) if (!(Date.parse(t.at) > old)) patch[`pa:${t.h}`] = null;
    this.o.store.editCommunity({ [id]: patch });
    return ticket;
  }

  /** Whether a ticket is one I gave for this map (not used, not expired). */
  hasTicket(id: string, ticket: string): boolean {
    const l = this.local(id);
    if (!l) return false;
    const h = admissionHash(ticket);
    const t = l.tickets.find((x) => x.h === h);
    return !!t && Date.parse(t.at) > this.nowMs() - TICKET_KEEP_MS;
  }

  /** Maps where I gave admission tickets still waiting (their join requests come to my guest inbox). */
  ticketMaps(): string[] {
    return this.locals().filter((l) => l.tickets.length > 0 && l.guest).map((l) => l.id);
  }

  /** A join request that carries one of my tickets: admitted (acceptJoin's checks), the ticket used up. */
  async admitWithTicket(id: string, fragment: string, ticket: string): Promise<{ id: string; member: string; already: boolean }> {
    if (!this.hasTicket(id, ticket)) throw new CommunityError('not-allowed', 'community: unknown admission ticket');
    const r = await this.acceptJoin(fragment);
    if (r.id !== id) throw new CommunityError('bad-request', 'community: a ticket of another map');
    this.o.store.editCommunity({ [id]: { [`pa:${admissionHash(ticket)}`]: null } as Record<string, string | null> });
    return r;
  }

  /**
   * "New invitation link" (creator only): a new map key. From the next publication every feed is
   * sealed to it; admitted contributors receive it through my feed; the old link no longer opens
   * the map, and a join request made with it is refused. Returns the new link fragment.
   */
  async newInviteLink(id: string): Promise<string> {
    await communityReady();
    const a = this.authority(id);
    if (!a.creator) throw new CommunityError('not-allowed', 'community: only the creator makes a new link');
    const secret = toB64Url(generateX25519KeyPair().secretKey);
    this.o.store.editCommunity({ [id]: { secret, [`k:${secret}`]: a.l.keys.length + 1 } });
    return this.linkOf(id);
  }

  // ------------------------------------------------------------------ publishing (OwnSync)

  /** Every key pair that opens one of my maps' feeds (OwnSync recognizes my own community packs with them). */
  keys(): KeyPair[] {
    return this.locals().flatMap((l) => l.keys.map((k) => mapKeyPair(k)));
  }

  /**
   * The community packs my next publication should hold: my feed of each map I publish in, sealed
   * to the current map key; the creator's feed also to every contributor's per-map key (so they
   * learn a new map key). Deterministic for the same local state and feeds read.
   */
  packs(): DesiredCommunityPack[] {
    const me = this.o.me();
    const out: DesiredCommunityPack[] = [];
    for (const l of this.locals()) {
      if (l.deleted && l.creator === me) {
        // The tombstone: sealed to every map key so far (followers and contributors hold one).
        const audience = audienceOf(l.keys.map((k) => formatKey('x25519', mapKeyPair(k).publicKey)));
        const body = feedBody({ map: l.uuid, creator: me, member: {}, ops: [], deleted: l.deleted });
        parseFeed(body);
        out.push({ map: l.id, audience, body, h: packHash(body) });
        continue;
      }
      if (!publishesFeed(l, me)) continue;
      const keys = [formatKey('x25519', mapKeyPair(l.secret).publicKey)];
      if (l.creator === me) {
        const s = this.merge(l, this.st(l.id));
        const boxes = s.members
          .filter((m) => m.key !== me && m.box && (m.role === 'member' || m.role === 'moderator'))
          .sort((a, b) => ((a.admittedAt ?? '') > (b.admittedAt ?? '') ? -1 : 1))
          .map((m) => m.box!);
        for (const b of boxes) {
          if (keys.length >= 255) break;
          if (!keys.includes(b)) keys.push(b);
        }
      }
      const audience = audienceOf(keys);
      const body = feedBody(localFeed(l, me));
      // Never publish a feed my own readers would refuse.
      parseFeed(body);
      out.push({ map: l.id, audience, body, h: packHash(body) });
    }
    return out;
  }

  // ------------------------------------------------------------------ reading

  /** Reads every map I show (not hidden), one after the other within the pass budget. */
  async readAll(pass: ByteBudget = new ByteBudget(this.limits.passBytes, 'pass')): Promise<CommunityReport[]> {
    await communityReady();
    const out: CommunityReport[] = [];
    for (const l of this.locals()) {
      if (l.deleted) {
        // Deleted from another of my devices: its places leave this one's cache too.
        if (Object.keys(this.st(l.id).items).length) this.forget(l.id);
        continue;
      }
      if (l.hidden) {
        if (Object.keys(this.st(l.id).items).length) this.forget(l.id);
        continue;
      }
      out.push(await this.read(l.id, { pass }));
    }
    return out;
  }

  /** Reads one map: the creator's feed, then the moderators' and contributors' feeds; projects. */
  async read(id: string, opts: { pass?: ByteBudget } = {}): Promise<CommunityReport> {
    await communityReady();
    const report: CommunityReport = { id, status: 'unchanged', failed: [] };
    const l = this.need(id);
    const prev = this.st(id);
    try {
      const budget = new ByteBudget(this.limits.friendReadBytes, 'read', opts.pass);
      const r = await this.fetchAll(l, prev, budget);
      if (r.deleted) {
        // A tombstone in the creator's own feed, under their signed index: the map is gone for good.
        const name = this.merge(l, prev).name || l.name;
        this.markDeleted(l, name, r.deleted);
        return { ...report, status: 'deleted', name };
      }
      report.failed = r.failed;
      const now = this.nowMs();
      const next: MapReadState = { ...r.state, gone: r.gone, lastSuccess: now, lastError: null };
      this.setSt(id, next);
      this.adoptKeys(l, r.state);
      const changed = this.project(id);
      report.status = r.gone ? 'gone' : changed ? 'updated' : 'unchanged';
      if (r.failed.length && r.problem) report.problem = r.problem;
      return report;
    } catch (e) {
      this.setSt(id, { ...prev, lastError: this.nowMs() });
      report.status = 'error';
      report.problem = classifyError(e, 'friend');
      return report;
    }
  }

  /** New map keys from the creator's feed go to my document (my feed is sealed to the current one). */
  private adoptKeys(l: LocalCommunity, st: MapReadState): void {
    if (l.creator === this.o.me()) return;
    const keys = st.members[l.creator]?.feed?.admin?.keys;
    if (!keys?.length) return;
    const patch: Record<string, string | number> = {};
    keys.forEach((k, i) => {
      if (!l.keys.some((x) => toB64Url(x) === k)) patch[`k:${k}`] = i + 1;
    });
    const current = keys[keys.length - 1]!;
    if (toB64Url(l.secret) !== current) patch.secret = current;
    // The creator's address may have moved (a signed redirect was followed).
    const loc = st.members[l.creator]?.location;
    if (loc && loc !== l.loc) patch.loc = loc;
    if (Object.keys(patch).length) this.o.store.editCommunity({ [l.id]: patch });
  }

  private async fetchAll(l: LocalCommunity, prev: MapReadState, budget: ByteBudget): Promise<{ state: MapReadState; gone: boolean; deleted?: string; failed: string[]; problem?: SyncProblem }> {
    const me = this.o.me();
    let keys = openingKeys(l);
    const members: Record<string, MemberReadState> = {};
    const failed: string[] = [];
    let problem: SyncProblem | undefined;
    // 1. The creator (the manifest). A failure here fails the read (nothing to merge against).
    let gone = false;
    if (l.creator !== me) {
      const c = await this.fetchMember(l, l.creator, prev.members[l.creator]?.location ?? l.loc, prev.members[l.creator] ?? null, keys, budget);
      members[l.creator] = c;
      // Only the creator's feed, from the index verified for the creator's key, can carry the deletion.
      if (c.feed?.deleted) return { state: { ...prev, members: {} }, gone: false, deleted: c.feed.deleted, failed: [] };
      gone = !c.feed;
      const extra = (c.feed?.admin?.keys ?? []).filter((k) => !l.keys.some((x) => toB64Url(x) === k));
      if (extra.length) {
        keys = [...keys, ...extra.map((k) => mapKeyPair(fromB64Url(k, 'map key', 32)))];
        // Feeds tried with fewer keys are tried again (their keysFp differs).
      }
    }
    // 2. Moderators, then 3. contributors they or the creator admitted (excluded ones are not read).
    for (const round of [1, 2]) {
      const s = this.merge(l, { ...prev, members });
      const want = s.members.filter((m) =>
        m.key !== me && m.key !== l.creator && m.loc && !(m.key in members) &&
        (round === 1 ? m.role === 'moderator' : m.role === 'member'),
      );
      await mapLimit(want, want.length, async (m) => {
        const p = prev.members[m.key] ?? null;
        try {
          members[m.key] = await this.fetchMember(l, m.key, p && p.location ? p.location : m.loc!, p, keys, budget);
        } catch (e) {
          if (e instanceof LimitError && e.scope === 'pass') throw e;
          failed.push(m.key);
          problem ??= classifyError(e, 'friend');
          if (p) members[m.key] = p; // keep their last copy
        }
      });
    }
    // Excluded contributors are not read any more; their last copy stays, for the history (marked)
    // and so that letting them back in restores their contributions at once.
    for (const m of this.merge(l, { ...prev, members }).members) {
      if (m.role === 'excluded' && !(m.key in members) && prev.members[m.key]) members[m.key] = prev.members[m.key]!;
    }
    return { state: { ...prev, members }, gone, failed, ...(problem && { problem }) };
  }

  private async fetchMember(l: LocalCommunity, key: string, location: string, prev: MemberReadState | null, keys: KeyPair[], budget: ByteBudget): Promise<MemberReadState> {
    const L = this.limits;
    const keysFp = keys.map((k) => toB64Url(k.publicKey)).sort().join(',');
    let adapter = this.o.readAdapter(location);
    const fresh = !!prev && this.nowMs() - prev.checkedAt < (this.o.fullCheckMs ?? 600_000) && prev.location === location && prev.keysFp === keysFp;
    let fi = await fetchHighestIndex(adapter, READ_MAJORS, fresh && prev.etag ? { [prev.path]: prev.etag } : {}, { maxBytes: L.indexBytes });
    if (!fi.changed && prev) return { ...prev, etag: fi.etag ?? prev.etag };
    if (!fi.changed) throw new NotFound(indexPath());
    const now = this.o.now?.();
    const verify = (bytes: Uint8Array, loc: string) =>
      verifyIndex(bytes, { expectedOwner: key, location: loc, ...(prev?.anchor && prev.location === loc && { lastSeen: prev.anchor }), ...(now && { now }) });
    let index: SignedIndex;
    try {
      index = verify(fi.index, location);
    } catch (e) {
      if (!(e instanceof StorageMovedError)) throw e;
      location = e.location;
      adapter = this.o.readAdapter(location);
      fi = await fetchHighestIndex(adapter, READ_MAJORS, {}, { maxBytes: L.indexBytes });
      if (!fi.changed) throw new NotFound(indexPath());
      index = verify(fi.index, location);
    }
    const anchor = indexAnchor(index);
    const base = { location, etag: fi.etag, path: fi.path, hash: anchor.hash, checkedAt: this.nowMs(), anchor, keysFp };
    if (prev && prev.hash === anchor.hash && prev.keysFp === keysFp) return { ...prev, ...base };
    const listed = index.packs.filter((p) => p.file.startsWith('packs/'));
    const packs: Record<string, PackSeen> = {};
    if (prev && prev.keysFp === keysFp) for (const p of listed) if (prev.packs[p.hash]) packs[p.hash] = prev.packs[p.hash]!;
    const need = listed.filter((p) => !packs[p.hash]);
    await mapLimit(need, need.length, (p) =>
      this.slots.run(async () => {
        let g;
        try {
          g = await adapter.get(p.file, { maxBytes: L.listPackBytes });
        } catch (e) {
          if (!(e instanceof TooLarge)) throw e;
          packs[p.hash] = { notFor: true };
          return;
        }
        if (!g) throw new NotFound(p.file);
        budget.take(g.data.length, p.file);
        let opened;
        try {
          opened = openPack(g.data, index, keys);
        } catch (e) {
          if (e instanceof DecryptionError && e.code === 'NO_MATCHING_KEY') {
            packs[p.hash] = { notFor: true };
            return;
          }
          throw e;
        }
        if (opened.file !== p.file) throw new DecryptionError(`${p.file}: the storage served another listed pack`, 'NOT_INDEXED');
        if (opened.type !== 'content') {
          packs[p.hash] = { notFor: true };
          return;
        }
        const { kind, body } = decodePayload(opened.payload, { maxBytes: L.placesPayloadBytes, budget });
        if (kind !== 'community') {
          packs[p.hash] = { notFor: true };
          return;
        }
        const feed = parseFeed(body);
        // Bound to this map and to its creator (a feed of another map sealed to a key I hold is ignored).
        if (feed.map !== l.uuid || feed.creator !== l.creator) {
          packs[p.hash] = { notFor: true };
          return;
        }
        packs[p.hash] = { feed };
      }),
    );
    // One feed per map per contributor: the first listed (by hash) if a storage lists several.
    let feed: CommunityFeed | null = null;
    for (const p of [...listed].sort((a, b) => (a.hash < b.hash ? -1 : 1))) {
      const f = packs[p.hash]?.feed;
      if (f) {
        feed = f;
        break;
      }
    }
    return { ...base, packs, feed };
  }

  // ------------------------------------------------------------------ the local cache

  /**
   * Shows the merged map in my cache as foreign saves (see the module comment); returns whether
   * anything changed. Runs after a read and after each of my edits (no network).
   */
  project(id: string): boolean {
    const l = this.local(id);
    if (!l) return false;
    if (l.hidden) {
      this.forget(id);
      return false;
    }
    const st = this.st(id);
    const s = this.merge(l, st);
    const name = s.name || l.name;
    const now = this.nowMs();
    const want = new Map<string, { owner: string; feature: PlaceFeature }>();
    const proj: Record<string, string> = {};
    const used = new Set<string>();
    const places = [...s.places.values()].sort((a, b) => (a.created.at < b.created.at ? -1 : a.created.at > b.created.at ? 1 : a.p < b.p ? -1 : 1));
    const names = new Map<string, string>();
    const mine = this.pendingIn(s, l);
    const pending: string[] = [];
    // A place of the map that is one of my own places (I added it, or reviewed it, from my place:
    // `linksIn`) shows on my place: one pin, my card (0.9.0-beta.49), never a second copy.
    const mineOf = new Map<string, string>();
    for (const [myPlace, link] of this.linksIn(id)) {
      const sv = this.o.store.repo.getMySaveForPlace(myPlace);
      if (sv && sv.deletedAt === null && !mineOf.has(link.p)) mineOf.set(link.p, myPlace);
    }
    for (const pl of places) {
      // A place linked to OSM shows on the OSM place (one card with friends' saves); two places of
      // the map linked to the same object: the older keeps it, the other stays on its own id.
      const my = mineOf.get(pl.p);
      const placeId = my && !used.has(my) ? my : pl.osm && !used.has(pl.osm) ? pl.osm : pl.p;
      used.add(placeId);
      proj[placeId] = pl.p;
      if (mine.has(pl.p) && placeId !== my) pending.push(placeId);
      const props: PlaceFeature['properties'] = {
        name: pl.name,
        ...(pl.cat && { category: pl.cat }),
        ...(pl.kind === 'zone' && { kind: 'zone' as const }),
        ...(pl.tags.length && { tags: pl.tags.slice(0, 32).map((t) => ({ ...t })) }),
        created: pl.created.at,
        updated: pl.updated.at,
      };
      want.set(saveIdFor(id, placeId), { owner: id, feature: { type: 'Feature', id: placeId, geometry: pl.geom, properties: props } });
      for (const r of pl.reviews) {
        // A visitor's review accepted by a moderator: a person of its own (their pseudonym), not the moderator.
        // Claimed by the visitor's account (guest.ts claims): that contributor's, like their own reviews.
        const owner = communityMemberOwner(id, r.claimedBy ?? (r.guest ? `${r.member}\nguest\n${r.name}` : r.member));
        names.set(owner, r.name);
        want.set(saveIdFor(owner, placeId), {
          owner,
          feature: {
            type: 'Feature',
            id: placeId,
            geometry: pl.geom,
            properties: {
              name: pl.name,
              ...(pl.cat && { category: pl.cat }),
              ...(pl.kind === 'zone' && { kind: 'zone' as const }),
              ...(r.comment && { comment: r.comment, comment_visibility: 'friends' as const }),
              ...(r.comment && r.lang && { comment_lang: r.lang }),
              // Their versions in other languages (minor 4), shown like a friend's.
              ...(r.comment && r.tr && Object.keys(r.tr).length && { comment_tr: { ...r.tr } }),
              ...(r.comment && r.tr && r.tra?.length && { comment_tr_auto: r.tra.filter((l) => l in r.tr!) }),
              // Their coup de cœur / to test: shown like a friend's ♥ / "not tested yet".
              ...(r.fav && { status: r.fav === 'love' ? ('favorite' as const) : ('to_try' as const) }),
              created: r.at,
              updated: r.at,
            },
          },
        });
      }
    }
    const repo = this.o.store.repo;
    const hashes: Record<string, string> = {};
    const valid = new Map<string, { owner: string; feature: PlaceFeature }>();
    for (const [saveId, w] of want) {
      try {
        // The same checks as any friend's feature (valid geometry, bounded strings…).
        const [parsed] = parseFeatureArray([w.feature], false, { friendsPack: true });
        hashes[saveId] = parsed!.hash;
        valid.set(saveId, w);
      } catch {
        // never shown: a feature the cache would refuse
      }
    }
    let changed = false;
    const removedPlaces: string[] = [];
    repo.transaction(() => {
      repo.upsertPerson({ id, displayName: name });
      for (const [owner, n] of names) if (repo.getPerson(owner)?.displayName !== n) repo.upsertPerson({ id: owner, displayName: n });
      for (const [saveId, w] of valid) {
        if (st.items[saveId] === hashes[saveId] && repo.getSave(saveId)) continue;
        repo.upsertForeignSave(toForeignSave(w.owner, w.feature, now));
        changed = true;
      }
      for (const saveId of Object.keys(st.items)) {
        if (valid.has(saveId)) continue;
        const sv = repo.getSave(saveId);
        repo.deleteForeignSave(saveId);
        if (sv) removedPlaces.push(sv.placeId);
        changed = true;
      }
      prunePlaces(this.o.store, removedPlaces);
      // Contributors without a review any more leave the people table.
      repo.db.run(`DELETE FROM people WHERE id LIKE ? AND is_me = 0 AND NOT EXISTS (SELECT 1 FROM saves s WHERE s.owner_id = people.id)`, [`${id}~%`]);
    });
    const { pending: before, ...rest } = this.st(id);
    if ((before ?? []).join('\n') !== pending.join('\n')) changed = true;
    this.setSt(id, { ...rest, items: hashes, proj, ...(pending.length > 0 && { pending }) });
    return changed;
  }

  /** Erases a map's places and reviews from my cache and its read state (unsubscribed). */
  forget(id: string): void {
    const repo = this.o.store.repo;
    const rows = repo.db.all<{ id: string; place_id: string }>(`SELECT id, place_id FROM saves WHERE owner_id = ? OR owner_id LIKE ?`, [id, `${id}~%`]);
    repo.transaction(() => {
      for (const r of rows) repo.deleteForeignSave(r.id);
      prunePlaces(this.o.store, rows.map((r) => r.place_id));
      repo.db.run(`DELETE FROM people WHERE (id = ? OR id LIKE ?) AND is_me = 0`, [id, `${id}~%`]);
    });
    const st = this.st(id);
    this.setSt(id, { ...st, items: {}, proj: {} });
  }
}

function randomBytes(n: number): Uint8Array {
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (!c?.getRandomValues) throw new Error('crypto.getRandomValues is not available');
  return c.getRandomValues(new Uint8Array(n));
}

/** A merged map's "Recent changes", newest first (counted operations only). */
export function recentChanges(s: CommunityState, limit = 100): (HistoryEntry & { p: string; place: string })[] {
  const out: (HistoryEntry & { p: string; place: string })[] = [];
  for (const [p, entries] of s.history) {
    const pl = s.places.get(p);
    if (!pl) continue;
    for (const e of entries) if (!e.ignored) out.push({ ...e, p, place: pl.name });
  }
  out.sort((a, b) => (a.at > b.at ? -1 : a.at < b.at ? 1 : a.opId > b.opId ? -1 : 1));
  return out.slice(0, limit);
}

/**
 * The public, read-only page of a community map (`/v#c.<map link>`, 0.9.0-beta.49): the map read
 * with the key of its link only, like a visitor's preview: no identity, no local database, nothing
 * written anywhere. Throws CommunityError (`gone`, `bad-request`), CommunityLinkError or the read's error.
 */
export async function readCommunityByLink(
  fragment: string,
  o: { readAdapter: (location: string) => StorageAdapter; limits?: Partial<SyncLimits>; now?: () => Date },
): Promise<{ id: string; link: CommunityLink; state: CommunityState; recent: (HistoryEntry & { p: string; place: string })[] }> {
  const none = () => {
    throw new Error('community: no local state on a public page');
  };
  const store = { community: () => null, communities: () => ({}), editCommunity: none } as unknown as DataStore;
  const mem = new Map<string, unknown>();
  const state = { get: (k: string) => mem.get(k) ?? null, set: (k: string, v: unknown) => void mem.set(k, v), delete: (k: string) => void mem.delete(k) } as unknown as SyncStateStore;
  const svc = new Communities({ store, state, readAdapter: o.readAdapter, me: () => '', myLocation: () => null, ...(o.limits && { limits: o.limits }), ...(o.now && { now: o.now }) });
  const r = await svc.readByLink(fragment);
  return { ...r, recent: recentChanges(r.state, 30) };
}
