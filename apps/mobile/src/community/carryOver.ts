/**
 * An account made in the browser that sent suggestions without an account (viewer/guest.ts) takes
 * them over (0.9.0-beta.54): the hosted guest's invitation (`/join`) or a first launch of the app on
 * the same origin. Once the identity, a storage and the recovery kit are there, for each map this
 * browser sent suggestions to:
 *
 * 1. the app subscribes to the map (its link was kept) and contributes under the pseudonym;
 * 2. every token this browser kept is **claimed** (signed claims in my feed, @triangulair/sync
 *    guest.ts): suggestions a moderator accepted, or accepts later, count as mine;
 * 3. each suggestion still waiting is withdrawn from the moderators' inboxes and becomes my own
 *    contribution (pending until I am admitted; I edit or withdraw it in the app like any other).
 *    One that could not be withdrawn (no drop answered) stays as it was, in this browser;
 * 4. my join request goes to the moderators' guest inboxes, with the admission ticket of an account
 *    request accepted "also as contributor of this map" (admitted without another question);
 * 5. what this browser kept goes (tokens, ticket, link).
 *
 * Pure apart from what `deps` does (unit-tested with fakes).
 */
import { communityUrl, guestTags, type GuestInboxes, type GuestMessage, type MyRole, type NewPlaceInput, type ReviewInput } from '@triangulair/sync';

import { forgetGuestMap, guestState, type GuestMapState, type GuestSendResult, type KeptSuggestion, type KV } from '../viewer/guest';

export interface CarryOverDeps {
  /** Subscribes (or reads again) by the map link; the map id, or null when it cannot be read. */
  subscribe(fragment: string): Promise<string | null>;
  info(id: string): { role: MyRole; guests: GuestInboxes; uuid: string; places: ReadonlySet<string> };
  /** Contribute under this pseudonym; my join request fragment. */
  join(id: string, pseudo: string): Promise<string>;
  joinRequestOf(id: string): string;
  claim(id: string, toks: readonly string[]): number;
  addPlace(id: string, input: NewPlaceInput): void;
  review(id: string, p: string, r: ReviewInput): void;
  deliver(guests: GuestInboxes, m: GuestMessage): Promise<GuestSendResult>;
  newTicket(): { sid: string; tok: string };
}

export interface CarryOverReport {
  maps: { id: string; claimed: number; converted: number; kept: number; joinSent: boolean }[];
}

const WRITERS: ReadonlySet<MyRole> = new Set(['creator', 'moderator', 'member']);

async function one(m: GuestMapState, pseudo: string, deps: CarryOverDeps, kv?: KV): Promise<CarryOverReport['maps'][number] | null> {
  const id = await deps.subscribe(m.fragment);
  if (!id) return null;
  let info = deps.info(id);
  let request: string;
  if (info.role === 'subscriber') request = await deps.join(id, pseudo);
  else request = WRITERS.has(info.role) ? '' : deps.joinRequestOf(id);
  info = deps.info(id);
  const done = new Set(info.guests.done);
  // Every token: accepted ones count as mine now, waiting ones if a moderator accepts them before my withdrawal.
  const claimed = deps.claim(id, [...m.approved.map((x) => x.tok), ...m.pending.map((k) => k.tok)]);
  const keep: KeptSuggestion[] = [];
  let converted = 0;
  for (const k of m.pending) {
    if (done.has(k.sid)) continue; // processed meanwhile: claimed above (accepted), or refused
    const s = k.s;
    if (s.kind === 'comment' && !info.places.has(s.place)) continue; // its place left the map
    const r = await deps.deliver(info.guests, { v: 1, map: info.uuid, sid: k.sid, tok: k.tok, op: 'withdraw' });
    if (r.kind !== 'sent') {
      keep.push(k);
      continue;
    }
    // What the visitor said with it (category, coup de cœur / to test, link, status) comes along.
    const x = k.x;
    const review: ReviewInput = { ...(s.text && { comment: s.text }), ...(x?.fav && { fav: x.fav }) };
    const hasReview = !!(review.comment || review.fav);
    if (s.kind === 'place' && s.lat !== undefined && s.lon !== undefined) {
      const tags = guestTags(x, []);
      const url = communityUrl(s.url);
      deps.addPlace(id, {
        name: s.name,
        geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
        ...(x?.cat && { category: x.cat }),
        ...(x?.osm && { osm: x.osm }),
        ...(tags.length && { tags }),
        ...(url && { url }),
        ...(x?.status && { status: x.status }),
        ...(hasReview && { review }),
      });
      converted++;
    } else if (s.kind === 'comment' && hasReview) {
      deps.review(id, s.place, review);
      converted++;
    }
  }
  let joinSent = false;
  if (request && info.guests.on && info.guests.inboxes.some((x) => x.drop)) {
    const r = await deps.deliver(info.guests, { v: 1, map: info.uuid, ...deps.newTicket(), op: 'join', j: request, ...(m.adm && { adm: m.adm }), ...(pseudo && { n: pseudo }) });
    joinSent = r.kind === 'sent';
  }
  forgetGuestMap(m.mapId, keep, kv);
  return { id, claimed, converted, kept: keep.length, joinSent };
}

/** Takes over what this browser kept (nothing when it kept nothing). */
export async function carryOver(deps: CarryOverDeps, opts: { profileName?: string; kv?: KV } = {}): Promise<CarryOverReport> {
  const st = guestState(opts.kv);
  const out: CarryOverReport = { maps: [] };
  if (!st) return out;
  const pseudo = (st.pseudo || opts.profileName || '').trim();
  for (const m of st.maps) {
    try {
      const r = await one(m, pseudo, deps, opts.kv);
      if (r) out.maps.push(r);
    } catch (e) {
      // Kept for the next launch (a map that cannot be read now, no network…).
      console.warn('Could not take over the suggestions sent without an account', e);
    }
  }
  return out;
}

/** Whether this browser keeps anything an account would take over. */
export function hasGuestState(kv?: KV): boolean {
  return guestState(kv) !== null;
}
