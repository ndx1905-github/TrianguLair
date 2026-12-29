/**
 * Background translation of my own comments (Settings › Translation › "Translate my comments
 * automatically"), on a device where I turned it on and that has my Ollama server: while the app
 * is open, my comments without a version in a target language, or whose automatic version was made
 * from an older text, are translated one at a time, with a pause between two, and saved as my
 * versions marked "automatic" (synced and shared like my other versions; I can edit them, which
 * makes them mine). It stops on an error or offline and tries again later. Versions I wrote are
 * never replaced. Nothing runs on devices without the setting.
 */
import { MAX_COMMENT_TRANSLATIONS, primaryLang, type SaveRecord } from '@triangulair/data';

import { detectLanguageLocally } from './detect';
import { commentHash } from './hash';
import { sameLanguage } from './languages';

export interface BackgroundItem {
  placeId: string;
  lang: string;
  source: string;
  text: string;
  /** Hash of the comment it translates (stored with the version). */
  src: string;
}

type MySave = Pick<SaveRecord, 'placeId' | 'comment' | 'commentLang' | 'commentTr' | 'commentTrAuto' | 'deletedAt'>;

/** What remains to translate, oldest places first is not needed: the order of `saves`. */
export function pendingTranslations(saves: readonly MySave[], targets: readonly string[]): BackgroundItem[] {
  const out: BackgroundItem[] = [];
  for (const s of saves) {
    if (s.deletedAt !== null && s.deletedAt !== undefined) continue;
    const text = s.comment.trim();
    if (!text) continue;
    const source = s.commentLang ?? detectLanguageLocally(text);
    if (!source) continue;
    const tr = s.commentTr ?? {};
    const auto = s.commentTrAuto ?? {};
    const src = commentHash(s.comment);
    let count = Object.keys(tr).length;
    for (const target of targets) {
      if (sameLanguage(source, target)) continue;
      const have = Object.keys(tr).find((k) => k === target) ?? Object.keys(tr).find((k) => primaryLang(k) === primaryLang(target));
      if (have) {
        // Mine (written or edited by hand): never replaced. Automatic: again when the comment changed.
        if (auto[have] === undefined || auto[have] === src) continue;
        out.push({ placeId: s.placeId, lang: have, source, text: s.comment, src });
        continue;
      }
      if (count >= MAX_COMMENT_TRANSLATIONS) continue;
      count++;
      out.push({ placeId: s.placeId, lang: target, source, text: s.comment, src });
    }
  }
  return out;
}

export type PauseReason = 'offline' | 'error' | 'quota' | 'user' | 'hidden' | 'none';

/**
 * Why an item could not be translated (« non traduisible »): longer than the source takes
 * (`tooLong`), of a language nothing could name (`unknownLang`), of a language the source does not
 * offer (`unsupportedLang`), or failures of its own (`error`: the source failed on this text only,
 * or the translation could not be kept).
 */
export type SkipReason = 'tooLong' | 'unknownLang' | 'unsupportedLang' | 'error';

/**
 * A failure that belongs to the item, not to the source. `final`: no use trying again (its length,
 * its language). `sure`: it is known to be the item's (else it counts against the item only once
 * the source is known to work: see `BackgroundOptions.sourceWorks`).
 */
export class ItemError extends Error {
  constructor(
    readonly reason: SkipReason,
    readonly final: boolean,
    readonly sure: boolean = final,
    message: string = reason,
  ) {
    super(message);
    this.name = 'ItemError';
  }
}

/**
 * The failures of one item so far (kept with the item, agent.tsx: synced to my devices). `n`
 * failures that counted, the last `at`, not tried again before `next`; `final`: given up
 * (« non traduisible », `reason`).
 */
export interface ItemFailure {
  n: number;
  reason: SkipReason;
  at: number;
  next: number;
  final: boolean;
}

/** Failures that count before an item is given up. */
export const MAX_ITEM_FAILURES = 3;
/** First wait before an item that failed is tried again (doubled each time, at most 12 h). */
export const ITEM_RETRY_MS = 10 * 60_000;

/** The record after one more failure (`counts`: false when it may have been the source's). */
export function nextFailure(prev: ItemFailure | null, reason: SkipReason, opts: { final: boolean; counts: boolean; now: number; retryMs?: number; max?: number }): ItemFailure {
  const n = (prev?.n ?? 0) + (opts.counts ? 1 : 0);
  const final = opts.final || n >= (opts.max ?? MAX_ITEM_FAILURES);
  const wait = Math.min((opts.retryMs ?? ITEM_RETRY_MS) * 2 ** Math.max(0, n - 1), 12 * 3600_000);
  return { n, reason: opts.counts || !prev ? reason : prev.reason, at: opts.now, next: final ? Number.MAX_SAFE_INTEGER : opts.now + wait, final };
}

export type BackgroundState<T = BackgroundItem> =
  | { kind: 'off' }
  | { kind: 'idle'; remaining: number }
  | { kind: 'working'; remaining: number; item: T }
  | { kind: 'paused'; remaining: number; reason: PauseReason; until?: number };

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(h: unknown): void;
}

