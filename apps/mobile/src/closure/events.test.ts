import { describe, expect, it } from 'vitest';
import type { PlaceRecord } from '@triangulair/data';
import { assessClosure, closureTagsHash, osmSignals, type ClosureSignal, type OsmObservation, type UserResolution } from '@triangulair/osm';
import { MemoryStateStore } from '@triangulair/sync';

import { translate } from '../i18n/core';
import { en } from '../i18n/en';
import { fr } from '../i18n/fr';
import { attentionCount, filterEntries, isActionable, placesOf, WhatsNewLog, type WhatsNewEntry } from '../sync/whatsNew';
import { answeredNow, assessmentWith, isFlagSettled } from './glue';
import { ClosureEventLog, isNewFlag, mainSignal, MAX_CLOSURE_ENTRIES, onClosureEvents, OWN_ENTRY_OWNER, type Detection } from './events';

const DAY = 24 * 3600_000;
const T0 = Date.parse('2026-10-23T16:30:00Z');

const sig = (code: ClosureSignal['code'], reliability: ClosureSignal['reliability'], extra: Partial<ClosureSignal> = {}): ClosureSignal => ({
  code,
  reliability,
  source: 'osm',
  detail: code,
  observedAt: new Date(T0).toISOString(),
  ...extra,
});
const det = (placeId: string, name: string, signals: ClosureSignal[] = [sig('lifecycle_prefix', 'high', { data: { key: 'disused:amenity', value: 'restaurant' } })]): Detection => ({ placeId, name, signals });

