/**
 * What's new (spec "Interface"): friends' activity since my last visit, built from the friend
 * reader's differences (`FriendReport.whatsNew`) after every sync pass. Only meaningful changes
 * (spec "Editing": a new comment, a switch to tried or favorite; not a tag color or a typo):
 * places added, comments, statuses, a friend's key change or move. The log lives in the sync
 * state (local database), so a remote wipe erases it with the rest.
 *
 * A friend's places added and edited (comment, tried / favorite) are one summary per friend
 * (kind `places`: « Anaïs : 4 ajouts · 2 modifications »), not one entry per place: while that
 * summary is unread, later passes merge into it (counts and time updated); once read, the next news
 * start a new one. New photos keep their own entry (thumbnails).
 *
 * My own places that may no longer exist according to OpenStreetMap (closed-place check, import)
 * are listed with them, and those not on OpenStreetMap that the weekly re-check may now find there
 * (osmLink/recheck.ts): they come from their own log (`closure/events.ts`, same local database).
 *
 * Seen is not handled: entries that ask me for something (`isActionable`: my places that may be
 * closed, those that may now be on OpenStreetMap) stay "to handle" (`toHandle`), and counted,
 * until I answer them (`answered`) or dismiss them ("Ignore", `dismiss`), whether or not I opened
 * What's new. Informational entries (friends' news) count only until What's new is left.
 *
 * Read, handled and ignored follow my account: each device builds its own log (entry ids are this
 * device's), but an entry has the same key on all my devices (`entryKey`: what it says, not when
 * this device saw it), and marking it read (leaving What's new), handled or ignored writes a mark
 * of that key in my document (`WhatsNewMarks`, root `accountMarks`): reading or ignoring it on one
 * device clears it on the others at their next sync. A friend's mark applies to the same news seen
 * within a week (`MARK_WINDOW_MS`: a later identical event is news again); my own entries carry the
 * answer they follow in their key (a flag raised again after "Still open" is new). A grouped entry
 * (a friend's first places, an import's flags) also marks each place, as another device may list
 * them one by one, and counts as marked once all of them are.
 *
 * Pure apart from the small key-value store and the marks it is given; unit-tested.
 */
import type { ClosureSignal } from '@triangulair/osm';
import type { FriendReport, SyncStateStore } from '@triangulair/sync';

import { ClosureEventLog } from '../closure/events';
import { shortHash } from '../data/accountSettings';

export type WhatsNewKind = 'places' | 'added' | 'comment' | 'status' | 'photo' | 'followed' | 'key' | 'moved' | 'identity' | 'closure' | 'closureImport' | 'osmFound' | 'mapDeleted' | 'hostedBy' | 'joined';

export interface WhatsNewEntry {
  id: string;
  owner: string;
  kind: WhatsNewKind;
  at: number;
  /** Place (none for key / moved). */
  placeId?: string;
  /** My save of that place (my own entries, kind `closure`): opens my card even if the place id changed since. */
  saveId?: string;
  /** Place name when recorded (it may leave the cache later). */
  name?: string;
  /** Their comment (added / comment). */
  comment?: string;
  /** Their status (status, or added with one). */
  status?: string;
  /** First read of someone: how many places, and which (capped); new photos: how many. */
  count?: number;
  placeIds?: string[];
  /** New photos (kind `photo`): their ids, for thumbnails. */
  mediaIds?: string[];
  /** A friend's summary (kind `places`): each place added or edited, oldest first. */
  items?: WhatsNewItem[];
  /** A friend's summary: when it was started (its window; `at` moves with each merge). */
  since?: number;
  /** One of my places may no longer exist (kind `closure`): the main reason, when known. */
  signal?: ClosureSignal;
  /**
   * Closure entries: I answered the flag since (on any of my devices: my answers are in my
   * document). Kept in the history, never counted as unread.
   */
  answered?: boolean;
}

