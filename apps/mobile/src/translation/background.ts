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

  /** Something changed (a comment edited, back online): look again soon. */
  nudge(): void {
    if (!this.running || this.ctrl) return;
    const s = this.stateNow;
    // Between two comments the pause is kept, and a failing server is not asked again sooner.
    if ((s.kind === 'idle' && s.remaining > 0) || (s.kind === 'paused' && (s.reason === 'error' || s.reason === 'quota'))) return;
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

  private async step(): Promise<void> {
    if (!this.running || this.ctrl) return;
    const list = this.o.pending();
    if (!list.length) {
      this.set({ kind: 'idle', remaining: 0 });
      this.schedule(this.o.idleMs ?? 60_000);
      return;
    }
    if (this.o.online && !this.o.online()) {
      this.set({ kind: 'paused', remaining: list.length, reason: 'offline' });
      this.schedule(this.o.retryMs ?? 120_000);
      return;
    }
    const b = this.o.blocked?.();
    if (b) {
      this.set({ kind: 'paused', remaining: list.length, reason: b.reason, ...(b.until !== undefined && { until: b.until }) });
      const now = this.o.now?.() ?? Date.now();
      const wait = b.reason === 'quota' && b.until !== undefined ? Math.max(60_000, Math.min(b.until - now, 6 * 3600_000)) : b.reason === 'quota' ? 30 * 60_000 : this.o.idleMs ?? 60_000;
      this.schedule(wait);
      return;
    }
    const item = this.o.claim ? list.find((x) => this.o.claim!(x)) : list[0];
    if (item === undefined) {
      // Everything left is another device's for now.
      this.set({ kind: 'idle', remaining: list.length });
      this.schedule(this.o.idleMs ?? 60_000);
      return;
    }
    this.set({ kind: 'working', remaining: list.length, item });
    const ctrl = (this.ctrl = new AbortController());
    try {
      const text = await this.o.translate(item, ctrl.signal);
      if (!this.running || ctrl.signal.aborted) return;
      this.o.save(item, text);
      this.failures = 0;
      this.ctrl = null;
      this.set({ kind: 'idle', remaining: Math.max(0, list.length - 1) });
      this.inBatch++;
      if (this.inBatch >= (this.o.batchSize ?? 5)) {
        this.inBatch = 0;
        this.schedule(this.o.batchPauseMs ?? 60_000);
      } else this.schedule(this.o.pauseMs ?? 3_000);
    } catch {
      this.ctrl = null;
      this.o.release?.(item);
      if (!this.running) return;
      this.failures++;
      const wait = Math.min((this.o.retryMs ?? 120_000) * 2 ** (this.failures - 1), 30 * 60_000);
      this.set({ kind: 'paused', remaining: list.length, reason: 'error' });
      this.schedule(wait);
    } finally {
      if (this.ctrl === ctrl) this.ctrl = null;
    }
  }
}
