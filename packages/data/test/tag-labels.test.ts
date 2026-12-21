// SPDX-License-Identifier: MPL-2.0
/** Labels per language on a tag (`TagRecord.labels`): optional, per-language merge, projected. */
import { describe, expect, it } from 'vitest';

import { cleanTagLabels } from '../src/lang.ts';
import { parseTheirTags } from '../src/sqlite/repository.ts';
import type { DataStore } from '../src/store.ts';
import { hexActor, osmPoint } from './helpers.ts';
import { openStore } from './stores.ts';

const sync = (...stores: DataStore[]) => {
  for (let round = 0; round < 3; round++) for (const x of stores) for (const y of stores) if (x !== y) x.merge(y.doc);
};

describe('tag labels', () => {
  it('a tag from before has no labels; labels are written, projected and searchable', () => {
    const s = openStore();
    const old = s.createTag({ name: 'Glaces' });
    expect(s.repo.tags().find((t) => t.id === old)!.labels).toBeUndefined();
    const id = s.createTag({ name: 'Glaces', labels: { fr: 'Glaces', EN: ' Ice  cream ' } });
    expect(s.repo.tags().find((t) => t.id === id)!.labels).toEqual({ en: 'Ice cream', fr: 'Glaces' });
    s.putSave({ place: osmPoint(1, 'Gelateria', 1, 1), tagIds: [id] });
    expect(s.repo.queryPlaces({ source: 'mine', text: 'ice cream' }).map((h) => h.id)).toEqual(['osm:node/1']);
  });

  it('an update changes only the languages given (null removes one)', () => {
    const s = openStore();
    const id = s.createTag({ name: 'Market', labels: { en: 'Market', fr: 'Marché' } });
    s.updateTag(id, { labels: { en: 'Markets' } });
    expect(s.repo.tags()[0]!.labels).toEqual({ en: 'Markets', fr: 'Marché' });
    s.updateTag(id, { labels: { en: null } });
    expect(s.repo.tags()[0]!.labels).toEqual({ fr: 'Marché' });
    expect(() => s.updateTag(id, { labels: { 'not a lang!': 'x' } })).toThrow(/language/);
    expect(() => s.updateTag(id, { labels: { fr: 'x'.repeat(101) } })).toThrow(/too long/);
  });

  it('two devices editing two languages keep both edits', () => {
    const a = openStore({ actor: hexActor(1) });
    const b = openStore({ actor: hexActor(2) });
    const id = a.createTag({ name: 'Tea room' });
    sync(a, b);
    a.updateTag(id, { labels: { en: 'Tea room' } });
    b.updateTag(id, { labels: { fr: 'Salon de thé' } });
    sync(a, b);
    expect(a.repo.tags()[0]!.labels).toEqual({ en: 'Tea room', fr: 'Salon de thé' });
    expect(b.repo.tags()[0]!.labels).toEqual({ en: 'Tea room', fr: 'Salon de thé' });
  });

  it('cleans received labels (friends) tolerantly', () => {
    expect(cleanTagLabels({ fr: 'Glaces', xx_bad: 'a', en: '', de: 3 })).toEqual({ fr: 'Glaces' });
    expect(parseTheirTags([{ name: 'Glaces', labels: { en: 'Ice cream', 'bad tag': 'x' } }, 'Pizza'])).toEqual([
      { name: 'Glaces', labels: { en: 'Ice cream' } },
      { name: 'Pizza' },
    ]);
  });
});