/** One place of a friend's summary. */
export interface WhatsNewItem {
  placeId: string;
  /** Added in this summary, or edited (an added place edited later stays added). */
  change: 'added' | 'edited';
  /** Place name when recorded. */
  name?: string;
  /** Their comment: an added place's, or the new one of an edit. */
  comment?: string;
  /** Their status, when tried or favorite: an added place's, or the new one of an edit. */
  status?: string;
}

/** How many places a summary adds and edits. */
export function summaryCounts(e: Pick<WhatsNewEntry, 'items'>): { added: number; edited: number } {
  let added = 0;
  for (const i of e.items ?? []) if (i.change === 'added') added++;
  return { added, edited: (e.items?.length ?? 0) - added };
}

/**
 * Merges what a pass brought into a friend's unread summary (pure): a place already listed keeps
 * its place in the list, stays "added" if it was, and takes the newer name, comment and status.
 */
export function mergeItems(prev: readonly WhatsNewItem[], next: readonly WhatsNewItem[]): WhatsNewItem[] {
  const out = prev.map((i) => ({ ...i }));
  const at = new Map(out.map((i, n) => [i.placeId, n]));
  for (const i of next) {
    const n = at.get(i.placeId);
    if (n === undefined) {
      at.set(i.placeId, out.length);
      out.push({ ...i });
      continue;
    }
    const old = out[n]!;
    out[n] = { ...old, ...i, change: old.change === 'added' ? 'added' : i.change };
  }
  return out.slice(-MAX_IDS);
}

export type WhatsNewType = 'all' | 'places' | 'comments' | 'statuses' | 'photos' | 'people' | 'closures';

/** My own entries (not a friend's): no avatar, no friend chip. */
export function isOwnEntry(e: Pick<WhatsNewEntry, 'kind'>): boolean {
  return e.kind === 'closure' || e.kind === 'closureImport' || e.kind === 'osmFound';
}

/** Entries that ask me for an action (answer a closure flag, review possible OpenStreetMap links). */
export function isActionable(e: Pick<WhatsNewEntry, 'kind'>): boolean {
  return e.kind === 'closure' || e.kind === 'closureImport' || e.kind === 'osmFound';
}

/** Still to handle: actionable, neither answered nor dismissed (seen or not). */
export function needsAction(e: Pick<WhatsNewEntry, 'kind' | 'id' | 'answered'>, dismissed: ReadonlySet<string>): boolean {
  return isActionable(e) && !e.answered && !dismissed.has(e.id);
}

/**
 * The count on the map's bell and on the What's new row: the log's (entries to handle, unseen
 * informational ones) plus what waits for me elsewhere in What's new's "To handle" section (friend
 * requests, proposed translations, suggestions without an account on maps I moderate).
 */
export function attentionCount(o: { log: number; friendRequests?: number; proposals?: number; guestSuggestions?: number; personal?: number; kitCheck?: boolean; kitSave?: boolean }): number {
  const n = (x: number | undefined) => (Number.isFinite(x) && x! > 0 ? Math.floor(x!) : 0);
  // `personal`: one item « N lieux marqués personnels à vérifier » (osmLink/personal.ts), counted once.
  // `kitCheck`: « Vérifiez votre phrase de récupération » (app/kit.tsx), one item until checked.
  // `kitSave`: a hosted guest's « Enregistrez votre phrase de récupération », one item until saved.
  return n(o.log) + n(o.friendRequests) + n(o.proposals) + n(o.guestSuggestions) + (n(o.personal) > 0 ? 1 : 0) + (o.kitCheck ? 1 : 0) + (o.kitSave ? 1 : 0);
}

export interface RecordContext {
  now: number;
  /** People with nothing in my cache before this pass (their first places are grouped). */
  firstRead: ReadonlySet<string>;
  placeName(placeId: string): string | undefined;
  /** Their save of the place after the pass (comment within their visibility, status). */
  theirSave(owner: string, placeId: string): { comment: string; status: string | null } | undefined;
}

