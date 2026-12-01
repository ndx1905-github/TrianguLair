import { describe, expect, it } from 'vitest';

import { openAfterDatabaseCleanup } from './databaseOpenLifecycle';

describe('database replacement lifecycle', () => {
  it('does not make a cancelled replacement cleanup wait on an open that depends on that cleanup', async () => {
    let finishCleanup!: () => void;
    const cleanup = new Promise<void>((resolve) => { finishCleanup = resolve; });
    let cancelled = false;
    let openCalls = 0;
    const next = openAfterDatabaseCleanup(cleanup, () => cancelled, async () => {
      openCalls++;
      return 'new database';
    });

    // The effect is replaced while it is still waiting for the old DB flush.
    cancelled = true;
    expect(next.hasStarted()).toBe(false);
    // Its cleanup is therefore a no-op and cannot participate in a cycle with
    // the old cleanup promise.
    finishCleanup();
    await expect(next.promise).resolves.toBeNull();
    expect(openCalls).toBe(0);
  });

  it('awaits a started open so cancellation can close the resulting handle', async () => {
    let finishOpen!: (value: string) => void;
    const open = new Promise<string>((resolve) => { finishOpen = resolve; });
    const next = openAfterDatabaseCleanup(Promise.resolve(), () => false, () => open);
    await Promise.resolve();
    expect(next.hasStarted()).toBe(true);
    let completed = false;
    void next.promise.then(() => { completed = true; });
    await Promise.resolve();
    expect(completed).toBe(false);
    finishOpen('opened old handle');
    await expect(next.promise).resolves.toBe('opened old handle');
  });
});
