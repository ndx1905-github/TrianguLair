import { describe, expect, it } from 'vitest';

import { beginBrowserWriterGeneration, drainBrowserWriters, registerBrowserWriterDrain } from './browserWriterDrain';

describe('browser writer lifecycle drains', () => {
  it('keeps native individual cleanup scoped to its resource', async () => {
    const calls: string[] = [];
    registerBrowserWriterDrain('identity', async () => { calls.push('identity-close'); });
    const closeDb = registerBrowserWriterDrain('database', async () => { calls.push('database-close'); });
    await closeDb();
    expect(calls).toEqual(['database-close']);
  });

  it('cleans up only a departing controller; generation handover waits for the old DB flush', async () => {
    const calls: string[] = [];
    const generation = beginBrowserWriterGeneration();
    const unregisterSync = registerBrowserWriterDrain('quiesce', async () => { calls.push('old-sync-stop'); });
    registerBrowserWriterDrain('identity', async () => { calls.push('identity-dispose'); });

    let finishFlush!: () => void;
    const slowFlush = new Promise<void>((resolve) => { finishFlush = resolve; });
    let flushStarted!: () => void;
    const started = new Promise<void>((resolve) => { flushStarted = resolve; });
    registerBrowserWriterDrain('database', async () => { calls.push('old-db-flush-start'); flushStarted(); await slowFlush; calls.push('old-db-close'); });

    await unregisterSync();
    expect(calls).toEqual(['old-sync-stop']);

    const oldDrain = drainBrowserWriters(generation);
    await started;
    expect(calls).toEqual(['old-sync-stop', 'identity-dispose', 'old-db-flush-start']);
    expect(() => beginBrowserWriterGeneration()).toThrow(/has not drained/);
    finishFlush();
    await oldDrain;

    const next = beginBrowserWriterGeneration();
    expect(next).not.toBe(generation);
  });
});
