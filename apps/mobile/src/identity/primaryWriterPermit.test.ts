import { describe, expect, it } from 'vitest';

import { beginBrowserWriterGeneration, drainBrowserWriters } from '../data/browserWriterDrain';
import { trackBrowserWriterOperation } from '../data/browserWriteFence';
import { withPrimaryWriterPermit } from './primaryWriterPermit';

describe('Settings primary toggle permit adapter', () => {
  it('preserves both toggle arguments and permits the write for each admitted operation', async () => {
    const generation = beginBrowserWriterGeneration();
    const calls: Array<{ on: boolean; phrase: string | undefined; authorized: boolean }> = [];
    const setPrimary = withPrimaryWriterPermit(async (on, phrase, permit) => {
      let authorized = false;
      await trackBrowserWriterOperation(() => { authorized = true; }, { permit, generation });
      calls.push({ on, phrase, authorized });
    }, generation);

    await setPrimary(false);
    await setPrimary(true);
    await setPrimary(true, 'twelve recovery words');

    expect(calls).toEqual([
      { on: false, phrase: undefined, authorized: true },
      { on: true, phrase: undefined, authorized: true },
      { on: true, phrase: 'twelve recovery words', authorized: true },
    ]);
    await drainBrowserWriters(generation);
  });
});
