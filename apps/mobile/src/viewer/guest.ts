/**
 * Suggestions without an account on a community map's public page (`/v#c.…`; @triangulair/sync
 * community/guest.ts). The visitor types a pseudonym (required, remembered in this browser for next
 * time) and a place or a comment; the page seals it to the creator's and moderators' guest inboxes
 * (as published in their feeds) and uploads one file to each one's drop. Without any drop, or when
 * every upload fails, it gives a suggestion link (`/s#…`) to send to the map's creator.
 *
 * This browser keeps each suggestion's id and token (localStorage, never sent anywhere but sealed
 * inside the suggestion) so that the visitor can edit or withdraw it while it is pending, as long as
 * this browser remembers it. Every storage access is wrapped: a browser that refuses storage still
 * sends, without the edit and withdraw afterwards.
 *
 * **Pending, approved, refused** (`reconcileKept`): the page shows the suggestions this browser still
 * keeps as pending (a dashed pin, or "Awaiting approval" on the place's card), to this visitor only.
 * Once a moderator processed one (its id in a published `done` list), the page looks for it in the
 * published map: an entry marked with the visitor's pseudonym (an added place near the suggested
 * position, or a comment on that place) means approved, and the kept copy is dropped (it now shows
 * like any community content); none means refused: dropped too, and the page says so once.
 *
 * **Keeping them with an account** (0.9.0-beta.54): this browser also remembers the map's link
 * (`tl-guest-link:<map>`, listed in `tl-guest-maps`) and the tokens of its approved suggestions
 * (`tl-guest-ok:<map>`), so that an account made later in this same browser (the hosted guest's
 * invitation, or a first launch of the app on this origin) takes them over: community/carryOver.ts.
 *
 * Pure apart from `fetch` and the storage (both injectable), unit-tested.
 */
import {
  MAX_GUEST_EDITS,
  MAX_GUEST_INBOXES,
  MAX_GUEST_PENDING,
  SuggestionError,
  newGuestTicket,
  newInboxFile,
  s3DropFields,
  sealGuestMessage,
  type GuestDetails,
  type GuestInboxes,
  type GuestMessage,
  type GuestOp,
  type Suggestion,
} from '@triangulair/sync';
import type { FetchLike } from '@triangulair/storage';

import { suggestionLink } from './personal';

export const GUEST_PSEUDO_KEY = 'tl-guest-pseudo';
const GUEST_KEY = (mapId: string) => `tl-guest:${mapId}`;
/** The maps this browser sent suggestions to (their ids), and each one's link, approved tokens, admission ticket. */
export const GUEST_MAPS_KEY = 'tl-guest-maps';
const LINK_KEY = (mapId: string) => `tl-guest-link:${mapId}`;
const OK_KEY = (mapId: string) => `tl-guest-ok:${mapId}`;
const ADM_KEY = (mapId: string) => `tl-guest-adm:${mapId}`;
/** Approved suggestions whose tokens this browser keeps (for an account made later). */
export const MAX_GUEST_APPROVED = 50;
/** A suggestion this browser keeps is forgotten after this long (it can no longer be edited). */
export const GUEST_KEEP_MS = 90 * 86400_000;

export interface KeptSuggestion {
  sid: string;
  tok: string;
  s: Suggestion;
  /** Category, coup de cœur / to test, status… (GuestDetails), as last sent. */
  x?: GuestDetails;
  sent: number;
  edits: number;
}

export interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

function store(kv?: KV): KV | null {
  if (kv) return kv;
  try {
    return (globalThis as { localStorage?: KV }).localStorage ?? null;
  } catch {
    return null;
  }
}

export function rememberedPseudo(kv?: KV): string {
  try {
    return store(kv)?.getItem(GUEST_PSEUDO_KEY)?.slice(0, 60) ?? '';
  } catch {
    return '';
  }
}

export function rememberPseudo(pseudo: string, kv?: KV): void {
  try {
    store(kv)?.setItem(GUEST_PSEUDO_KEY, pseudo.trim().slice(0, 60));
  } catch {
    // storage refused: asked again next time
  }
}

