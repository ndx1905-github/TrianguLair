// SPDX-License-Identifier: MPL-2.0
/**
 * The state of a community map from its feeds (spec "Community maps"): pure and deterministic, so
 * every reader that holds the same feeds sees the same map, whatever order they were read in.
 *
 * **Who counts.** The creator's feed is the map's manifest: its `admin` names the map, its keys,
 * its moderators, the contributors it admitted, exclusions and reverts. Moderators (named by the
 * creator, and only while they are) add admissions, exclusions and reverts of their own, never
 * against the creator or another moderator. Writers are the creator, the moderators and every
 * admitted contributor that no exclusion names. A contributor nobody admitted yet is *pending*:
 * only their own app shows their contributions (to themselves).
 *
 * **Moderation.** An exclusion (not lifted) ignores every operation of that contributor: their
 * writes no longer count, past ones included. A revert rule (not lifted) ignores the operations of
 * one contributor dated at or after its `since` (all of them without `since`): "Undo their
 * contributions", "cut a branch". Nothing is deleted: ignored operations stay in the feeds and in
 * each place's history (marked), and lifting the rule brings them back.
 *
 * **Merge.** A place exists once a counted `add` names it (the earliest one if several do: a place
 * id is drawn at random by whoever adds it). Each field (name, geometry, category, OSM link) is
 * last-writer-wins over the counted operations, ordered by (date, author key, operation id); the
 * `add` sets all its fields at its date. Tags are last-writer-wins per tag name (case-insensitive),
 * reviews per (place, author): their latest review. A place whose `add` is ignored (reverted,
 * excluded author) is hidden, with everything others wrote on it, until that `add` counts again.
 * Operations dated more than 24 hours ahead are ignored until then (they would win every field).
 */
import { haversineM, nameSimilarity, representativePoint, type PlaceGeometry } from '@triangulair/data';
import type { DropTarget } from '../personal-links.ts';
import { verifyGuestClaim } from './guest.ts';
import { reviewSrc } from './feed.ts';
import { FUTURE_OP_MS, type CommunityFav, type CommunityStatus, type AdminDoc, type CommunityFeed, type CommunityOp, type CommunityTag, type MemberRef, type RevertRule } from './feed.ts';

export type MemberRole = 'creator' | 'moderator' | 'member' | 'pending' | 'excluded';

export interface CommunityMember {
  key: string;
  /** Their pseudonym (from their own feed; empty when not read yet). */
  name: string;
  role: MemberRole;
  /** Where their feed is (from the admission); absent for a pending contributor known only locally. */
  loc?: string;
  /** Who admitted them (creator or moderator key) and when. */
  admittedBy?: string;
  admittedAt?: string;
  /** Their per-map key (the creator seals its feed to it, so they learn new map keys). */
  box?: string;
  /** Active exclusion (by whom, when). */
  excludedBy?: string;
  excludedAt?: string;
  /** Revert rules naming them (active and lifted), with their author. */
  reverts: (RevertRule & { by: string })[];
  /** Counted operations / all operations read. */
  counted: number;
  total: number;
}

export interface CommunityReview {
  member: string;
  name: string;
  /** A suggestion without an account accepted by `member`: `name` is the visitor's pseudonym. */
  guest?: true;
  /** That suggestion claimed by the visitor's account (guest.ts claims): `name` is its pseudonym. */
  claimedBy?: string;
  /** That suggestion's claim key (guest.ts claims): the visitor's browser, which holds its token, can tell it is its own. */
  gk?: string;
  comment?: string;
  lang?: string;
  /** Their own opinion (minor 2): coup de cœur (`love`) or to test (`try`). */
  fav?: CommunityFav;
  /** Their versions of the comment in other languages (minor 4), and those made automatically. */
  tr?: Record<string, string>;
  tra?: string[];
  at: string;
}