const LOG_KEY = 'app:whatsnew';
const VISIT_KEY = 'app:whatsnew:visit';
const DISMISSED_KEY = 'app:whatsnew:dismissed';
/** This device's read and ignored entries were written as marks (once). */
const MIGRATED_KEY = 'app:whatsnew:marks';
const MAX_DISMISSED = 1000;
const MAX_ENTRIES = 400;
const MAX_IDS = 500;
const MEANINGFUL_STATUS = new Set(['tried', 'favorite']);
/** A friend's news marked on one device counts for the same news recorded within this time on another. */
export const MARK_WINDOW_MS = 7 * 86_400_000;

type Kv = Pick<SyncStateStore, 'get' | 'set'>;

/** Read, handled, ignored. */
export type MarkFlag = 'r' | 'h' | 'i';

/** The marks shared by my devices (my document's `accountMarks`; key → when marked). */
export interface WhatsNewMarks {
  get(): Readonly<Record<string, number>>;
  add(keys: readonly string[], at: number): void;
}

/** The marks of my data store (packages/data `accountMarks`). */
export function storeMarks(store: { accountMarks(): Readonly<Record<string, number>>; addAccountMarks(keys: readonly string[], at?: number): void }): WhatsNewMarks {
  return { get: () => store.accountMarks(), add: (keys, at) => store.addAccountMarks(keys, at) };
}

/** My latest answer to each place's closure flag (synced), for the keys of my own entries. */
export type AnswerTimes = () => Readonly<Record<string, { decidedAt: string }>>;

/** The flag a closure entry belongs to: after which answer of mine it was raised. */
function generation(placeId: string, at: number, answers: Readonly<Record<string, { decidedAt: string }>>): string {
  const t = Date.parse(answers[placeId]?.decidedAt ?? '');
  if (!Number.isFinite(t)) return '0';
  return t <= at ? String(t) : `<${t}`;
}

const sorted = (ids: readonly string[] | undefined) => [...(ids ?? [])].sort().join(',');

/**
 * The same entry on all my devices (pure): what it says, never this device's id or time (my own
 * entries: the place and the answer the flag follows; a friend's: who, what, which place, the text).
 */
export function entryKey(e: WhatsNewEntry, answers: Readonly<Record<string, { decidedAt: string }>> = {}): string {
  switch (e.kind) {
    case 'closure':
      return `c|${e.placeId ?? ''}|${generation(e.placeId ?? '', e.at, answers)}`;
    case 'closureImport':
      return `ci|${sorted(e.placeIds)}`;
    case 'osmFound':
      return `o|${sorted(e.placeIds)}`;
    case 'added':
      // A place added is one event, whatever its comment then (a device may group it, `followed`).
      return addedKey(e.owner, e.placeId ?? '');
    case 'followed':
      return `followed|${e.owner}|${sorted(e.placeIds)}`;
    case 'places':
      // One summary window of one friend: reading it never marks the next one (a new window).
      return `places|${e.owner}|${e.since ?? e.at}`;
    default:
      return [e.kind, e.owner, e.placeId ?? '', e.comment ?? '', e.status ?? '', sorted(e.mediaIds), e.kind === 'mapDeleted' ? (e.name ?? '') : ''].join('|');
  }
}

const addedKey = (owner: string, placeId: string) => `added|${owner}|${placeId}`;
/** One place of a friend's summary: added (as `added` / `followed` say it), or that edit (its new text and status). */
const itemKey = (owner: string, i: WhatsNewItem) => (i.change === 'added' ? addedKey(owner, i.placeId) : `edited|${owner}|${i.placeId}|${i.comment ?? ''}|${i.status ?? ''}`);
/** The key of one of my closure flags (an import's place, ignored with it). */
const placeKey = (placeId: string, at: number, answers: Readonly<Record<string, { decidedAt: string }>>) => `c|${placeId}|${generation(placeId, at, answers)}`;

/**
 * The keys of what a grouped entry stands for, one per place: another device may show them one by
 * one (a friend's first places, `followed` / `added`; an import's flags, `closureImport` / `closure`).
 */
function memberKeys(e: WhatsNewEntry, answers: Readonly<Record<string, { decidedAt: string }>>): string[] {
  if (e.kind === 'followed') return (e.placeIds ?? []).map((id) => addedKey(e.owner, id));
  if (e.kind === 'closureImport') return (e.placeIds ?? []).map((id) => placeKey(id, e.at, answers));
  // A friend's summary: another device makes its own windows, over the same places.
  if (e.kind === 'places') return (e.items ?? []).map((i) => itemKey(e.owner, i));
  return [];
}

