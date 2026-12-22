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

export type BackgroundState =
  | { kind: 'off' }
  | { kind: 'idle'; remaining: number }
  | { kind: 'working'; remaining: number; item: BackgroundItem }
  | { kind: 'paused'; remaining: number; reason: 'offline' | 'error' };

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(h: unknown): void;
}

export interface BackgroundOptions {
  /** What remains (read again before each item: the comments may have changed). */
  pending: () => BackgroundItem[];
  translate: (item: BackgroundItem, signal: AbortSignal) => Promise<string>;
  /** Saves the version (and its "automatic" mark). */
  save: (item: BackgroundItem, text: string) => void;
  online?: () => boolean;
  onState?: (s: BackgroundState) => void;
  /** Pause between two comments (default 3 s). */
  pauseMs?: number;
  /** Wait after an error or offline before trying again (default 2 min, doubled up to 30 min). */
  retryMs?: number;
  /** Look for new work when idle (default 1 min). */
  idleMs?: number;
  timers?: Timers;
}

/** The scheduler: one comment at a time, a pause between two, stop on errors, resume later. */
export class BackgroundTranslator {
  private timer: unknown = null;
  private ctrl: AbortController | null = null;
  private running = false;
  private failures = 0;
  private stateNow: BackgroundState = { kind: 'off' };
  private readonly t: Timers;
  constructor(private readonly o: BackgroundOptions) {
    this.t = o.timers ?? { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };
  }

  get state(): BackgroundState {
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
    if ((s.kind === 'idle' && s.remaining > 0) || (s.kind === 'paused' && s.reason === 'error')) return;
    this.schedule(0);
  }

  private set(s: BackgroundState): void {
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
    const item = list[0]!;
    this.set({ kind: 'working', remaining: list.length, item });
    const ctrl = (this.ctrl = new AbortController());
    try {
      const text = await this.o.translate(item, ctrl.signal);
      if (!this.running || ctrl.signal.aborted) return;
      this.o.save(item, text);
      this.failures = 0;
      this.ctrl = null;
      this.set({ kind: 'idle', remaining: Math.max(0, list.length - 1) });
      this.schedule(this.o.pauseMs ?? 3_000);
    } catch {
      this.ctrl = null;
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