export interface BackgroundOptions<T = BackgroundItem> {
  /** What remains (read again before each item: the comments may have changed). */
  pending: () => T[];
  translate: (item: T, signal: AbortSignal) => Promise<string>;
  /** Saves the version (and its "automatic" mark). */
  save: (item: T, text: string) => void;
  online?: () => boolean;
  /**
   * Why not to work now (checked before each item): `user` (paused in the settings), `hidden`
   * (the app is in the background), `quota` (the server's daily share is used: `until` when it
   * comes back), `none` (no translation source works now); null: go on.
   */
  blocked?: () => { reason: 'quota' | 'user' | 'hidden' | 'none'; until?: number } | null;
  /** Claims an item for this device (false: another device has it; the next one is tried). */
  claim?: (item: T) => boolean;
  /** Releases a claim (after a failure). */
  release?: (item: T) => void;
  onState?: (s: BackgroundState<T>) => void;
  /** Pause between two comments (default 3 s). */
  pauseMs?: number;
  /** Items in a row before a longer pause (default 5), and that pause (default 60 s). */
  batchSize?: number;
  batchPauseMs?: number;
  /** Wait after an error or offline before trying again (default 2 min, doubled up to 30 min). */
  retryMs?: number;
  /** Look for new work when idle (default 1 min). */
  idleMs?: number;
  /**
   * Per-item failures (both or neither): the record of an item, and its new one (null: cleared
   * after a success). With them the queue never stalls on a bad item: a failing item waits
   * (`nextFailure`), the next one is tried, and after `MAX_ITEM_FAILURES` (or at once for a
   * `final` ItemError) it is given up and left out.
   */
  failureOf?: (item: T) => ItemFailure | null;
  recordFailure?: (item: T, f: ItemFailure | null) => void;
  /** The item's identity (an item still pending right after its translation was saved: not kept, a failure). */
  keyOf?: (item: T) => string;
  /** The error is the source's (offline, unreachable, limit…): the whole queue waits. */
  isGlobal?: (e: unknown) => boolean;
  /** Whether the source translates now (a short test), asked before an unsure failure counts against an item. */
  sourceWorks?: () => Promise<boolean>;
  /** First wait of a failing item (default ITEM_RETRY_MS). */
  itemRetryMs?: number;
  now?: () => number;
  timers?: Timers;
}

/** The scheduler: one comment at a time, a pause between two, stop on errors, resume later. */
export class BackgroundTranslator<T = BackgroundItem> {
  private timer: unknown = null;
  private ctrl: AbortController | null = null;
  private running = false;
  private failures = 0;
  private stateNow: BackgroundState<T> = { kind: 'off' };
  private inBatch = 0;
  /** When a translation (or the source's test) last succeeded, in this session. */
  private lastSuccessAt = 0;
  /** The item saved by the previous step (still pending at the next one: its save did nothing). */
  private justSaved: T | null = null;
  private readonly t: Timers;
  constructor(private readonly o: BackgroundOptions<T>) {
    this.t = o.timers ?? { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };
  }

  get state(): BackgroundState<T> {
    return this.stateNow;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.failures = 0;
    this.schedule(0);
  }

  stop(): void {
    this.running = false;
    if (this.timer !== null) this.t.clearTimeout(this.timer);
    this.timer = null;
    this.ctrl?.abort();
    this.ctrl = null;
    this.set({ kind: 'off' });
  }

  /**
   * Something changed (a comment edited, back online): look again soon. `urgent` (comments that
   * just became readable, on screen first): the pause between two comments is cut short too; a
   * failing source or the quota still wait.
   */
  nudge(urgent = false): void {
    if (!this.running || this.ctrl || this.busy) return;
    const s = this.stateNow;
    // Between two comments the pause is kept, and a failing server is not asked again sooner.
    if ((s.kind === 'idle' && s.remaining > 0 && !urgent) || (s.kind === 'paused' && (s.reason === 'error' || s.reason === 'quota'))) return;
    this.schedule(0);
  }

  private set(s: BackgroundState<T>): void {
    this.stateNow = s;
    this.o.onState?.(s);
  }

  private schedule(ms: number): void {
    if (this.timer !== null) this.t.clearTimeout(this.timer);
    this.timer = this.t.setTimeout(() => {
      this.timer = null;
      void this.step();
    }, ms);
  }

  private now(): number {
    return this.o.now?.() ?? Date.now();
  }

  private get tracking(): boolean {
    return !!this.o.failureOf && !!this.o.recordFailure;
  }

  /** Records a failure of `item`; true when it was given up. */
  private async itemFailed(item: T, e: unknown): Promise<boolean> {
    if (!this.tracking) return false;
    const prev = this.o.failureOf!(item);
    const ie = e instanceof ItemError ? e : null;
    let counts = (ie?.sure ?? false) || this.lastSuccessAt > (prev?.at ?? 0);
    if (!counts && this.o.sourceWorks) {
      try {
        if (await this.o.sourceWorks()) {
          this.lastSuccessAt = this.now();
          counts = true;
        }
      } catch {
        // not known: does not count
      }
    }
    const f = nextFailure(prev, ie?.reason ?? 'error', { final: ie?.final ?? false, counts, now: this.now(), ...(this.o.itemRetryMs !== undefined && { retryMs: this.o.itemRetryMs }) });
    try {
      this.o.recordFailure!(item, f);
    } catch {
      // not kept: tried again at the next pass
    }
    return f.final;
  }