export const markKey = (flag: MarkFlag, key: string): string => `${flag}:${shortHash(key)}`;

export class WhatsNewLog {
  readonly closures: ClosureEventLog;

  constructor(
    private readonly kv: Kv,
    private readonly marks: WhatsNewMarks | null = null,
    private readonly answers: AnswerTimes = () => ({}),
  ) {
    this.closures = new ClosureEventLog(kv);
  }

  private markSet(): Readonly<Record<string, number>> {
    try {
      return this.marks?.get() ?? {};
    } catch {
      return {};
    }
  }

  private addMarks(keys: readonly string[], at: number): void {
    if (!this.marks || keys.length === 0) return;
    try {
      this.marks.add(keys, at);
    } catch (e) {
      console.warn("What's new: marks not written", e);
    }
  }

  /** Whether `e` carries the mark (a friend's: marked within the window of when this device saw it). */
  private has(flag: MarkFlag, e: WhatsNewEntry, m: Readonly<Record<string, number>>, answers: Readonly<Record<string, { decidedAt: string }>>): boolean {
    const applies = (t: number | undefined) => t !== undefined && (isOwnEntry(e) || t >= e.at - MARK_WINDOW_MS);
    if (applies(m[markKey(flag, entryKey(e, answers))])) return true;
    // A grouped entry whose places were all marked one by one (or with another group) on another device.
    const members = memberKeys(e, answers);
    return members.length > 0 && members.every((k) => applies(m[markKey(flag, k)]));
  }

  /** The marks `flag` writes for `e`: its own key, and those of the places it groups. */
  private keysOf(flag: MarkFlag, e: WhatsNewEntry, answers: Readonly<Record<string, { decidedAt: string }>>): string[] {
    return [entryKey(e, answers), ...memberKeys(e, answers)].map((k) => markKey(flag, k));
  }

  /** Friends' news and my places that may no longer exist, newest first (handled on another device: answered). */
  entries(): WhatsNewEntry[] {
    const own = this.closures.entries();
    const friends = this.friendEntries();
    const all = own.length === 0 ? friends : [...friends, ...own].sort((a, b) => b.at - a.at);
    const m = this.markSet();
    if (Object.keys(m).length === 0) return all;
    const answers = this.answers();
    return all.map((e) => (isActionable(e) && !e.answered && this.has('h', e, m, answers) ? { ...e, answered: true } : e));
  }

  /** Friends' news only (the log `record` writes). */
  friendEntries(): WhatsNewEntry[] {
    const v = this.kv.get<WhatsNewEntry[]>(LOG_KEY);
    return Array.isArray(v) ? v : [];
  }

  /** When What's new was last left on this device (0: never). */
  lastVisit(): number {
    return this.kv.get<number>(VISIT_KEY) ?? 0;
  }

  /** Ids of the entries read (here: before the last visit; on another device: marked read). */
  seenIds(): Set<string> {
    const v = this.lastVisit();
    const m = this.markSet();
    const answers = this.answers();
    return new Set(this.entries().filter((e) => e.at <= v || this.has('r', e, m, answers)).map((e) => e.id));
  }

  /** What's new was left: read here, and on all my devices (marks). */
  markVisited(at: number): void {
    this.kv.set(VISIT_KEY, at);
    const m = this.markSet();
    const answers = this.answers();
    const keys = this.entries()
      .filter((e) => e.at <= at && !this.has('r', e, m, answers))
      .flatMap((e) => this.keysOf('r', e, answers));
    this.addMarks(keys, at);
  }

  /** Entries dismissed with "Ignore" (kept in the history, no longer to handle), here or on another device. */
  dismissed(): Set<string> {
    const v = this.kv.get<string[]>(DISMISSED_KEY);
    const out = new Set(Array.isArray(v) ? v : []);
    const m = this.markSet();
    if (Object.keys(m).length === 0) return out;
    const answers = this.answers();
    for (const e of this.entries()) if (isActionable(e) && !out.has(e.id) && this.has('i', e, m, answers)) out.add(e.id);
    return out;
  }

