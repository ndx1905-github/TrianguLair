/** Suggestions sent without an account, taken over by an account made in the same browser (carryOver.ts). */
import { describe, expect, it } from 'vitest';
import type { GuestInboxes, GuestMessage, MyRole, NewPlaceInput, Suggestion } from '@triangulair/sync';

import { reconcileKept, rememberAdmission, rememberGuestMap, guestState, type GuestSendResult } from '../viewer/guest';
import { carryOver, hasGuestState, type CarryOverDeps } from './carryOver';

const MAP = `community:${'M'.repeat(22)}`;
const UUID = 'U'.repeat(22);
const NOW = Date.UTC(2026, 11, 20);

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}

const place = (name: string): Suggestion => ({ v: 1, kind: 'place', name, lat: 45.76, lon: 4.83, text: `About ${name}`, from: 'Zoé', at: '2026-12-19' });
const ticket = (n: number) => ({ sid: `sid${String(n).padStart(17, '0')}`, tok: `tok${String(n).padStart(17, '0')}` });

/** This browser after three suggestions: one accepted (seen on the page), one waiting, one processed since. */
function browser() {
  const kv = memory();
  kv.setItem('tl-guest-pseudo', 'Zoé');
  rememberGuestMap(MAP, 'FRAGMENT', kv);
  const kept = [1, 2, 3].map((n) => ({ ...ticket(n), s: place(`Place ${n}`), sent: NOW - n * 1000, edits: 0 }));
  kv.setItem(`tl-guest:${MAP}`, JSON.stringify(kept));
  // The page saw #1 accepted (published under her pseudonym): its token stays for an account.
  reconcileKept(MAP, [ticket(1).sid], [{ kind: 'add', p: 'local:x', name: 'Zoé', lat: 45.76, lon: 4.83 }], kv, NOW);
  return kv;
}

function fakeDeps(opts: { drop: boolean; role?: MyRole; done?: string[] }) {
  const log: string[] = [];
  const sent: GuestMessage[] = [];
  let role: MyRole = opts.role ?? 'subscriber';
  const guests: GuestInboxes = { on: true, inboxes: [{ member: 'ed25519:mod', inbox: 'x25519:in', ...(opts.drop && { drop: { kind: 'webdav', url: 'https://drop.example/' } as never }) }], done: opts.done ?? [ticket(1).sid] };
  const deps: CarryOverDeps = {
    subscribe: async (f) => {
      log.push(`subscribe ${f}`);
      return MAP;
    },
    info: () => ({ role, guests, uuid: UUID, places: new Set(['local:x']) }),
    join: async (_id, pseudo) => {
      log.push(`join ${pseudo}`);
      role = 'pending';
      return 'JOINREQUEST0000000000';
    },
    joinRequestOf: () => 'JOINREQUEST0000000000',
    claim: (_id, toks) => {
      log.push(`claim ${toks.join(',')}`);
      return toks.length;
    },
    addPlace: (_id, input: NewPlaceInput) => void log.push(`add ${input.name} ${input.review?.comment ?? ''}`),
    review: (_id, p, r) => void log.push(`review ${p} ${r.comment ?? ''}`),
    deliver: async (_g, m): Promise<GuestSendResult> => {
      sent.push(m);
      return opts.drop ? { kind: 'sent' } : { kind: 'link', url: 'https://app.example/s#x', reason: 'noDrop' };
    },
    newTicket: () => ticket(9),
  };
  return { deps, log, sent };
}

describe('taking over suggestions sent without an account', () => {
  it('subscribes and contributes under the pseudonym, claims every token, turns waiting ones into my contributions, sends the join request with the ticket, then forgets', async () => {
    const kv = browser();
    rememberAdmission(MAP, 'A'.repeat(43), kv);
    const st = guestState(kv, NOW)!;
    expect(st.pseudo).toBe('Zoé');
    expect(st.maps[0]).toMatchObject({ mapId: MAP, fragment: 'FRAGMENT', approved: [ticket(1)], adm: 'A'.repeat(43) });
    expect(st.maps[0]!.pending.map((k) => k.sid)).toEqual([ticket(2).sid, ticket(3).sid]);

    // #3 was processed by a moderator after the page last looked: claimed, not turned into mine.
    const { deps, log, sent } = fakeDeps({ drop: true, done: [ticket(1).sid, ticket(3).sid] });
    const r = await carryOver(deps, { kv, profileName: 'ignored' });
    expect(r.maps).toEqual([{ id: MAP, claimed: 3, converted: 1, kept: 0, joinSent: true }]);
    expect(log).toEqual([
      'subscribe FRAGMENT',
      'join Zoé',
      `claim ${ticket(1).tok},${ticket(2).tok},${ticket(3).tok}`,
      'add Place 2 About Place 2',
    ]);
    // The waiting one is withdrawn from the moderators' inboxes with its token; then the join request, with the ticket.
    expect(sent.map((m) => [m.op, m.sid, m.tok])).toEqual([
      ['withdraw', ticket(2).sid, ticket(2).tok],
      ['join', ticket(9).sid, ticket(9).tok],
    ]);
    expect(sent[1]).toMatchObject({ map: UUID, j: 'JOINREQUEST0000000000', adm: 'A'.repeat(43), n: 'Zoé' });
    // Nothing of it stays in this browser (the pseudonym may: it only fills a field).
    expect([...kv.m.keys()].filter((k) => k !== 'tl-guest-pseudo')).toEqual([]);
    expect(hasGuestState(kv)).toBe(false);
  });

  it('without a drop, a waiting suggestion cannot be withdrawn: it stays as it is in this browser (editable on the page), claimed', async () => {
    const kv = browser();
    const { deps, log, sent } = fakeDeps({ drop: false, role: 'member' });
    const r = await carryOver(deps, { kv });
    expect(r.maps).toEqual([{ id: MAP, claimed: 3, converted: 0, kept: 2, joinSent: false }]);
    expect(log.some((l) => l.startsWith('join') || l.startsWith('add'))).toBe(false);
    expect(sent.every((m) => m.op === 'withdraw')).toBe(true);
    const st = guestState(kv, NOW)!;
    expect(st.maps[0]!.approved).toEqual([]);
    expect(st.maps[0]!.pending.map((k) => k.sid)).toEqual([ticket(2).sid, ticket(3).sid]);
  });

  it('nothing kept: nothing done', async () => {
    const { deps, log } = fakeDeps({ drop: true });
    expect(await carryOver(deps, { kv: memory() })).toEqual({ maps: [] });
    expect(log).toEqual([]);
  });
});
