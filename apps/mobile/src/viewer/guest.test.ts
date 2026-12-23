/** Suggestions without an account from a community map's public page: sending, edit and withdraw with the browser's token. */
import { formatKey, generateX25519KeyPair, ready } from '@triangulair/crypto';
import { communityReady, openGuestMessage, parseSuggestionLinkFragment, type GuestInboxes, type Suggestion } from '@triangulair/sync';
import { beforeAll, describe, expect, it } from 'vitest';

import { GUEST_KEEP_MS, GUEST_PSEUDO_KEY, changeGuestSuggestion, keptSuggestions, reconcileKept, rememberedPseudo, sendGuestSuggestion, type GuestPublished } from './guest';

beforeAll(async () => {
  await ready();
  await communityReady();
});

const UUID = 'AAAAAAAAAAAAAAAAAAAAAA';
const MAP = `community:${UUID}`;
const s: Suggestion = { v: 1, kind: 'place', name: 'Chez Zoé', lat: 45.76, lon: 4.83, from: 'Zoé', at: '2026-12-23' };

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}
function mock(ok = true) {
  const bodies: { url: string; body: Uint8Array }[] = [];
  const f = async (url: RequestInfo | URL, init?: RequestInit) => {
    bodies.push({ url: String(url), body: new Uint8Array(await (init!.body as Blob).arrayBuffer()) });
    return new Response(null, { status: ok ? 201 : 507 });
  };
  return { f, bodies };
}