export interface CommunityPlace {
  p: string;
  name: string;
  geom: PlaceGeometry;
  cat: string | null;
  osm: string | null;
  kind: 'place' | 'zone';
  tags: CommunityTag[];
  /** A link to the place (website, Google Maps, OpenStreetMap…), or null (minor 2). */
  url: string | null;
  /** Temporarily closed, closed for good, or null (minor 2). */
  status: CommunityStatus | null;
  /** How many contributors said coup de cœur / to test (from `reviews`). */
  favs: { love: number; try: number };
  created: { at: string; by: string };
  updated: { at: string; by: string };
  reviews: CommunityReview[];
  lat: number;
  lon: number;
}

export type HistoryAction = 'add' | 'name' | 'geom' | 'cat' | 'osm' | 'url' | 'status' | 'tag-on' | 'tag-off' | 'review';
/** Why an operation does not count. */
export type IgnoredBecause = 'reverted' | 'excluded' | 'pending' | 'future' | 'duplicate';

export interface HistoryEntry {
  opId: string;
  at: string;
  by: string;
  name: string;
  action: HistoryAction;
  /** Short detail: the new name, the tag name… */
  detail?: string;
  ignored?: IgnoredBecause;
  /** Accepted from a suggestion without an account: `name` is the visitor's pseudonym, `by` the moderator. */
  guest?: true;
  /** That suggestion claimed by the visitor's account (`name` is then its pseudonym, `g` the one it was sent under). */
  claimedBy?: string;
  g?: string;
}

/** Suggestions without an account (module guest.ts): where visitors send them, from the creator's and moderators' feeds. */
export interface GuestInboxes {
  /** Off when the creator turned them off, or before the creator's feed is read. */
  on: boolean;
  inboxes: { member: string; inbox: string; drop?: DropTarget }[];
  /** Suggestions already processed by the creator or a moderator. */
  done: string[];
}

export interface CommunityState {
  creator: string;
  name: string;
  /** Map keys from the creator's feed, oldest first (empty when it was not read). */
  keys: string[];
  members: CommunityMember[];
  places: Map<string, CommunityPlace>;
  history: Map<string, HistoryEntry[]>;
  guests: GuestInboxes;
}

export interface MergeInput {
  creator: string;
  /** Feeds by author key (the creator's included). */
  feeds: ReadonlyMap<string, CommunityFeed>;
  now: number;
  /** My key: my own operations count while I am pending (only my app shows them). */
  me?: string;
}

const EMPTY_ADMIN: AdminDoc = { members: [], excluded: [], reverts: [] };

interface Ordered {
  op: CommunityOp;
  by: string;
}
/** Date, then author, then an `add` before the edits made with it, then operation id. */
const order = (a: Ordered, b: Ordered) =>
  a.op.at < b.op.at ? -1 : a.op.at > b.op.at ? 1 : a.by < b.by ? -1 : a.by > b.by ? 1 :
  (a.op.t === 'add' ? 0 : 1) - (b.op.t === 'add' ? 0 : 1) || (a.op.id < b.op.id ? -1 : a.op.id > b.op.id ? 1 : 0);

