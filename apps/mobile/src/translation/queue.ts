/**
 * Automatic translations for the reader run one at a time (a phone's or a home server's model
 * translates one text at a time anyway), in the order the comments asked, and only for comments
 * still on screen: a comment that leaves the screen (its card closes) cancels its turn, or aborts
 * its translation when it had started.
 */
export type Job<T> = (signal: AbortSignal) => Promise<T>;

interface Pending {
  key: string;
  job: Job<unknown>;
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
  ctrl: AbortController;
}

export class CancelledError extends Error {
  constructor() {
    super('cancelled');
    this.name = 'CancelledError';
  }
}

export class TranslationQueue {
  private readonly waiting: Pending[] = [];
  private running: Pending | null = null;

  /** Queued jobs, the running one included. */
  get size(): number {
    return this.waiting.length + (this.running ? 1 : 0);
  }

  /**
   * Adds a job (a key already queued or running is joined: the same promise result). The returned
   * `cancel` removes it from the queue, or aborts it while it runs.
   */
  add<T>(key: string, job: Job<T>): { promise: Promise<T>; cancel: () => void } {
    let p!: Pending;
    const promise = new Promise<T>((resolve, reject) => {
      p = { key, job: job as Job<unknown>, resolve: resolve as (v: unknown) => void, reject, ctrl: new AbortController() };
    });
    this.waiting.push(p);
    this.pump();
    return { promise, cancel: () => this.cancel(p) };
  }

  private cancel(p: Pending): void {
    const i = this.waiting.indexOf(p);
    if (i >= 0) {
      this.waiting.splice(i, 1);
      p.reject(new CancelledError());
    } else if (this.running === p) p.ctrl.abort();
  }

  private pump(): void {
    if (this.running) return;
    const next = this.waiting.shift();
    if (!next) return;
    this.running = next;
    void next
      .job(next.ctrl.signal)
      .then(
        (v) => (next.ctrl.signal.aborted ? next.reject(new CancelledError()) : next.resolve(v)),
        (e) => next.reject(next.ctrl.signal.aborted ? new CancelledError() : e),
      )
      .finally(() => {
        this.running = null;
        this.pump();
      });
  }
}

/** The reader's queue (one for the whole app). */
export const readerQueue = new TranslationQueue();