describe('suggestions without an account (public page)', () => {
  let creator: ReturnType<typeof generateX25519KeyPair>;
  let mod: ReturnType<typeof generateX25519KeyPair>;
  beforeAll(() => {
    creator = generateX25519KeyPair();
    mod = generateX25519KeyPair();
  });
  const guests = (over: Partial<GuestInboxes> = {}): GuestInboxes => ({
    on: true,
    inboxes: [
      { member: 'ed25519:c', inbox: formatKey('x25519', creator.publicKey), drop: { kind: 'webdav', url: 'https://cloud.example.org/public.php/dav/files/tokC/' } },
      { member: 'ed25519:m', inbox: formatKey('x25519', mod.publicKey), drop: { kind: 'webdav', url: 'https://cloud.example.org/public.php/dav/files/tokM/' } },
    ],
    done: [],
    ...over,
  });

  it('sends the category, coup de cœur / to test and status with the suggestion, and keeps them for an edit', async () => {
    const kv = memory();
    const { f, bodies } = mock();
    const x = { tags: [{ name: 'Boulangerie' }], other: 'Viennoiseries', fav: 'love' as const, status: 'temp' as const };
    expect(await sendGuestSuggestion(MAP, UUID, guests(), s, 'https://app.example/', { fetch: f, kv, x })).toEqual({ kind: 'sent' });
    const first = openGuestMessage(bodies[0]!.body, creator, UUID);
    expect(first.x).toEqual(x);
    expect(keptSuggestions(MAP, kv)[0]!.x).toEqual(x);
    // An edit without the opinion: sent and kept without it.
    await changeGuestSuggestion(MAP, UUID, guests(), first.sid, s, 'https://app.example/', { fetch: f, kv, x: { tags: [{ name: 'Boulangerie' }] } });
    expect(openGuestMessage(bodies[2]!.body, creator, UUID).x).toEqual({ tags: [{ name: 'Boulangerie' }] });
    expect(keptSuggestions(MAP, kv)[0]!.x).toEqual({ tags: [{ name: 'Boulangerie' }] });
  });

  it('seals one file per inbox, remembers the pseudonym and the token; edit and withdraw carry the same token', async () => {
    const kv = memory();
    const { f, bodies } = mock();
    expect(await sendGuestSuggestion(MAP, UUID, guests(), s, 'https://app.example/', { fetch: f, kv })).toEqual({ kind: 'sent' });
    expect(bodies.map((b) => b.url.replace(/[^/]+$/, ''))).toEqual(['https://cloud.example.org/public.php/dav/files/tokC/', 'https://cloud.example.org/public.php/dav/files/tokM/']);
    const first = openGuestMessage(bodies[0]!.body, creator, UUID);
    expect(first).toMatchObject({ op: 'new', s: { name: 'Chez Zoé', from: 'Zoé' } });
    expect(openGuestMessage(bodies[1]!.body, mod, UUID).sid).toBe(first.sid);
    expect(rememberedPseudo(kv)).toBe('Zoé');
    expect(kv.m.get(GUEST_PSEUDO_KEY)).toBe('Zoé');
    const [k] = keptSuggestions(MAP, kv);
    expect(k).toMatchObject({ sid: first.sid, tok: first.tok });

    await changeGuestSuggestion(MAP, UUID, guests(), first.sid, { ...s, name: 'Chez Zoé (rue Neuve)' }, 'https://app.example/', { fetch: f, kv });
    const edit = openGuestMessage(bodies[2]!.body, creator, UUID);
    expect(edit).toMatchObject({ op: 'edit', sid: first.sid, tok: first.tok, s: { name: 'Chez Zoé (rue Neuve)' } });
    expect(keptSuggestions(MAP, kv)[0]!.edits).toBe(1);

    await changeGuestSuggestion(MAP, UUID, guests(), first.sid, null, 'https://app.example/', { fetch: f, kv });
    expect(openGuestMessage(bodies[4]!.body, creator, UUID)).toMatchObject({ op: 'withdraw', sid: first.sid, tok: first.tok });
    expect(keptSuggestions(MAP, kv)).toEqual([]);
  });

  it('without this browser’s copy, or once processed, nothing can be changed', async () => {
    const kv = memory();
    const { f } = mock();
    await sendGuestSuggestion(MAP, UUID, guests(), s, 'https://app.example/', { fetch: f, kv });
    const [k] = keptSuggestions(MAP, kv);
    expect((await changeGuestSuggestion(MAP, UUID, guests(), k!.sid, s, 'https://app.example/', { fetch: f, kv: memory() })).kind).toBe('invalid');
    expect((await changeGuestSuggestion(MAP, UUID, guests({ done: [k!.sid] }), k!.sid, null, 'https://app.example/', { fetch: f, kv })).kind).toBe('invalid');
    // Forgotten after a while.
    expect(keptSuggestions(MAP, kv, Date.now() + GUEST_KEEP_MS + 1)).toEqual([]);
  });

  it('no drop answers: a suggestion link sealed to the creator; off: nothing sent; a pseudonym is required; at most 10 pending', async () => {
    const kv = memory();
    const { f } = mock(false);
    const r = await sendGuestSuggestion(MAP, UUID, guests(), s, 'https://app.example/', { fetch: f, kv });
    expect(r).toMatchObject({ kind: 'link', reason: 'refused', status: 507 });
    const sealed = parseSuggestionLinkFragment((r as { url: string }).url.split('#')[1]!)!;
    expect(openGuestMessage(sealed, creator, UUID).s).toMatchObject({ name: 'Chez Zoé' });
    expect((await sendGuestSuggestion(MAP, UUID, guests({ on: false }), s, 'https://app.example/', { fetch: f, kv })).kind).toBe('off');
    expect((await sendGuestSuggestion(MAP, UUID, guests(), { ...s, from: ' ' }, 'https://app.example/', { fetch: f, kv })).kind).toBe('invalid');
    for (let i = 0; i < 9; i++) await sendGuestSuggestion(MAP, UUID, guests(), s, 'https://app.example/', { fetch: f, kv });
    expect((await sendGuestSuggestion(MAP, UUID, guests(), s, 'https://app.example/', { fetch: f, kv })).kind).toBe('tooMany');
  });

  it('the link’s reason (shown under it, without the storage’s address): no drop published, or no answer', async () => {
    const noDrop = guests({ inboxes: guests().inboxes.map(({ drop: _d, ...i }) => i) });
    expect(await sendGuestSuggestion(MAP, UUID, noDrop, s, 'https://app.example/', { fetch: mock().f, kv: memory() })).toMatchObject({ kind: 'link', reason: 'noDrop' });
    const offline = async () => {
      throw new TypeError('Failed to fetch');
    };
    expect(await sendGuestSuggestion(MAP, UUID, guests(), s, 'https://app.example/', { fetch: offline, kv: memory() })).toMatchObject({ kind: 'link', reason: 'unreachable' });
  });

  it('a password-protected drop (enforced by the Nextcloud): Basic auth with the share token, X-Requested-With', async () => {
    const seen: Record<string, string>[] = [];
    const f = async (_u: RequestInfo | URL, init?: RequestInit) => {
      seen.push(init!.headers as Record<string, string>);
      return new Response(null, { status: 201 });
    };
    const g = guests({ inboxes: [{ ...guests().inboxes[0]!, drop: { kind: 'webdav', url: 'https://cloud.example.org/public.php/dav/files/tokC/', password: 'Aa1!aaaaaaaaaaaaaaaaaaaa' } }] });
    expect((await sendGuestSuggestion(MAP, UUID, g, s, 'https://app.example/', { fetch: f, kv: memory() })).kind).toBe('sent');
    expect(seen[0]!['Authorization']).toBe(`Basic ${btoa('tokC:Aa1!aaaaaaaaaaaaaaaaaaaa')}`);
    expect(seen[0]!['X-Requested-With']).toBe('XMLHttpRequest');
  });

  it('a browser that refuses storage still sends', async () => {
    const throwing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
    const { f } = mock();
    expect((await sendGuestSuggestion(MAP, UUID, guests(), s, 'https://app.example/', { fetch: f, kv: throwing })).kind).toBe('sent');
    expect(rememberedPseudo(throwing)).toBe('');
  });

  it('pending until processed; approved once published under the pseudonym, refused otherwise (both forgotten); withdrawn at once', async () => {
    const kv = memory();
    const { f } = mock();
    const place = { ...s, name: 'Chez Zoé' };
    const comment: Suggestion = { v: 1, kind: 'comment', place: 'local:p1', placeName: 'Le Bistrot', text: 'Great terrace.', from: 'Zoé', at: '2026-12-23' };
    const refused: Suggestion = { ...s, name: 'Nope', lat: 45.8, lon: 4.9 };
    const withdrawn: Suggestion = { ...s, name: 'Changed my mind', lat: 45.7, lon: 4.7 };
    for (const x of [place, comment, refused, withdrawn]) await sendGuestSuggestion(MAP, UUID, guests(), x, 'https://app.example/', { fetch: f, kv });
    const sid = (name: string) => keptSuggestions(MAP, kv).find((k) => (k.s.kind === 'place' ? k.s.name : k.s.text) === name)!.sid;
    const [pSid, cSid, rSid, wSid] = [sid('Chez Zoé'), sid('Great terrace.'), sid('Nope'), sid('Changed my mind')];

    // Nothing processed yet: all four pending, shown to this browser only.
    expect(reconcileKept(MAP, [], [], kv).pending).toHaveLength(4);

    // Withdrawn from the card: gone at once.
    await changeGuestSuggestion(MAP, UUID, guests(), wSid, null, 'https://app.example/', { fetch: f, kv });
    expect(reconcileKept(MAP, [], [], kv).pending.map((k) => k.sid).sort()).toEqual([pSid, cSid, rSid].sort());

    // Processed: the place accepted (moved 40 m), the comment accepted, the third refused.
    const published: GuestPublished[] = [
      { kind: 'add', p: 'local:new1', name: 'Zoé', lat: 45.76036, lon: 4.83 },
      { kind: 'review', p: 'local:p1', name: 'Zoé', lat: 45.7, lon: 4.8 },
      // Another visitor's accepted place at the refused one's position: not this visitor's.
      { kind: 'add', p: 'local:new2', name: 'Léa', lat: 45.8, lon: 4.9 },
    ];
    const r = reconcileKept(MAP, [pSid, cSid, rSid], published, kv);
    expect(r.approved.map((k) => k.sid).sort()).toEqual([pSid, cSid].sort());
    expect(r.refused.map((k) => k.sid)).toEqual([rSid]);
    expect(r.pending).toEqual([]);
    // Forgotten: "refused" is said once only, and nothing stays dashed.
    expect(keptSuggestions(MAP, kv)).toEqual([]);
    expect(reconcileKept(MAP, [pSid, cSid, rSid], published, kv)).toEqual({ pending: [], approved: [], refused: [] });
  });
});