  dismiss(id: string, at: number = Date.now()): void {
    const v = (this.kv.get<string[]>(DISMISSED_KEY) ?? []).filter((x) => x !== id);
    this.kv.set(DISMISSED_KEY, [id, ...v].slice(0, MAX_DISMISSED));
    const e = this.entries().find((x) => x.id === id);
    if (e) this.addMarks(this.ignoreKeys(e), at);
  }

  /** Ignoring an import's flags ignores each place's flag too (another device lists them one by one). */
  private ignoreKeys(e: WhatsNewEntry, answers = this.answers()): string[] {
    return this.keysOf('i', e, answers);
  }

  /** Handled (here or on another device): no longer to handle, kept in the history. */
  handle(id: string, at: number = Date.now()): void {
    const e = this.entries().find((x) => x.id === id);
    if (e) this.addMarks([markKey('h', entryKey(e, this.answers()))], at);
  }

  /**
   * Once per device: what this device read (before its last visit) and ignored before marks
   * existed becomes marks, so my other devices clear them too.
   */
  migrateMarks(now: number): void {
    if (!this.marks || this.kv.get<boolean>(MIGRATED_KEY) === true) return;
    const v = this.lastVisit();
    const d = new Set(this.kv.get<string[]>(DISMISSED_KEY) ?? []);
    const answers = this.answers();
    const keys: string[] = [];
    for (const e of this.entries()) {
      if (v > 0 && e.at <= v) keys.push(...this.keysOf('r', e, answers));
      if (d.has(e.id)) keys.push(...this.ignoreKeys(e, answers));
      if (e.answered && isActionable(e)) keys.push(markKey('h', entryKey(e, answers)));
    }
    this.addMarks(keys, now);
    this.kv.set(MIGRATED_KEY, true);
  }

  /** Entries still asking for an action, newest first: they stay until handled, even once seen. */
  toHandle(): WhatsNewEntry[] {
    const d = this.dismissed();
    return this.entries().filter((e) => needsAction(e, d));
  }

  /**
   * What the bell and the badges count: entries to handle (seen or not), plus informational entries
   * not read yet (here: newer than the last visit; on another device: not marked read).
   */
  unseen(): number {
    const d = this.dismissed();
    const seen = this.seenIds();
    return this.entries().filter((e) => needsAction(e, d) || (!isActionable(e) && !seen.has(e.id))).length;
  }