describe('closed-place news (What’s new)', () => {
  it('one entry per newly flagged place, none while it stays flagged, a new one after "Still open"', () => {
    const log = new ClosureEventLog(new MemoryStateStore());
    let calls = 0;
    const off = onClosureEvents(() => calls++);
    const first = log.recordChecks([det('osm:node/1', 'Chez Paulette'), det('osm:node/2', 'Le Zinc')], {}, T0);
    expect(first.map((e) => [e.kind, e.placeId, e.name, e.at, e.owner])).toEqual([
      ['closure', 'osm:node/1', 'Chez Paulette', T0, OWN_ENTRY_OWNER],
      ['closure', 'osm:node/2', 'Le Zinc', T0, OWN_ENTRY_OWNER],
    ]);
    expect(first[0]!.signal?.code).toBe('lifecycle_prefix');
    expect(calls).toBe(1);

    // The next monthly check still flags them: nothing new.
    expect(log.recordChecks([det('osm:node/1', 'Chez Paulette'), det('osm:node/2', 'Le Zinc')], {}, T0 + 31 * DAY)).toEqual([]);
    expect(calls).toBe(1);
    // "Confirm closed" (never checked again anyway), or an answer older than the flag: still nothing.
    const closed = { 'osm:node/1': { decision: 'closed' as const, decidedAt: new Date(T0 + DAY).toISOString() } };
    expect(log.recordChecks([det('osm:node/1', 'Chez Paulette')], closed, T0 + 40 * DAY)).toEqual([]);
    const old = { 'osm:node/2': { decision: 'still_open' as const, decidedAt: new Date(T0 - DAY).toISOString() } };
    expect(log.recordChecks([det('osm:node/2', 'Le Zinc')], old, T0 + 40 * DAY)).toEqual([]);
    // "Still open", then flagged again later: a new entry, dated then.
    const open = { 'osm:node/2': { decision: 'still_open' as const, decidedAt: new Date(T0 + 2 * DAY).toISOString() } };
    const again = log.recordChecks([det('osm:node/2', 'Le Zinc')], open, T0 + 60 * DAY);
    expect(again.map((e) => [e.placeId, e.at])).toEqual([['osm:node/2', T0 + 60 * DAY]]);
    // ...and not a third time for the same answer.
    expect(log.recordChecks([det('osm:node/2', 'Le Zinc')], open, T0 + 90 * DAY)).toEqual([]);
    expect(log.entries().map((e) => e.placeId)).toEqual(['osm:node/2', 'osm:node/2', 'osm:node/1']);
    expect(calls).toBe(2);
    off();

    // No signal, or the same place twice in one batch: one entry at most.
    expect(log.recordChecks([det('osm:node/3', 'X', []), det('osm:node/4', 'Y'), det('osm:node/4', 'Y')], {}, T0).map((e) => e.placeId)).toEqual(['osm:node/4']);
  });

  it('an import: one grouped entry, or the place itself when there is one; flagged places are not repeated', () => {
    const log = new ClosureEventLog(new MemoryStateStore());
    log.recordChecks([det('osm:node/1', 'Chez Paulette')], {}, T0);
    const nearby = [sig('not_found_nearby', 'low', { data: { category: 'Restaurant' } })];
    const grouped = log.recordImport([det('osm:node/1', 'Chez Paulette'), det('local:a', 'Crêperie', nearby), det('local:b', 'Bistrot', nearby)], {}, T0 + DAY)!;
    expect(grouped).toMatchObject({ kind: 'closureImport', count: 2, placeIds: ['local:a', 'local:b'], at: T0 + DAY });
    expect(placesOf([grouped])).toEqual(['local:a', 'local:b']);
    const single = log.recordImport([det('local:a', 'Crêperie', nearby), det('local:c', 'Le Comptoir', nearby)], {}, T0 + 2 * DAY)!;
    expect(single).toMatchObject({ kind: 'closure', placeId: 'local:c', name: 'Le Comptoir' });
    expect(single.signal?.code).toBe('not_found_nearby');
    expect(log.recordImport([det('local:a', 'Crêperie', nearby)], {}, T0 + 3 * DAY)).toBeNull();
  });

  it('keeps the newest entries only', () => {
    const log = new ClosureEventLog(new MemoryStateStore());
    for (let i = 0; i < MAX_CLOSURE_ENTRIES + 20; i++) log.recordChecks([det(`osm:node/${i}`, `P${i}`)], {}, T0 + i);
    const all = log.entries();
    expect(all).toHaveLength(MAX_CLOSURE_ENTRIES);
    expect(all[0]!.placeId).toBe(`osm:node/${MAX_CLOSURE_ENTRIES + 19}`);
  });

  it('the reason is the most reliable signal, then the oldest', () => {
    const a = sig('opening_hours_removed', 'medium', { since: '2026-01-01T00:00:00Z' });
    const b = sig('deleted', 'high', { since: '2026-05-01T00:00:00Z' });
    const c = sig('lifecycle_tag', 'high', { since: '2026-03-01T00:00:00Z' });
    expect(mainSignal([a, b, c])).toBe(c);
    expect(mainSignal([])).toBeUndefined();
    expect(isNewFlag(undefined, undefined)).toBe(true);
    expect(isNewFlag(T0, { decision: 'still_open', decidedAt: 'nope' })).toBe(false);
  });

  it('seen is not handled: opening What’s new keeps a closure flag listed and counted until answered or ignored', () => {
    const kv = new MemoryStateStore();
    const wn = new WhatsNewLog(kv);
    wn.record(
      [{ owner: 'lea', status: 'updated', whatsNew: { added: ['p1'], changed: [], removed: [] }, downloaded: { packs: 0, bytes: 0 } } as never],
      { now: T0, firstRead: new Set(), placeName: () => 'Le Zinc', theirSave: () => undefined },
    );
    wn.closures.recordChecks([det('osm:node/1', 'Chez Paulette'), det('osm:node/2', 'Le Zinc')], {}, T0 + 1);
    expect(wn.unseen()).toBe(3);
    // What's new opened then left: the friend's news is read, the flags are still to handle.
    wn.markVisited(T0 + DAY);
    expect(wn.toHandle().map((e) => e.placeId)).toEqual(['osm:node/2', 'osm:node/1']);
    expect(wn.unseen()).toBe(2);
    expect(isActionable({ kind: 'added' })).toBe(false);
    // Answered on its card: handled, kept in the history.
    wn.closures.markAnswered({ 'osm:node/1': { decision: 'still_open', decidedAt: new Date(T0 + 2 * DAY).toISOString() } as never });
    expect(wn.toHandle().map((e) => e.placeId)).toEqual(['osm:node/2']);
    expect(wn.unseen()).toBe(1);
    // "Ignore": handled too, still in the history.
    wn.dismiss(wn.toHandle()[0]!.id);
    expect(wn.toHandle()).toEqual([]);
    expect(wn.unseen()).toBe(0);
    expect(wn.entries()).toHaveLength(3);
    // The bell and the row also count friend requests, proposals and guest suggestions.
    expect(attentionCount({ log: 1, friendRequests: 2, proposals: 1, guestSuggestions: 3 })).toBe(7);
    expect(attentionCount({ log: 0, friendRequests: -1, proposals: Number.NaN })).toBe(0);
    expect(attentionCount({ log: 0, kitCheck: true })).toBe(1);
    expect(attentionCount({ log: 2, kitCheck: false })).toBe(2);
  });

  it('What’s new lists them with friends’ news: newest first, unseen, the "Closed?" type, not a friend', () => {
    const kv = new MemoryStateStore();
    const wn = new WhatsNewLog(kv);
    wn.record(
      [{ owner: 'lea', status: 'updated', whatsNew: { added: ['p1'], changed: [], removed: [] }, downloaded: { packs: 0, bytes: 0 } } as never],
      { now: T0, firstRead: new Set(), placeName: () => 'Le Zinc', theirSave: () => undefined },
    );
    wn.markVisited(T0 + 1);
    wn.closures.recordChecks([det('osm:node/1', 'Chez Paulette')], {}, T0 + DAY);
    expect(wn.entries().map((e) => e.kind)).toEqual(['closure', 'places']);
    expect(wn.unseen()).toBe(1);
    expect(wn.friendEntries().map((e) => e.kind)).toEqual(['places']);
    expect(filterEntries(wn.entries(), { type: 'closures', owner: null }).map((e) => e.placeId)).toEqual(['osm:node/1']);
    expect(filterEntries(wn.entries(), { type: 'places', owner: null }).map((e) => e.kind)).toEqual(['places']);
    expect(filterEntries(wn.entries(), { type: 'all', owner: 'lea' }).map((e) => e.kind)).toEqual(['places']);
    // Friends' news recorded later do not swallow mine; forgetting a friend leaves mine.
    wn.record(
      [{ owner: 'lea', status: 'updated', whatsNew: { added: ['p2'], changed: [], removed: [] }, downloaded: { packs: 0, bytes: 0 } } as never],
      { now: T0 + 2 * DAY, firstRead: new Set(), placeName: () => 'Bistrot', theirSave: () => undefined },
    );
    wn.forget('lea');
    expect(wn.entries().map((e) => e.kind)).toEqual(['closure']);
    // Junk in the store is skipped.
    kv.set('app:whatsnew:closures', [null, { kind: 'added', at: 1 }, 'x']);
    expect(wn.closures.entries()).toEqual([]);
  });

  it('wording (French and English)', () => {
    expect(translate('fr', fr, en, 'wn.closure', { place: 'Chez Paulette' })).toBe('Votre lieu « Chez Paulette » n’existe peut-être plus d’après OpenStreetMap');
    expect(translate('en', en, en, 'wn.closure', { place: 'Chez Paulette' })).toBe('Your place “Chez Paulette” may no longer exist according to OpenStreetMap');
    expect(translate('fr', fr, en, 'wn.closureImport', { count: 3 })).toBe('3 lieux importés n’existent peut-être plus d’après OpenStreetMap');
    expect(translate('en', en, en, 'wn.type.closures')).toBe('Closed?');
  });
  it('places that may now be on OpenStreetMap (weekly re-check): one entry of mine, under "Closed?"', () => {
    const kv = new MemoryStateStore();
    const log = new ClosureEventLog(kv);
    expect(log.recordOsmFound([], T0)).toBeNull();
    const e = log.recordOsmFound([{ placeId: 'local:a', name: 'Kiosque' }, { placeId: 'local:b', name: 'Fontaine' }], T0)!;
    expect(e).toMatchObject({ kind: 'osmFound', owner: OWN_ENTRY_OWNER, count: 2, placeIds: ['local:a', 'local:b'], name: 'Kiosque, Fontaine' });
    const wn = new WhatsNewLog(kv);
    expect(filterEntries(wn.entries(), { type: 'closures', owner: null }).map((x) => x.kind)).toEqual(['osmFound']);
    expect(translate('fr', fr, en, 'whatsNew.osmFound', { count: 2, names: 'Kiosque, Fontaine' })).toBe('2 de mes lieux sont peut-être maintenant sur OpenStreetMap : Kiosque, Fontaine');
  });
});