/** The suggestions this browser sent to this map and still remembers (newest first, expired ones dropped). */
export function keptSuggestions(mapId: string, kv?: KV, now = Date.now()): KeptSuggestion[] {
  try {
    const raw = store(kv)?.getItem(GUEST_KEY(mapId));
    if (!raw) return [];
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return [];
    return list
      .filter((x): x is KeptSuggestion => !!x && typeof x === 'object' && typeof x.sid === 'string' && typeof x.tok === 'string' && typeof x.sent === 'number' && !!x.s && typeof x.s === 'object')
      .filter((x) => now - x.sent < GUEST_KEEP_MS)
      .slice(0, MAX_GUEST_PENDING);
  } catch {
    return [];
  }
}

function saveKept(mapId: string, list: KeptSuggestion[], kv?: KV): void {
  try {
    const s = store(kv);
    if (!s) return;
    if (list.length) s.setItem(GUEST_KEY(mapId), JSON.stringify(list.slice(0, MAX_GUEST_PENDING)));
    else s.removeItem(GUEST_KEY(mapId));
  } catch {
    // storage refused: this suggestion can no longer be edited from here
  }
}

/** What the published map holds from suggestions without an account (viewer/community.ts). */
export interface GuestPublished {
  kind: 'add' | 'review';
  /** The map's place id. */
  p: string;
  /** The visitor's pseudonym, as accepted. */
  name: string;
  lat: number;
  lon: number;
}

export interface Reconciled {
  pending: KeptSuggestion[];
  approved: KeptSuggestion[];
  refused: KeptSuggestion[];
}

/** An accepted place is looked for this close to the suggested position (the moderator may move it a little). */
export const APPROVED_NEAR_M = 150;

const norm = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase().slice(0, 40);

function metres(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const k = Math.PI / 180;
  const x = (b.lon - a.lon) * k * Math.cos(((a.lat + b.lat) / 2) * k);
  const y = (b.lat - a.lat) * k;
  return Math.sqrt(x * x + y * y) * 6_371_000;
}

/** Whether a processed suggestion shows in the published map (approved), else it was refused. */
export function isPublished(s: Suggestion, published: readonly GuestPublished[]): boolean {
  const from = norm(s.from ?? '');
  if (!from) return false;
  return published.some((x) => {
    if (norm(x.name) !== from) return false;
    if (s.kind === 'comment') return x.kind === 'review' && x.p === s.place;
    return s.lat !== undefined && s.lon !== undefined && metres(x, { lat: s.lat, lon: s.lon! }) <= APPROVED_NEAR_M;
  });
}

/**
 * Sorts this browser's suggestions for a map against the published one: still pending (kept), or
 * processed, approved or refused (both forgotten from now on: the caller says "refused" once).
 */
export function reconcileKept(mapId: string, done: readonly string[], published: readonly GuestPublished[], kv?: KV, now = Date.now()): Reconciled {
  const out: Reconciled = { pending: [], approved: [], refused: [] };
  const processed = new Set(done);
  for (const k of keptSuggestions(mapId, kv, now)) {
    if (!processed.has(k.sid)) out.pending.push(k);
    else if (isPublished(k.s, published)) out.approved.push(k);
    else out.refused.push(k);
  }
  if (out.approved.length || out.refused.length) saveKept(mapId, out.pending, kv);
  if (out.approved.length) {
    // Their tokens stay: an account made later in this browser claims them as its own.
    const ok = approvedTokens(mapId, kv);
    const add = out.approved.filter((k) => !ok.some((x) => x.sid === k.sid)).map((k) => ({ sid: k.sid, tok: k.tok, sent: k.sent }));
    if (add.length) setJson(OK_KEY(mapId), [...add, ...ok].slice(0, MAX_GUEST_APPROVED), kv);
  }
  return out;
}

// ------------------------------------------------------------------ what an account takes over (community/carryOver.ts)