  /** Adds what a pass brought; returns the new entries. */
  record(reports: readonly FriendReport[], ctx: RecordContext): WhatsNewEntry[] {
    const fresh: WhatsNewEntry[] = [];
    const gone = new Set<string>();
    const summaries: { owner: string; items: WhatsNewItem[] }[] = [];
    let n = 0;
    const add = (e: Omit<WhatsNewEntry, 'id' | 'at'>) => fresh.push({ ...e, at: ctx.now, id: `${ctx.now.toString(36)}-${(n++).toString(36)}-${e.kind}` });
    for (const r of reports) {
      // A friend changed identity (theft of their primary device), followed by the engine.
      if (r.identityMove?.followed) add({ owner: r.identityMove.to, kind: 'identity' });
      if (r.status === 'error') continue;
      const owner = r.owner;
      if (r.keyChanged) add({ owner, kind: 'key' });
      if (r.movedTo) add({ owner, kind: 'moved' });
      const wn = r.whatsNew;
      for (const id of wn.removed) gone.add(`${owner} ${id}`);
      if (ctx.firstRead.has(owner) && wn.added.length > 1) {
        add({ owner, kind: 'followed', count: wn.added.length, placeIds: wn.added.slice(0, MAX_IDS) });
        continue;
      }
      const items: WhatsNewItem[] = [];
      for (const placeId of wn.added) {
        const s = ctx.theirSave(owner, placeId);
        items.push({
          placeId,
          change: 'added',
          ...opt('name', ctx.placeName(placeId)),
          ...opt('comment', s?.comment || undefined),
          ...opt('status', s?.status && MEANINGFUL_STATUS.has(s.status) ? s.status : undefined),
        });
      }
      for (const ch of wn.changed) {
        if (!ch.meaningful) continue;
        const s = ctx.theirSave(owner, ch.placeId);
        const comment = ch.fields.includes('comment') && s?.comment ? s.comment : undefined;
        const status = ch.fields.includes('status') && s?.status && MEANINGFUL_STATUS.has(s.status) ? s.status : undefined;
        if (comment === undefined && status === undefined) continue;
        items.push({ placeId: ch.placeId, change: 'edited', ...opt('name', ctx.placeName(ch.placeId)), ...opt('comment', comment), ...opt('status', status) });
      }
      if (items.length > 0) summaries.push({ owner, items: mergeItems([], items) });
      // New photos on a place already there (spec "Editing": "new photo" is meaningful).
      for (const p of wn.photos ?? []) {
        if (p.mediaIds.length === 0) continue;
        add({ owner, kind: 'photo', placeId: p.placeId, ...opt('name', ctx.placeName(p.placeId)), count: p.mediaIds.length, mediaIds: p.mediaIds.slice(0, 24) });
      }
    }
    if (fresh.length === 0 && gone.size === 0 && summaries.length === 0) return [];
    // A place that left their shared places takes its earlier news with it.
    let kept = this.friendEntries()
      .filter((e) => !(e.placeId && gone.has(`${e.owner} ${e.placeId}`)))
      .map((e) => (e.items && e.items.some((i) => gone.has(`${e.owner} ${i.placeId}`)) ? { ...e, items: e.items.filter((i) => !gone.has(`${e.owner} ${i.placeId}`)) } : e))
      .filter((e) => e.kind !== 'places' || (e.items?.length ?? 0) > 0);
    // One summary per friend while unread (here and on my other devices): merge into it (it moves
    // to the top, at this pass's time, and keeps its window); once read, a new window starts.
    const seen = summaries.length > 0 ? this.seenIds() : new Set<string>();
    const merged: WhatsNewEntry[] = [];
    for (const sm of summaries) {
      const prev = kept.find((e) => e.kind === 'places' && e.owner === sm.owner && !seen.has(e.id));
      if (prev) kept = kept.filter((e) => e !== prev);
      const e: WhatsNewEntry = prev
        ? { ...prev, at: ctx.now, items: mergeItems(prev.items ?? [], sm.items) }
        : { owner: sm.owner, kind: 'places', at: ctx.now, since: ctx.now, id: `${ctx.now.toString(36)}-${(n++).toString(36)}-places`, items: sm.items };
      merged.push(e);
    }
    this.kv.set(LOG_KEY, [...fresh.reverse(), ...merged, ...kept].slice(0, MAX_ENTRIES));
    return [...fresh, ...merged];
  }

  /**
   * Photos that left my cache (removed by their author, access lost, or dropped by a key renewal that
   * could not be done, review photos F-07) leave What's new as if they had never been added: their
   * ids go, and a "new photo" entry left without any goes too. Returns whether anything changed.
   */
  prunePhotos(exists: (mediaId: string) => boolean): boolean {
    let changed = false;
    const out: WhatsNewEntry[] = [];
    for (const e of this.friendEntries()) {
      if (e.kind !== 'photo' || !e.mediaIds) {
        out.push(e);
        continue;
      }
      const ids = e.mediaIds.filter(exists);
      if (ids.length === e.mediaIds.length) {
        out.push(e);
        continue;
      }
      changed = true;
      if (ids.length > 0) out.push({ ...e, mediaIds: ids, count: Math.max(0, (e.count ?? e.mediaIds.length) - (e.mediaIds.length - ids.length)) || ids.length });
    }
    if (changed) this.kv.set(LOG_KEY, out);
    return changed;
  }