export function mergeCommunity(input: MergeInput): CommunityState {
  const { creator, feeds } = input;
  const cfeed = feeds.get(creator);
  const cadmin = cfeed?.admin ?? EMPTY_ADMIN;
  const members = new Map<string, CommunityMember>();
  const member = (key: string): CommunityMember => {
    let m = members.get(key);
    if (!m) members.set(key, (m = { key, name: feeds.get(key)?.member.name ?? '', role: 'pending', reverts: [], counted: 0, total: 0, ...(feeds.get(key)?.member.box && { box: feeds.get(key)!.member.box! }) }));
    return m;
  };
  member(creator).role = 'creator';

  // Moderators: named by the creator; an exclusion by the creator removes them.
  const creatorExcl = new Map(cadmin.excluded.filter((x) => !x.lifted && x.key !== creator).map((x) => [x.key, x]));
  const moderators = new Map<string, MemberRef>();
  for (const m of cadmin.moderators ?? []) if (m.key !== creator && !creatorExcl.has(m.key) && !moderators.has(m.key)) moderators.set(m.key, m);
  for (const [k, ref] of moderators) {
    const m = member(k);
    m.role = 'moderator';
    m.loc = ref.loc;
    m.admittedBy = creator;
    m.admittedAt = ref.at;
  }
  const authority = (k: string) => k === creator || moderators.has(k);
  const admins: [string, AdminDoc][] = [[creator, cadmin], ...[...moderators.keys()].sort().map((k) => [k, feeds.get(k)?.admin ?? EMPTY_ADMIN] as [string, AdminDoc])];
  // A moderator acts on contributors only (never on the creator or another moderator).
  const canAct = (by: string, target: string) => target !== creator && (by === creator || !authority(target));

  // Admissions: the earliest one counts (its address and author).
  const admissions: (MemberRef & { by: string })[] = [];
  for (const [by, a] of admins) for (const r of a.members) if (!authority(r.key)) admissions.push({ ...r, by });
  admissions.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.by < y.by ? -1 : x.by > y.by ? 1 : 0));
  for (const r of admissions) {
    const m = member(r.key);
    if (m.role !== 'pending') continue;
    m.role = 'member';
    m.loc = r.loc;
    m.admittedBy = r.by;
    m.admittedAt = r.at;
  }
  // Exclusions.
  for (const [by, a] of admins) {
    for (const x of a.excluded) {
      if (x.lifted || !canAct(by, x.key)) continue;
      const m = member(x.key);
      if (m.role === 'excluded') continue;
      m.role = 'excluded';
      m.excludedBy = by;
      m.excludedAt = x.at;
    }
  }
  // Revert rules.
  const active = new Map<string, RevertRule[]>();
  for (const [by, a] of admins) {
    for (const r of a.reverts) {
      if (!canAct(by, r.key)) continue;
      member(r.key).reverts.push({ ...r, by });
      if (r.lifted) continue;
      let l = active.get(r.key);
      if (!l) active.set(r.key, (l = []));
      l.push(r);
    }
  }
  for (const [k, f] of feeds) {
    const m = member(k);
    if (f.member.name !== undefined) m.name = f.member.name;
    if (f.member.box !== undefined) m.box = f.member.box;
  }

  // Which operations count.
  const latest = new Date(input.now + FUTURE_OP_MS).toISOString();
  const all: (Ordered & { ignored?: IgnoredBecause })[] = [];
  for (const [by, f] of feeds) {
    const m = member(by);
    const rules = active.get(by) ?? [];
    for (const op of f.ops) {
      let ignored: IgnoredBecause | undefined;
      if (m.role === 'excluded') ignored = 'excluded';
      else if (m.role === 'pending' && by !== input.me) ignored = 'pending';
      else if (rules.some((r) => !r.since || op.at >= r.since)) ignored = 'reverted';
      else if (op.at > latest) ignored = 'future';
      all.push({ op, by, ...(ignored && { ignored }) });
      m.total++;
      if (!ignored) m.counted++;
    }
  }
  all.sort(order);

  // Claims of accepted suggestions (guest.ts): a claim key → the account that proved it holds the
  // suggestion's token. Only from feeds that count (and mine), like operations; a key two accounts
  // proved (they shared the token) is nobody's.
  const claimed = new Map<string, string | null>();
  for (const [by, f] of feeds) {
    const role = member(by).role;
    if (!f.member.claims?.length || role === 'excluded' || (role === 'pending' && by !== input.me)) continue;
    const uuid = f.map;
    for (const c of f.member.claims) {
      if (!verifyGuestClaim(c, uuid, by)) continue;
      const cur = claimed.get(c.k);
      claimed.set(c.k, cur === undefined || cur === by ? by : null);
    }
  }
  const claimOf = (op: CommunityOp): string | undefined => ((op.t === 'add' || op.t === 'review') && op.g && op.gk ? (claimed.get(op.gk) ?? undefined) : undefined);

  // Places: the earliest counted `add` of each id.
  const places = new Map<string, CommunityPlace>();
  const history = new Map<string, HistoryEntry[]>();
  const fieldAt = new Map<string, Ordered>(); // `${p}\n${field}` → last counted assignment
  const tagAt = new Map<string, Ordered & { on: boolean; tag: CommunityTag }>();
  const reviewAt = new Map<string, Ordered>();
  const trAt = new Map<string, Ordered>();
  const nameOf = (k: string) => member(k).name;
  for (const x of all) {
    const { op, by } = x;
    // A translation of someone's review is not an edit of the place: no history entry.
    if (op.t === 'tr') continue;
    let h = history.get(op.p);
    if (!h) history.set(op.p, (h = []));
    const g = op.t === 'add' || op.t === 'review' ? op.g : undefined;
    const cl = claimOf(op);
    const entry: HistoryEntry = {
      opId: op.id,
      at: op.at,
      by,
      name: (cl && nameOf(cl)) || (g ?? nameOf(by)),
      action: actionOf(op),
      ...(detailOf(op) !== undefined && { detail: detailOf(op)! }),
      ...(g && { guest: true as const }),
      ...(cl && { claimedBy: cl, g: g! }),
    };
    if (x.ignored) entry.ignored = x.ignored;
    if (!x.ignored && op.t === 'add') {
      if (places.has(op.p)) entry.ignored = 'duplicate';
      else {
        const pt = representativePoint(op.geom);
        places.set(op.p, {
          p: op.p,
          name: op.name,
          geom: op.geom,
          cat: op.cat ?? null,
          osm: op.osm ?? null,
          kind: op.kind === 'zone' ? 'zone' : 'place',
          tags: [],
          url: op.url ?? null,
          status: op.status ?? null,
          favs: { love: 0, try: 0 },
          created: { at: op.at, by },
          updated: { at: op.at, by },
          reviews: [],
          lat: pt.lat,
          lon: pt.lon,
        });
        for (const f of ['name', 'geom', 'cat', 'osm', 'url', 'status']) fieldAt.set(`${op.p}\n${f}`, x);
      }
    }
    h.push(entry);
  }
  // Everything else applies to existing places only, in order (last writer wins).
  for (const x of all) {
    if (x.ignored) continue;
    const { op, by } = x;
    const pl = places.get(op.p);
    if (!pl || op.t === 'add') continue;
    if (op.t === 'info') {
      const k = `${op.p}\n${op.f}`;
      const prev = fieldAt.get(k);
      if (prev && order(prev, x) > 0) continue;
      fieldAt.set(k, x);
      if (op.f === 'url') pl.url = op.v;
      else pl.status = op.v;
    } else if (op.t === 'set') {
      const k = `${op.p}\n${op.f}`;
      const prev = fieldAt.get(k);
      if (prev && order(prev, x) > 0) continue;
      fieldAt.set(k, x);
      if (op.f === 'name') pl.name = op.v;
      else if (op.f === 'geom') {
        pl.geom = op.v;
        const pt = representativePoint(op.v);
        pl.lat = pt.lat;
        pl.lon = pt.lon;
      } else if (op.f === 'cat') pl.cat = op.v;
      else pl.osm = op.v;
    } else if (op.t === 'tr') {
      // Latest per (place, review author, pseudonym, language), whoever wrote it.
      const k = `${op.p}\n${op.of}\n${op.g ?? ''}\n${op.lang}`;
      const prev = trAt.get(k);
      if (!prev || order(prev, x) <= 0) trAt.set(k, x);
    } else if (op.t === 'tag') {
      const k = `${op.p}\n${op.tag.name.trim().toLowerCase()}`;
      const prev = tagAt.get(k);
      if (!prev || order(prev, x) <= 0) tagAt.set(k, { ...x, on: op.on, tag: op.tag });
    } else {
      // A review accepted from a visitor is theirs, not the moderator's: one per (place, author, pseudonym).
      const k = `${op.p}\n${by}${op.g ? `\n${op.g}` : ''}`;
      const prev = reviewAt.get(k);
      if (!prev || order(prev, x) <= 0) reviewAt.set(k, x);
    }
    if (pl.updated.at < op.at || (pl.updated.at === op.at && pl.updated.by < by)) pl.updated = { at: op.at, by };
  }
  for (const [k, t] of [...tagAt].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!t.on) continue;
    places.get(k.slice(0, k.indexOf('\n')))?.tags.push(t.tag);
  }
  for (const [k, x] of [...reviewAt].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const op = x.op as Extract<CommunityOp, { t: 'review' }>;
    // A review without a comment or an opinion (an earlier version's rating alone) is no review.
    if (op.comment === undefined && op.fav === undefined) continue;
    const pl = places.get(k.slice(0, k.indexOf('\n')));
    if (!pl) continue;
    if (op.fav) pl.favs[op.fav]++;
    const cl = claimOf(op);
    pl.reviews.push({
      member: x.by,
      name: (cl && nameOf(cl)) || (op.g ?? nameOf(x.by)),
      ...(op.g && { guest: true as const }),
      ...(op.g && op.gk && { gk: op.gk }),
      ...(cl && { claimedBy: cl }),
      ...(op.comment !== undefined && { comment: op.comment }),
      ...(op.lang !== undefined && { lang: op.lang }),
      ...(op.fav !== undefined && { fav: op.fav }),
      ...(op.comment !== undefined && op.tr && { tr: { ...op.tr } }),
      ...(op.comment !== undefined && op.tr && op.tra?.length && { tra: [...op.tra] }),
      at: op.at,
    });
  }
  // Translations by contributors (`tr`, minor 4): on the review they name, while its comment is
  // still the one translated, never over a version of its author.
  for (const x of trAt.values()) {
    const op = x.op as Extract<CommunityOp, { t: 'tr' }>;
    const pl = places.get(op.p);
    const r = pl?.reviews.find((v) => v.member === op.of && (op.g ? v.guest && v.name === op.g : !v.guest) && v.comment !== undefined);
    if (!r || reviewSrc(r.comment!) !== op.src) continue;
    const primary = op.lang.split('-')[0]!;
    if (Object.keys(r.tr ?? {}).some((l) => l.split('-')[0] === primary)) continue;
    if (Object.keys(r.tr ?? {}).length >= 6) continue;
    r.tr = { ...(r.tr ?? {}), [op.lang]: op.text };
    r.tra = [...new Set([...(r.tra ?? []), op.lang])].sort();
  }
  for (const pl of places.values()) pl.reviews.sort((a, b) => (a.at > b.at ? -1 : a.at < b.at ? 1 : a.member < b.member ? -1 : a.member > b.member ? 1 : a.name < b.name ? -1 : 1));

  // Suggestions without an account: the creator's and the current moderators' inboxes.
  const guests: GuestInboxes = { on: !!cfeed && cadmin.guests !== false, inboxes: [], done: [] };
  const done = new Set<string>();
  for (const k of [creator, ...[...moderators.keys()].sort()]) {
    const gi = feeds.get(k)?.member.guest;
    if (!gi) continue;
    guests.inboxes.push({ member: k, inbox: gi.inbox, ...(gi.drop && { drop: gi.drop }) });
    for (const sid of gi.done ?? []) done.add(sid);
  }
  guests.done = [...done].sort();

  const roleRank: Record<MemberRole, number> = { creator: 0, moderator: 1, member: 2, pending: 3, excluded: 4 };
  return {
    creator,
    name: cadmin.name ?? '',
    keys: cadmin.keys ?? [],
    members: [...members.values()].sort((a, b) => roleRank[a.role] - roleRank[b.role] || (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : a.key < b.key ? -1 : 1)),
    places,
    history,
    guests,
  };
}