describe('removing the entries of false flags', () => {
  it('drops the place\'s own entries and its id in grouped entries, and forgets it as flagged', () => {
    const log = new ClosureEventLog(new MemoryStateStore());
    log.recordChecks([det('osm:node/1', 'Café Imaginaire'), det('osm:node/2', 'Le Zinc')], {}, T0);
    log.recordImport([det('osm:node/1', 'Café Imaginaire', [sig('lifecycle_prefix', 'high')]), det('osm:node/3', 'Chez Nous'), det('osm:node/4', 'Le Coin')], { 'osm:node/1': { decision: 'still_open', decidedAt: new Date(T0 + 1).toISOString() } }, T0 + DAY);
    expect(log.removePlaces(['osm:node/1'])).toBe(1);
    const left = log.entries();
    expect(left.filter((e) => e.kind === 'closure').map((e) => e.placeId)).toEqual(['osm:node/2']);
    expect(left.find((e) => e.kind === 'closureImport')).toMatchObject({ placeIds: ['osm:node/3', 'osm:node/4'], count: 2 });
    expect(log.flagged()['osm:node/1']).toBeUndefined();
    // A real closure later gets its own entry again.
    expect(log.recordChecks([det('osm:node/1', 'Café Imaginaire')], {}, T0 + 2 * DAY)).toHaveLength(1);
    expect(log.removePlaces([])).toBe(0);
  });

  it('a check entry carries my save id', () => {
    const log = new ClosureEventLog(new MemoryStateStore());
    const [e] = log.recordChecks([{ ...det('osm:node/9', 'Le Zinc'), saveId: 'save-9' }], {}, T0);
    expect(e).toMatchObject({ placeId: 'osm:node/9', saveId: 'save-9' });
  });
});

