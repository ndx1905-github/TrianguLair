import { describe, expect, it } from 'vitest';

import { withGrace, type GraceNative } from './grace';

function fakeNative(opts: {
  refuse?: boolean;
  expireBeforeBeginResolves?: boolean;
  listenerFailure?: boolean;
  endFailure?: boolean;
} = {}) {
  const calls: string[] = [];
  const listeners = new Set<(e: { id: number }) => void>();
  let nextID = 7;
  const native: GraceNative = {
    begin: async (name) => {
      calls.push(`begin ${name}`);
      if (opts.expireBeforeBeginResolves) listeners.forEach((listener) => listener({ id: 7 }));
      return opts.refuse ? 0 : nextID++;
    },
    end: (id) => {
      calls.push(`end ${id}`);
      if (opts.endFailure) throw new Error('native release failed');
      return Promise.resolve();
    },
    addListener: (_event, l) => {
      if (opts.listenerFailure) throw new Error('listener unavailable');
      listeners.add(l);
      return {
        remove: () => {
          calls.push('remove');
          listeners.delete(l);
        },
      };
    },
  };
  return { native, calls, expire: (id: number) => listeners.forEach((listener) => listener({ id })) };
}

describe('last pass in the iOS grace period (gap #5)', () => {
  it('runs the pass inside a grace period and always ends it', async () => {
    const f = fakeNative();
    let ran = false;
    const out = await withGrace(f.native, 'last', async () => {
      ran = true;
    });
    expect(out).toBe('done');
    expect(ran).toBe(true);
    expect(f.calls).toEqual(['begin last', 'remove', 'end 7']);
  });

  it('ends the grace period when the pass fails', async () => {
    const f = fakeNative();
    const out = await withGrace(f.native, 'last', async () => {
      throw new Error('storage unreachable');
    });
    expect(out).toBe('done');
    expect(f.calls.at(-1)).toBe('end 7');
  });

  it('ends the grace period when work throws before returning a promise', async () => {
    const f = fakeNative();
    const out = await withGrace(f.native, 'last', () => {
      throw new Error('synchronous failure');
    });
    expect(out).toBe('done');
    expect(f.calls.at(-1)).toBe('end 7');
  });

  it('does not mask the sync outcome if native release fails synchronously', async () => {
    const f = fakeNative({ endFailure: true });
    expect(await withGrace(f.native, 'last', async () => {})).toBe('done');
    expect(f.calls.at(-1)).toBe('end 7');
  });

  it('stops waiting when the system says time is up (the pass resumes at the next launch)', async () => {
    const f = fakeNative();
    let release: () => void = () => {};
    const pass = new Promise<void>((r) => (release = r));
    const p = withGrace(f.native, 'last', () => pass);
    await Promise.resolve();
    await Promise.resolve();
    f.expire(3); // another grace period: ignored
    f.expire(7);
    expect(await p).toBe('expired');
    expect(f.calls.at(-1)).toBe('end 7');
    release();
  });

  it('handles expiry emitted before begin resolves', async () => {
    const f = fakeNative({ expireBeforeBeginResolves: true });
    expect(await withGrace(f.native, 'last', async () => {})).toBe('expired');
    expect(f.calls).toEqual(['begin last', 'remove', 'end 7']);
  });

  it('isolates simultaneous grace tasks by ID', async () => {
    const f = fakeNative();
    const a = withGrace(f.native, 'a', () => new Promise<void>(() => {}));
    const b = withGrace(f.native, 'b', () => new Promise<void>(() => {}));
    await Promise.resolve();
    await Promise.resolve();
    f.expire(7);
    expect(await a).toBe('expired');
    let bFinished = false;
    void b.then(() => { bFinished = true; });
    await Promise.resolve();
    expect(bFinished).toBe(false);
    f.expire(8);
    expect(await b).toBe('expired');
    expect(f.calls.filter((call) => call === 'end 7')).toHaveLength(1);
    expect(f.calls.filter((call) => call === 'end 8')).toHaveLength(1);
  });

  it('runs work if listener setup fails, without requesting a native task', async () => {
    const f = fakeNative({ listenerFailure: true });
    let ran = false;
    expect(await withGrace(f.native, 'last', async () => { ran = true; })).toBe('no-grace');
    expect(ran).toBe(true);
    expect(f.calls).toEqual([]);
  });

  it('without the module (Android, web) or when refused, the pass still runs', async () => {
    let n = 0;
    expect(await withGrace(null, 'last', async () => void n++)).toBe('no-grace');
    const f = fakeNative({ refuse: true });
    expect(await withGrace(f.native, 'last', async () => void n++)).toBe('no-grace');
    expect(n).toBe(2);
    expect(f.calls).toEqual(['begin last', 'remove']);
  });
});
