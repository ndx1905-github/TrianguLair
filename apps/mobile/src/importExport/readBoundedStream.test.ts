import { describe, expect, it } from 'vitest';
import { readBoundedStream } from './readBoundedStream';

describe('bounded picker stream reads', () => {
  it('cancels the underlying reader and refuses a late result on abort', async () => {
    const controller = new AbortController();
    let cancelled = false;
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(sink) {
        pulls++;
        if (pulls === 1) sink.enqueue(new Uint8Array([1]));
        else return new Promise<void>(() => undefined);
      },
      cancel() {
        cancelled = true;
      },
    });
    const read = readBoundedStream(stream, 2, controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    await expect(read).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancelled).toBe(true);
  });

  it('accepts a stream exactly matching its declared size', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(sink) {
        sink.enqueue(new Uint8Array([1, 2]));
        sink.close();
      },
    });
    expect([...await readBoundedStream(stream, 2)]).toEqual([1, 2]);
  });
});
