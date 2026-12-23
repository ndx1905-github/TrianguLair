// SPDX-License-Identifier: MPL-2.0
/**
 * My answers to closure flags in my document (root `closureAnswers`): the same on all my devices,
 * latest answer wins, an unknown root for older apps, never in a save.
 */
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { CLOSURE_ANSWERS_ROOT, asClosureAnswer } from '../src/crdt/closureAnswers.ts';
import { hexActor, seqIds } from './helpers.ts';
import { openStore } from './stores.ts';

const P1 = 'osm:node/1';
const P2 = 'osm:way/2';

describe('closure answers', () => {
  it('an answer on one device counts on the other (two devices)', () => {
    const a = openStore({ actor: hexActor(1), newId: seqIds('a-') });
    const b = openStore({ actor: hexActor(2), newId: seqIds('b-') });
    a.editClosureAnswers({ [P1]: { decision: 'still_open', decidedAt: '2026-12-01T10:00:00.000Z', tagsHash: 'h1' } });
    b.editClosureAnswers({ [P2]: { decision: 'closed', decidedAt: '2026-12-02T10:00:00.000Z' } });
    a.merge(b.doc);
    b.merge(a.doc);
    expect(b.closureAnswers()).toEqual(a.closureAnswers());
    expect(b.closureAnswers()[P1]).toEqual({ decision: 'still_open', decidedAt: '2026-12-01T10:00:00.000Z', tagsHash: 'h1' });
    expect(a.closureAnswers()[P2]?.decision).toBe('closed');
  });

  it('the latest answer wins; an older one never replaces it', () => {
    const a = openStore({ actor: hexActor(1), newId: seqIds('a-') });
    const b = openStore({ actor: hexActor(2), newId: seqIds('b-') });
    a.editClosureAnswers({ [P1]: { decision: 'acknowledged', decidedAt: '2026-12-05T10:00:00.000Z' } });
    b.merge(a.doc);
    b.editClosureAnswers({ [P1]: { decision: 'closed', decidedAt: '2026-12-01T10:00:00.000Z' } });
    expect(b.closureAnswers()[P1]?.decision).toBe('acknowledged');
    b.editClosureAnswers({ [P1]: { decision: 'still_open', decidedAt: '2026-12-06T10:00:00.000Z' } });
    a.merge(b.doc);
    expect(a.closureAnswers()[P1]?.decision).toBe('still_open');
    a.editClosureAnswers({ [P1]: null });
    expect(a.closureAnswers()).toEqual({});
  });

  it('is a root of its own (kept by older apps), never part of a save; bad values are refused or skipped', () => {
    const s = openStore();
    s.editClosureAnswers({ [P1]: { decision: 'moved', decidedAt: '2026-12-01T10:00:00.000Z' } });
    const copy = new Y.Doc();
    Y.applyUpdate(copy, s.exportDoc());
    expect(asClosureAnswer(copy.getMap(CLOSURE_ANSWERS_ROOT).get(P1))?.decision).toBe('moved');
    expect(s.repo.getMySaveForPlace(P1)).toBeNull();
    expect(() => s.editClosureAnswers({ [P2]: { decision: 'gone' as never, decidedAt: 'x' } })).toThrow();
    s.doc.getMap(CLOSURE_ANSWERS_ROOT).set(P2, { decision: 'closed' });
    expect(Object.keys(s.closureAnswers())).toEqual([P1]);
  });
});
