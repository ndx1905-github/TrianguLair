/** What's new « À traiter » items for suggestions without an account and join requests (guestTodo.ts). */
import type { GuestJoin, GuestPending } from '@triangulair/sync';
import { describe, expect, it } from 'vitest';

import { guestTodoCount, guestTodos } from './guestTodo';

const pending = (sid: string, received: number | null, s: GuestPending['suggestion']): GuestPending => ({ sid, tok: 't', suggestion: s, files: [`${sid}.tls`], received, edited: false });

describe('guest suggestions in What’s new', () => {
  const maps = [
    { id: 'community:A', name: 'Bouchons' },
    { id: 'community:B', name: '' },
  ];
  const p: Record<string, GuestPending[]> = {
    'community:A': [
      pending('s1', 1000, { v: 1, kind: 'place', name: 'Chez Zoé', from: 'Zoé', at: '2026-12-24' }),
      pending('s2', 3000, { v: 1, kind: 'comment', place: 'p1', placeName: 'Le Garet', text: 'Fermé le lundi', from: 'Léo', at: '2026-12-24' }),
    ],
    'community:B': [pending('s3', null, { v: 1, kind: 'place', name: 'Sans date', at: '2026-12-24' })],
  };
  const j: Record<string, GuestJoin[]> = { 'community:B': [{ sid: 'j1', fragment: 'f', name: 'Max', files: ['j1.tls'] }] };
  const items = () => guestTodos(maps, (m) => p[m] ?? [], (m) => j[m] ?? []);

  it('one item per suggestion and join request, newest first, with what the item says', () => {
    expect(items().map((x) => [x.key, x.kind, x.from, x.what, x.text, x.map])).toEqual([
      ['community:A s2', 'comment', 'Léo', 'Le Garet', 'Fermé le lundi', 'Bouchons'],
      ['community:A s1', 'place', 'Zoé', 'Chez Zoé', '', 'Bouchons'],
      ['community:B s3', 'place', '', 'Sans date', '', ''],
      ['community:B join j1', 'join', 'Max', '', '', ''],
    ]);
    expect(items()[0]!.pending?.sid).toBe('s2');
    expect(items()[3]!.join?.name).toBe('Max');
    expect(guestTodoCount(maps, (m) => p[m] ?? [], (m) => j[m] ?? [])).toBe(4);
  });

  it('an item leaves once its suggestion is processed (no longer pending)', () => {
    p['community:A'] = p['community:A']!.filter((g) => g.sid !== 's2');
    j['community:B'] = [];
    expect(items().map((x) => x.sid)).toEqual(['s1', 's3']);
    expect(guestTodoCount(maps, (m) => p[m] ?? [], (m) => j[m] ?? [])).toBe(2);
  });
});
