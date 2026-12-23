/** Suggestions without an account from a community map's public page: sending, edit and withdraw with the browser's token. */
import { formatKey, generateX25519KeyPair, ready } from '@triangulair/crypto';
import { communityReady, openGuestMessage, parseSuggestionLinkFragment, type GuestInboxes, type Suggestion } from '@triangulair/sync';
import { beforeAll, describe, expect, it } from 'vitest';

import { GUEST_KEEP_MS, GUEST_PSEUDO_KEY, changeGuestSuggestion, keptSuggestions, rememberedPseudo, sendGuestSuggestion } from './guest';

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
    expect(r.kind).toBe('link');
    const sealed = parseSuggestionLinkFragment((r as { url: string }).url.split('#')[1]!)!;
    expect(openGuestMessage(sealed, creator, UUID).s).toMatchObject({ name: 'Chez Zoé' });
    expect((await sendGuestSuggestion(MAP, UUID, guests({ on: false }), s, 'https://app.example/', { fetch: f, kv })).kind).toBe('off');
    expect((await sendGuestSuggestion(MAP, UUID, guests(), { ...s, from: ' ' }, 'https://app.example/', { fetch: f, kv })).kind).toBe('invalid');
    for (let i = 0; i < 9; i++) await sendGuestSuggestion(MAP, UUID, guests(), s, 'https://app.example/', { fetch: f, kv });
    expect((await sendGuestSuggestion(MAP, UUID, guests(), s, 'https://app.example/', { fetch: f, kv })).kind).toBe('tooMany');
  });

  it('a browser that refuses storage still sends', async () => {
    const throwing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
    const { f } = mock();
    expect((await sendGuestSuggestion(MAP, UUID, guests(), s, 'https://app.example/', { fetch: f, kv: throwing })).kind).toBe('sent');
    expect(rememberedPseudo(throwing)).toBe('');
  });
});
