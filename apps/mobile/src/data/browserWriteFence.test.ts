import initSqlJs from 'sql.js';
import { describe, expect, it } from 'vitest';

import { assertBrowserWritesAllowed, closeBrowserWriterOperations, fenceBrowserWrites, trackBrowserWriterOperation, withBrowserWriterPermit } from './browserWriteFence';
import { beginBrowserWriterGeneration, drainBrowserWriters } from './browserWriterDrain';
import { SqlJsDriver } from './sqljsDriver';

const SQL = await initSqlJs();

describe('browser write fence', () => {
  it('shares fence waits, authorizes nested writes, cannot reopen a closing lease, and resets for the next lease', async () => {
    const first = beginBrowserWriterGeneration();
    let finish!: () => void;
    const delayed = new Promise<void>((resolve) => { finish = resolve; });
    const completed: string[] = [];
    const active = withBrowserWriterPermit(async (permit) => {
      await delayed;
      await trackBrowserWriterOperation(() => { completed.push('persisted'); }, { permit, generation: first });
    }, first);

    let releaseA!: () => void;
    let releaseB!: () => void;
    let readyA = false;
    let readyB = false;
    const fenceA = fenceBrowserWrites().then((release) => { releaseA = release; readyA = true; });
    const fenceB = fenceBrowserWrites().then((release) => { releaseB = release; readyB = true; });
    await Promise.resolve();
    expect(completed).toEqual([]);
    expect(readyA).toBe(false);
    expect(readyB).toBe(false);
    expect(() => trackBrowserWriterOperation(() => completed.push('unrelated secret write'), { generation: first })).toThrow(/paused/);

    finish();
    await active;
    await Promise.all([fenceA, fenceB]);
    expect(completed).toEqual(['persisted']);

    const driver = new SqlJsDriver(new SQL.Database());
    expect(() => driver.run('CREATE TABLE fence_test (value TEXT)')).toThrow(/paused/);
    releaseA();
    expect(() => driver.run('CREATE TABLE fence_test (value TEXT)')).toThrow(/paused/);
    releaseB();
    driver.run('CREATE TABLE fence_test (value TEXT)');
    expect(() => assertBrowserWritesAllowed(first)).not.toThrow();
    driver.close();

    await drainBrowserWriters(first);
    const second = beginBrowserWriterGeneration();
    await trackBrowserWriterOperation(() => 'new lease', { generation: second });

    let finishClose!: () => void;
    const delayedClose = new Promise<void>((resolve) => { finishClose = resolve; });
    const closingOperation = withBrowserWriterPermit(async (permit) => {
      await delayedClose;
      await trackBrowserWriterOperation(() => { completed.push('closed-generation nested write'); }, { permit, generation: second });
    }, second);
    let releaseTemporary!: () => void;
    const temporary = fenceBrowserWrites().then((release) => { releaseTemporary = release; });
    const permanentClose = closeBrowserWriterOperations();
    expect(() => trackBrowserWriterOperation(() => 'late', { generation: second })).toThrow(/paused/);
    finishClose();
    await Promise.all([closingOperation, temporary, permanentClose]);
    releaseTemporary();
    expect(() => trackBrowserWriterOperation(() => 'reopened', { generation: second })).toThrow(/paused/);

    await drainBrowserWriters(second);
    const third = beginBrowserWriterGeneration();
    expect(trackBrowserWriterOperation(() => 'fresh lease', { generation: third })).toBe('fresh lease');
    await drainBrowserWriters(third);
  });
});