  /**
   * A community map I followed was deleted by its creator (a verified tombstone): one informational
   * entry, its owner the map and `name` its name; the map's earlier news go.
   */
  mapDeleted(id: string, name: string, now: number): void {
    const e: WhatsNewEntry = { id: `${now.toString(36)}-${id}-mapDeleted`, owner: id, kind: 'mapDeleted', at: now, name };
    this.kv.set(LOG_KEY, [e, ...this.friendEntries().filter((x) => x.owner !== id && !x.owner.startsWith(`${id}~`))].slice(0, MAX_ENTRIES));
  }

  /** A friend's space on their Nextcloud became my storage by itself (hosted/hostOffers.ts): one informational entry. */
  hostedBy(owner: string, now: number): void {
    const e: WhatsNewEntry = { id: `${now.toString(36)}-${owner}-hostedBy`, owner, kind: 'hostedBy', at: now };
    this.kv.set(LOG_KEY, [e, ...this.friendEntries()].slice(0, MAX_ENTRIES));
  }

  /** Someone took a pre-accepted link of mine and is my friend now (contacts/service.ts): one informational entry. */
  joined(owner: string, now: number): void {
    if (this.friendEntries().some((e) => e.kind === 'joined' && e.owner === owner)) return;
    const e: WhatsNewEntry = { id: `${now.toString(36)}-${owner}-joined`, owner, kind: 'joined', at: now };
    this.kv.set(LOG_KEY, [e, ...this.friendEntries()].slice(0, MAX_ENTRIES));
  }

  /** Someone I no longer follow: their news go too. */
  forget(owner: string): void {
    this.kv.set(LOG_KEY, this.friendEntries().filter((e) => e.owner !== owner));
  }
}

function opt<K extends string, V>(k: K, v: V | undefined): { [P in K]?: V } {
  return (v === undefined ? {} : { [k]: v }) as { [P in K]?: V };
}

export function matchesType(e: WhatsNewEntry, type: WhatsNewType): boolean {
  switch (type) {
    case 'all':
      return true;
    case 'places':
      return e.kind === 'places' || e.kind === 'added' || e.kind === 'followed';
    case 'comments':
      return e.kind === 'comment' || (e.kind === 'added' && !!e.comment) || (e.kind === 'places' && !!e.items?.some((i) => i.comment));
    case 'statuses':
      return e.kind === 'status' || (e.kind === 'places' && !!e.items?.some((i) => i.change === 'edited' && i.status));
    case 'photos':
      return e.kind === 'photo';
    case 'people':
      return e.kind === 'key' || e.kind === 'moved' || e.kind === 'identity' || e.kind === 'joined';
    case 'closures':
      return isOwnEntry(e);
  }
}

export function filterEntries(entries: readonly WhatsNewEntry[], f: { type: WhatsNewType; owner: string | null }): WhatsNewEntry[] {
  return entries.filter((e) => matchesType(e, f.type) && (f.owner === null || e.owner === f.owner));
}

export interface DayGroup {
  /** Local calendar day, YYYY-MM-DD. */
  day: string;
  /** Days before today (0 today, 1 yesterday…). */
  daysAgo: number;
  entries: WhatsNewEntry[];
}

function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Newest day first, entries newest first (local time). */
export function groupByDay(entries: readonly WhatsNewEntry[], now: number): DayGroup[] {
  const today = new Date(now);
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const groups = new Map<string, DayGroup>();
  for (const e of [...entries].sort((a, b) => b.at - a.at)) {
    const d = new Date(e.at);
    const key = dayKey(d);
    let g = groups.get(key);
    if (!g) {
      const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      g = { day: key, daysAgo: Math.max(0, Math.round((midnight - start) / 86_400_000)), entries: [] };
      groups.set(key, g);
    }
    g.entries.push(e);
  }
  return [...groups.values()];
}

/** Places the "See on the map" button highlights. */
export function placesOf(entries: readonly WhatsNewEntry[]): string[] {
  const out = new Set<string>();
  for (const e of entries) {
    if (e.placeId) out.add(e.placeId);
    for (const id of e.placeIds ?? []) out.add(id);
    for (const i of e.items ?? []) out.add(i.placeId);
  }
  return [...out];
}