function getJson(key: string, kv?: KV): unknown {
  try {
    const raw = store(kv)?.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

function setJson(key: string, v: unknown, kv?: KV): void {
  try {
    store(kv)?.setItem(key, JSON.stringify(v));
  } catch {
    // storage refused
  }
}

function remove(key: string, kv?: KV): void {
  try {
    store(kv)?.removeItem(key);
  } catch {
    // fine
  }
}

/** Tokens of this browser's approved suggestions to a map. */
export function approvedTokens(mapId: string, kv?: KV, now = Date.now()): { sid: string; tok: string; sent: number }[] {
  const v = getJson(OK_KEY(mapId), kv);
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is { sid: string; tok: string; sent: number } => !!x && typeof x.sid === 'string' && typeof x.tok === 'string' && typeof x.sent === 'number' && now - x.sent < GUEST_KEEP_MS).slice(0, MAX_GUEST_APPROVED);
}

/** Remembers a map this browser sends suggestions to (its link: an account made here later subscribes to it). */
export function rememberGuestMap(mapId: string, mapFragment: string, kv?: KV): void {
  if (!/^community:[A-Za-z0-9_-]{22}$/.test(mapId) || !/^[A-Za-z0-9_-]{1,1024}$/.test(mapFragment)) return;
  const maps = guestMaps(kv);
  if (!maps.includes(mapId)) setJson(GUEST_MAPS_KEY, [mapId, ...maps].slice(0, 20), kv);
  try {
    store(kv)?.setItem(LINK_KEY(mapId), mapFragment);
  } catch {
    // storage refused
  }
}

export function guestMaps(kv?: KV): string[] {
  const v = getJson(GUEST_MAPS_KEY, kv);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && /^community:[A-Za-z0-9_-]{22}$/.test(x)) : [];
}

/** The admission ticket an accepted account request carried for this map (hosted/requests.ts). */
export function rememberAdmission(mapId: string, adm: string, kv?: KV): void {
  try {
    store(kv)?.setItem(ADM_KEY(mapId), adm);
  } catch {
    // storage refused: the join request then waits for the moderator
  }
}

export interface GuestMapState {
  mapId: string;
  /** The map link fragment (`/c#…`). */
  fragment: string;
  pending: KeptSuggestion[];
  approved: { sid: string; tok: string }[];
  adm: string | null;
}

/** What this browser keeps of its suggestions without an account, per map (null: nothing). */
export function guestState(kv?: KV, now = Date.now()): { pseudo: string; maps: GuestMapState[] } | null {
  const maps: GuestMapState[] = [];
  for (const mapId of guestMaps(kv)) {
    let fragment: string | null = null;
    let adm: string | null = null;
    try {
      fragment = store(kv)?.getItem(LINK_KEY(mapId)) ?? null;
      adm = store(kv)?.getItem(ADM_KEY(mapId)) ?? null;
    } catch {
      fragment = null;
    }
    if (!fragment) continue;
    const pending = keptSuggestions(mapId, kv, now);
    const approved = approvedTokens(mapId, kv, now).map(({ sid, tok }) => ({ sid, tok }));
    if (!pending.length && !approved.length && !adm) continue;
    maps.push({ mapId, fragment, pending, approved, adm: adm && /^[A-Za-z0-9_-]{43}$/.test(adm) ? adm : null });
  }
  return maps.length ? { pseudo: rememberedPseudo(kv), maps } : null;
}

/** Taken over by an account: the approved tokens and the ticket go; pending ones kept only when `keep` lists them. */
export function forgetGuestMap(mapId: string, keep: readonly KeptSuggestion[] = [], kv?: KV): void {
  remove(OK_KEY(mapId), kv);
  remove(ADM_KEY(mapId), kv);
  saveKept(mapId, [...keep], kv);
  if (keep.length) return;
  remove(LINK_KEY(mapId), kv);
  const maps = guestMaps(kv).filter((x) => x !== mapId);
  if (maps.length) setJson(GUEST_MAPS_KEY, maps, kv);
  else remove(GUEST_MAPS_KEY, kv);
}

export type GuestSendResult =
  | { kind: 'sent' }
  | { kind: 'link'; url: string }
  | { kind: 'tooLarge' }
  | { kind: 'invalid' }
  | { kind: 'tooMany' }
  | { kind: 'off' };