describe('a confirmed closure or a "Still open" answer is never "To handle" again (v0.9.0-beta.55 bug)', () => {
  const PLACE = 'osm:node/42';
  const iso = (t: number) => new Date(t).toISOString();
  type Cache = Pick<PlaceRecord, 'status' | 'closedSignals'>;

  /** One OSM check of the place, as `checkPlaces` does it: `stale` is the answer read before the request. */
  function check(log: ClosureEventLog, obs: OsmObservation, at: number, stale: UserResolution | undefined, latest: UserResolution | undefined): { cache: Cache; fresh: WhatsNewEntry[] } {
    const signals = osmSignals(obs, undefined, new Date(at));
    const tagsHash = closureTagsHash(obs.kind === 'present' ? (obs.element.tags ?? {}) : null);
    const result = { signals, tagsHash, assessment: assessClosure(signals, stale, { tagsHash }) };
    const a = assessmentWith(result, latest);
    const answers: Record<string, UserResolution> = latest ? { [PLACE]: latest } : {};
    const fresh = a.status === 'maybe_closed' ? log.recordChecks([{ placeId: PLACE, name: 'X', signals: a.signals }], answers, at) : [];
    return { cache: { status: a.status, closedSignals: a.signals }, fresh };
  }
  const todo = (wn: WhatsNewLog, answers: Record<string, UserResolution>, cache: Cache) => {
    wn.closures.markAnswered(answers, () => isFlagSettled(cache as PlaceRecord, answers[PLACE]));
    return wn.toHandle().filter((e) => e.placeId === PLACE);
  };
  const gone: OsmObservation = { kind: 'deleted', deletedAt: iso(T0 - DAY) };

  it('confirm closure, then repeated OSM checks (even with an answer read before it arrived): no item', () => {
    const kv = new MemoryStateStore();
    const wn = new WhatsNewLog(kv);
    let r = check(wn.closures, gone, T0, undefined, undefined);
    expect(r.fresh).toHaveLength(1);
    const closed: UserResolution = { decision: 'closed', decidedAt: iso(T0 + DAY), tagsHash: closureTagsHash(null) };
    const answers = { [PLACE]: closed };
    expect(todo(wn, answers, { status: 'closed', closedSignals: r.cache.closedSignals })).toEqual([]);
    for (let i = 2; i < 6; i++) {
      // A device that read no answer before asking OSM (card opened, answer not synced yet).
      r = check(wn.closures, gone, T0 + i * 31 * DAY, undefined, closed);
      expect(r.cache.status).toBe('closed');
      expect(r.fresh).toEqual([]);
      expect(todo(wn, answers, r.cache)).toEqual([]);
    }
  });

  it('a stale item recorded after the confirmation leaves "To handle" on the next load', () => {
    const kv = new MemoryStateStore();
    const wn = new WhatsNewLog(kv);
    const closed: UserResolution = { decision: 'closed', decidedAt: iso(T0), tagsHash: closureTagsHash(null) };
    // What beta.55 stored: an entry dated after the answer (a check on a device without it yet).
    wn.closures.recordChecks([{ placeId: PLACE, name: 'X', signals: [sig('deleted', 'high')] }], {}, T0 + 5 * DAY);
    expect(wn.toHandle()).toHaveLength(1);
    expect(todo(wn, { [PLACE]: closed }, { status: 'closed', closedSignals: [] })).toEqual([]);
    expect(wn.unseen()).toBe(0);
    // With no answer in the map, the place cache (closed, applied from my other device) is enough.
    const wn2 = new WhatsNewLog(new MemoryStateStore());
    wn2.closures.recordChecks([{ placeId: PLACE, name: 'X', signals: [sig('deleted', 'high')] }], {}, T0);
    expect(todo(wn2, {}, { status: 'closed', closedSignals: [] })).toEqual([]);
  });

  it('a confirmed closure settles the place on my other devices, whatever OSM data they have', () => {
    const place = { status: 'maybe_closed', closedSignals: [sig('lifecycle_tag', 'high')], osmTags: { 'disused:amenity': 'cafe' } } as Pick<PlaceRecord, 'status' | 'closedSignals' | 'osmTags'>;
    const closed: UserResolution = { decision: 'closed', decidedAt: iso(T0 - DAY), tagsHash: closureTagsHash(null) };
    expect(answeredNow(place, closed, closureTagsHash(place.osmTags))?.status).toBe('closed');
  });

  it('"Still open": repeated checks with the same OSM state give no item; a material OSM change gives a new one', () => {
    const wn = new WhatsNewLog(new MemoryStateStore());
    const v1: OsmObservation = { kind: 'present', element: { type: 'node', id: 42, lat: 0, lon: 0, tags: { 'disused:amenity': 'cafe', name: 'X' } } as never };
    let r = check(wn.closures, v1, T0, undefined, undefined);
    expect(r.fresh).toHaveLength(1);
    const open: UserResolution = { decision: 'still_open', decidedAt: iso(T0 + DAY), tagsHash: closureTagsHash({ 'disused:amenity': 'cafe', name: 'X' }) };
    const answers = { [PLACE]: open };
    for (let i = 2; i < 5; i++) {
      // Only check_date changes: same closure state.
      const same: OsmObservation = { kind: 'present', element: { type: 'node', id: 42, lat: 0, lon: 0, tags: { 'disused:amenity': 'cafe', name: 'X', check_date: `2027-0${i}-01` } } as never };
      r = check(wn.closures, same, T0 + i * 31 * DAY, open, open);
      expect(r.fresh).toEqual([]);
      expect(todo(wn, answers, r.cache)).toEqual([]);
    }
    r = check(wn.closures, gone, T0 + 200 * DAY, open, open);
    expect(r.fresh).toHaveLength(1);
    expect(todo(wn, answers, r.cache).map((e) => e.at)).toEqual([T0 + 200 * DAY]);
  });

  it('"It reopened" after a confirmed closure: OSM flags apply again', () => {
    const wn = new WhatsNewLog(new MemoryStateStore());
    check(wn.closures, gone, T0, undefined, undefined);
    const closed: UserResolution = { decision: 'closed', decidedAt: iso(T0 + DAY), tagsHash: closureTagsHash(null) };
    expect(check(wn.closures, gone, T0 + 2 * DAY, closed, closed).fresh).toEqual([]);
    const reopened: UserResolution = { decision: 'still_open', decidedAt: iso(T0 + 3 * DAY), tagsHash: closureTagsHash({ amenity: 'cafe', name: 'X' }) };
    expect(isNewFlag(T0, reopened)).toBe(true);
    const r = check(wn.closures, gone, T0 + 40 * DAY, reopened, reopened);
    expect(r.fresh).toHaveLength(1);
    expect(todo(wn, { [PLACE]: reopened }, r.cache)).toHaveLength(1);
  });
});