function actionOf(op: CommunityOp): HistoryAction {
  if (op.t === 'add') return 'add';
  if (op.t === 'set') return op.f;
  if (op.t === 'tag') return op.on ? 'tag-on' : 'tag-off';
  if (op.t === 'info') return op.f;
  return 'review';
}

function detailOf(op: CommunityOp): string | undefined {
  if (op.t === 'add') return op.name;
  if (op.t === 'set') return op.f === 'name' ? op.v : op.f === 'cat' || op.f === 'osm' ? (op.v ?? '') : undefined;
  if (op.t === 'tag') return op.tag.name;
  if (op.t === 'info') return op.v ?? '';
  return undefined;
}

// ------------------------------------------------------------------ the map's categories

/** A tag used on the map, with how many places carry it (`communityTagsByUse`). */
export interface CommunityTagUse extends CommunityTag {
  count: number;
}

/**
 * The map's categories: the tags its places carry (as shown on the map: colour, icon, parent),
 * most used first, then by name. A tag name is one tag whatever its case (the first spelling seen,
 * in place order, gives its looks).
 */
export function communityTagsByUse(places: Iterable<CommunityPlace>): CommunityTagUse[] {
  const by = new Map<string, CommunityTagUse>();
  for (const pl of places) {
    for (const t of pl.tags) {
      const k = t.name.trim().toLowerCase();
      const cur = by.get(k);
      if (cur) {
        cur.count++;
        if (!cur.color && t.color) cur.color = t.color;
        if (!cur.icon && t.icon) cur.icon = t.icon;
      } else by.set(k, { ...t, count: 1 });
    }
  }
  return [...by.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/**
 * The map's tag for an OpenStreetMap category (`amenity=cafe`): the tag most places of that
 * category carry in the map (the mapping its contributors already made), or null.
 */
export function communityTagForCategory(places: Iterable<CommunityPlace>, cat: string | null | undefined): CommunityTag | null {
  if (!cat) return null;
  const top = communityTagsByUse([...places].filter((pl) => pl.cat === cat))[0];
  if (!top) return null;
  const { count: _count, ...tag } = top;
  return tag;
}

// ------------------------------------------------------------------ duplicates

/**
 * The radius and name similarity of the import's duplicate rule (packages/import `plan.ts`:
 * `IMPORT_MERGE_RADIUS_M` = max(50, DEDUP_DEFAULTS.maxDistanceM) and DEDUP_DEFAULTS.minSimilarity),
 * with the same functions (`haversineM`, `nameSimilarity`), so a place proposed as "already in the
 * map" is exactly one the import would merge.
 */
export const COMMUNITY_DUPLICATE_RADIUS_M = 50;
export const COMMUNITY_DUPLICATE_SIMILARITY = 0.6;

export interface DuplicateCandidate {
  name: string;
  lat: number;
  lon: number;
  osm?: string | null;
  kind?: 'place' | 'zone';
}

/**
 * The place of the map that looks like `c` ("This place is already in the map: add my review"):
 * the same OpenStreetMap object, else the closest place within 50 m with a similar name (two
 * different OSM objects are never the same place). Null when there is none.
 */
export function findCommunityDuplicate(places: Iterable<CommunityPlace>, c: DuplicateCandidate): { place: CommunityPlace; reason: 'osm' | 'nearby'; distanceM: number } | null {
  let best: { place: CommunityPlace; reason: 'osm' | 'nearby'; distanceM: number; sim: number } | null = null;
  for (const pl of places) {
    const d = haversineM({ lat: c.lat, lon: c.lon }, { lat: pl.lat, lon: pl.lon });
    if (c.osm && pl.osm === c.osm) return { place: pl, reason: 'osm', distanceM: d };
    if (c.osm && pl.osm && pl.osm !== c.osm) continue;
    if ((c.kind ?? 'place') !== pl.kind) continue;
    if (!(d <= COMMUNITY_DUPLICATE_RADIUS_M)) continue;
    const sim = nameSimilarity(c.name, pl.name);
    if (sim < COMMUNITY_DUPLICATE_SIMILARITY) continue;
    if (!best || sim > best.sim || (sim === best.sim && d < best.distanceM)) best = { place: pl, reason: 'nearby', distanceM: d, sim };
  }
  return best ? { place: best.place, reason: best.reason, distanceM: best.distanceM } : null;
}
