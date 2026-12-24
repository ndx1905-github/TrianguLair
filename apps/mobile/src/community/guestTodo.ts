/**
 * What's new « À traiter »: one item per suggestion without an account and per join request
 * waiting in my guest inboxes of the maps I created or moderate (read by sync passes, src/sync/controller.ts
 * `refreshAllGuestSuggestions`). An item leaves when its suggestion is accepted or refused on any
 * of my devices (its files leave my guest inbox, and the map's `done` list is synced). Pure, unit-tested.
 */
import type { GuestJoin, GuestPending } from '@triangulair/sync';

export interface GuestTodo {
  /** Unique among the items (map and suggestion or request id). */
  key: string;
  mapId: string;
  map: string;
  kind: 'place' | 'comment' | 'join';
  /** The visitor's pseudonym (self-declared). */
  from: string;
  /** The place's name (a new place or the place commented), or '' for a join request. */
  what: string;
  /** The comment's text (a comment), or ''. */
  text: string;
  sid: string;
  /** When it was sent (ms, the sender's clock), or null. */
  at: number | null;
  /** The suggestion itself (for « Accepter » / « Refuser » from the item); absent for a join request. */
  pending?: GuestPending;
  join?: GuestJoin;
}

export function guestTodos(maps: readonly { id: string; name: string }[], pending: (mapId: string) => readonly GuestPending[], joins: (mapId: string) => readonly GuestJoin[]): GuestTodo[] {
  const out: GuestTodo[] = [];
  for (const m of maps) {
    for (const g of pending(m.id)) {
      const s = g.suggestion;
      out.push({
        key: `${m.id} ${g.sid}`,
        mapId: m.id,
        map: m.name,
        kind: s.kind,
        from: s.from ?? '',
        what: s.kind === 'place' ? s.name : (s.placeName ?? ''),
        text: s.kind === 'comment' ? s.text : '',
        sid: g.sid,
        at: g.received,
        pending: g,
      });
    }
    for (const j of joins(m.id)) out.push({ key: `${m.id} join ${j.sid}`, mapId: m.id, map: m.name, kind: 'join', from: j.name, what: '', text: '', sid: j.sid, at: null, join: j });
  }
  // Newest first; those without a date last, in their order.
  return out.map((t, i) => ({ t, i })).sort((a, b) => (b.t.at ?? -1) - (a.t.at ?? -1) || a.i - b.i).map((x) => x.t);
}

/** How many wait (the bell, the « Nouveautés » row, the app's icon). */
export function guestTodoCount(maps: readonly { id: string }[], pending: (mapId: string) => readonly GuestPending[], joins: (mapId: string) => readonly GuestJoin[]): number {
  return maps.reduce((n, m) => n + pending(m.id).length + joins(m.id).length, 0);
}