  private busy = false;

  private async step(): Promise<void> {
    if (!this.running || this.ctrl || this.busy) return;
    this.busy = true;
    try {
      await this.stepInner();
    } finally {
      this.busy = false;
    }
  }

  private async stepInner(): Promise<void> {
    let list = this.o.pending();
    const saved = this.justSaved;
    this.justSaved = null;
    if (saved && this.tracking && this.o.keyOf) {
      const k = this.o.keyOf(saved);
      const again = list.find((x) => this.o.keyOf!(x) === k);
      // Translated and saved, yet still to do: the save keeps nothing (a full comment, a review gone…).
      if (again) await this.itemFailed(again, new ItemError('error', false, true, 'not kept'));
      if (!this.running) return;
    }
    // What remains, items waiting after a failure included (given up ones are not).
    let remaining = list.length;
    if (this.tracking) {
      const now = this.now();
      const all = list;
      remaining = all.filter((x) => !this.o.failureOf!(x)?.final).length;
      list = list.filter((x) => {
        const f = this.o.failureOf!(x);
        return !f || (!f.final && f.next <= now);
      });
      if (!list.length && all.length) {
        // Only items that failed lately (or were given up) are left: look again when the first may be tried.
        const waits = all.map((x) => this.o.failureOf!(x)).filter((f): f is ItemFailure => !!f && !f.final).map((f) => f.next - now);
        this.set({ kind: 'idle', remaining });
        this.schedule(Math.max(1_000, Math.min(this.o.idleMs ?? 60_000, ...waits)));
        return;
      }
    }
    if (!list.length) {
      this.set({ kind: 'idle', remaining: 0 });
      this.schedule(this.o.idleMs ?? 60_000);
      return;
    }
    if (this.o.online && !this.o.online()) {
      this.set({ kind: 'paused', remaining, reason: 'offline' });
      this.schedule(this.o.retryMs ?? 120_000);
      return;
    }
    const b = this.o.blocked?.();
    if (b) {
      this.set({ kind: 'paused', remaining, reason: b.reason, ...(b.until !== undefined && { until: b.until }) });
      const now = this.o.now?.() ?? Date.now();
      const wait = b.reason === 'quota' && b.until !== undefined ? Math.max(60_000, Math.min(b.until - now, 6 * 3600_000)) : b.reason === 'quota' ? 30 * 60_000 : this.o.idleMs ?? 60_000;
      this.schedule(wait);
      return;
    }
    const item = this.o.claim ? list.find((x) => this.o.claim!(x)) : list[0];
    if (item === undefined) {
      // Everything left is another device's for now.
      this.set({ kind: 'idle', remaining });
      this.schedule(this.o.idleMs ?? 60_000);
      return;
    }
    this.set({ kind: 'working', remaining, item });
    const ctrl = (this.ctrl = new AbortController());
    try {
      const text = await this.o.translate(item, ctrl.signal);
      if (!this.running || ctrl.signal.aborted) return;
      this.o.save(item, text);
      this.failures = 0;
      this.lastSuccessAt = this.now();
      if (this.tracking) {
        if (this.o.failureOf!(item)) this.o.recordFailure!(item, null);
        this.justSaved = item;
      }
      this.ctrl = null;
      this.set({ kind: 'idle', remaining: Math.max(0, remaining - 1) });
      this.inBatch++;
      if (this.inBatch >= (this.o.batchSize ?? 5)) {
        this.inBatch = 0;
        this.schedule(this.o.batchPauseMs ?? 60_000);
      } else this.schedule(this.o.pauseMs ?? 3_000);
    } catch (e) {
      this.ctrl = null;
      this.o.release?.(item);
      if (!this.running) return;
      if (this.tracking) {
        const global = !(e instanceof ItemError) && (this.o.isGlobal?.(e) ?? false);
        const gaveUp = await this.itemFailed(item, e);
        if (!this.running) return;
        this.failures++;
        // The item's own failure: the next item, after the usual pause (several in a row: a longer wait).
        if (!global && this.failures < 3) {
          this.set({ kind: 'idle', remaining: gaveUp ? Math.max(0, remaining - 1) : remaining });
          this.schedule(this.o.pauseMs ?? 3_000);
          return;
        }
        const wait = Math.min((this.o.retryMs ?? 120_000) * 2 ** Math.max(0, this.failures - (global ? 1 : 3)), 30 * 60_000);
        this.set({ kind: 'paused', remaining, reason: 'error' });
        this.schedule(wait);
        return;
      }
      this.failures++;
      const wait = Math.min((this.o.retryMs ?? 120_000) * 2 ** (this.failures - 1), 30 * 60_000);
      this.set({ kind: 'paused', remaining, reason: 'error' });
      this.schedule(wait);
    } finally {
      if (this.ctrl === ctrl) this.ctrl = null;
    }
  }
}