/** Uploads one sealed file to one drop; true when the storage took it. */
async function upload(f: FetchLike, d: NonNullable<GuestInboxes['inboxes'][number]['drop']>, sealed: Uint8Array, now?: number): Promise<boolean> {
  const file = newInboxFile(now);
  try {
    const body = new Blob([sealed as BlobPart], { type: 'application/octet-stream' });
    let res: Response;
    if (d.kind === 'webdav') {
      res = await f(d.url + file, { method: 'PUT', body, credentials: 'omit', referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/octet-stream' } });
    } else {
      const form = new FormData();
      for (const [k, v] of s3DropFields(d, file)) form.append(k, v);
      form.append('file', body, file);
      res = await f(d.url, { method: 'POST', body: form, credentials: 'omit', referrerPolicy: 'no-referrer' });
    }
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Seals one message to every inbox (at most MAX_GUEST_INBOXES, the creator's first) and uploads it
 * to each drop. Sent when at least one drop took it; else a suggestion link sealed to the creator's
 * inbox (the first one).
 */
export async function deliver(guests: GuestInboxes, m: GuestMessage, appOrigin: string, opts: { fetch?: FetchLike; now?: number }): Promise<GuestSendResult> {
  if (!guests.on || guests.inboxes.length === 0) return { kind: 'off' };
  const targets = guests.inboxes.slice(0, MAX_GUEST_INBOXES);
  let sealed: Uint8Array[];
  try {
    sealed = targets.map((t) => sealGuestMessage(m, t.inbox));
  } catch (e) {
    if (e instanceof SuggestionError) return { kind: e.problem === 'tooLarge' ? 'tooLarge' : 'invalid' };
    throw e;
  }
  const f: FetchLike = opts.fetch ?? ((i, init) => globalThis.fetch(i, init));
  const ok = await Promise.all(targets.map((t, i) => (t.drop ? upload(f, t.drop, sealed[i]!, opts.now) : Promise.resolve(false))));
  if (ok.some(Boolean)) return { kind: 'sent' };
  return { kind: 'link', url: suggestionLink(sealed[0]!, appOrigin) };
}

/** A new suggestion: sent, and remembered by this browser (to edit or withdraw it later). */
export async function sendGuestSuggestion(
  mapId: string,
  uuid: string,
  guests: GuestInboxes,
  s: Suggestion,
  appOrigin: string,
  opts: { fetch?: FetchLike; now?: number; kv?: KV; x?: GuestDetails | null; mapFragment?: string } = {},
): Promise<GuestSendResult> {
  const kept = keptSuggestions(mapId, opts.kv, opts.now).filter((k) => !guests.done.includes(k.sid));
  if (kept.length >= MAX_GUEST_PENDING) return { kind: 'tooMany' };
  const t = newGuestTicket();
  const x = opts.x ?? undefined;
  const r = await deliver(guests, { v: 1, map: uuid, ...t, op: 'new', s, ...(x && { x }) }, appOrigin, opts);
  if (r.kind === 'sent' || r.kind === 'link') {
    if (s.from) rememberPseudo(s.from, opts.kv);
    if (opts.mapFragment) rememberGuestMap(mapId, opts.mapFragment, opts.kv);
    saveKept(mapId, [{ ...t, s, ...(x && { x }), sent: opts.now ?? Date.now(), edits: 0 }, ...kept], opts.kv);
  }
  return r;
}

/** Edits (`s`) or withdraws (no `s`) a suggestion this browser remembers. */
export async function changeGuestSuggestion(
  mapId: string,
  uuid: string,
  guests: GuestInboxes,
  sid: string,
  s: Suggestion | null,
  appOrigin: string,
  opts: { fetch?: FetchLike; now?: number; kv?: KV; x?: GuestDetails | null } = {},
): Promise<GuestSendResult> {
  const kept = keptSuggestions(mapId, opts.kv, opts.now);
  const k = kept.find((x) => x.sid === sid);
  if (!k || guests.done.includes(sid)) return { kind: 'invalid' };
  if (s && k.edits >= MAX_GUEST_EDITS) return { kind: 'tooMany' };
  const op: GuestOp = s ? 'edit' : 'withdraw';
  const x = opts.x ?? undefined;
  const r = await deliver(guests, { v: 1, map: uuid, sid, tok: k.tok, op, ...(s && { s }), ...(s && x && { x }) }, appOrigin, opts);
  if (r.kind === 'sent' || r.kind === 'link') {
    const edited = (y: KeptSuggestion): KeptSuggestion => {
      const { x: _old, ...rest } = y;
      return { ...rest, s: s!, ...(x && { x }), edits: y.edits + 1 };
    };
    saveKept(mapId, s ? kept.map((y) => (y.sid === sid ? edited(y) : y)) : kept.filter((y) => y.sid !== sid), opts.kv);
  }
  return r;
}
