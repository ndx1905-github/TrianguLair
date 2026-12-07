/**
 * What each OpenStreetMap server answered during a bulk search, for the technical log: per host,
 * the requests, the answers by status, Overpass answers that gave up ("timed out" remark),
 * requests given up after a while (our timeout), and network errors (on the web, a server the
 * browser refuses to read, CORS, looks the same as one that cannot be reached). Only hosts and
 * counts: never a query, a name or a position.
 *
 * The app's OSM fetch goes through `recordingFetch`; a bulk search calls `beginNetLog` and
 * `endNetLog`. Pure but for the one recorder in memory.
 */
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface HostStats {
  requests: number;
  /** Answers by HTTP status. */
  status: Record<number, number>;
  /** Overpass answers (200) whose remark says the server gave up (timed out, out of memory). */
  serverTimeouts: number;
  /** Given up by us after a while (≥ `SLOW_ABORT_MS`): a timeout. */
  timeouts: number;
  /** Cancelled sooner (a search cancelled, a race lost). */
  cancelled: number;
  /** No answer at all: unreachable, or (web) refused by the browser's CORS check. */
  networkErrors: number;
  /** Slowest answer (ms). */
  slowestMs: number;
}

/** An aborted request older than this was our timeout, not a cancel (the app's timeouts are ≥ 12 s). */
export const SLOW_ABORT_MS = 10_000;

let recording: Map<string, HostStats> | null = null;
let depth = 0;

const hostOf = (url: string) => {
  const m = /^[a-z]+:\/\/([^/:?#]+)/i.exec(url);
  return m ? m[1]!.toLowerCase() : '?';
};

function statsFor(host: string): HostStats {
  const r = recording!;
  let s = r.get(host);
  if (!s) {
    s = { requests: 0, status: {}, serverTimeouts: 0, timeouts: 0, cancelled: 0, networkErrors: 0, slowestMs: 0 };
    r.set(host, s);
  }
  return s;
}

const GAVE_UP = /"remark"\s*:\s*"[^"]*(runtime error|timed out|out of memory)/i;

/** The app's fetch, counted while a bulk search records. */
export function recordingFetch(inner: FetchLike, now: () => number = Date.now): FetchLike {
  return async (input, init) => {
    if (!recording) return inner(input, init);
    const s = statsFor(hostOf(input));
    s.requests++;
    const start = now();
    try {
      const res = await inner(input, init);
      s.status[res.status] = (s.status[res.status] ?? 0) + 1;
      s.slowestMs = Math.max(s.slowestMs, now() - start);
      if (res.status === 200 && init?.method === 'POST' && /overpass|ovp\./i.test(input)) {
        void res
          .clone()
          .text()
          .then((t) => {
            if (GAVE_UP.test(t.slice(-2000))) s.serverTimeouts++;
          })
          .catch(() => undefined);
      }
      return res;
    } catch (e) {
      const name = (e as { name?: string } | null)?.name;
      if (name === 'AbortError' || init?.signal?.aborted === true) {
        if (now() - start >= SLOW_ABORT_MS) s.timeouts++;
        else s.cancelled++;
      } else {
        s.networkErrors++;
      }
      throw e;
    }
  };
}

/** Starts counting (nested searches share one count). */
export function beginNetLog(): void {
  if (depth++ === 0) recording = new Map();
}

/** Stops counting and gives what was counted since `beginNetLog`. */
export function endNetLog(): Map<string, HostStats> {
  const out = recording ?? new Map<string, HostStats>();
  depth = Math.max(0, depth - 1);
  if (depth === 0) recording = null;
  return out;
}

/** What was counted so far (without stopping). */
export function netLogSoFar(): Map<string, HostStats> {
  return new Map(recording ?? []);
}

/** One host as a short phrase: `overpass-api.de 12 req: 200×5, 429×6, 1 timeout, 2 network/CORS`. */
export function hostLine(host: string, s: HostStats): string {
  const parts = Object.entries(s.status)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([code, n]) => `${code}×${n}`);
  if (s.serverTimeouts > 0) parts.push(`${s.serverTimeouts} server timeout`);
  if (s.timeouts > 0) parts.push(`${s.timeouts} timeout`);
  if (s.networkErrors > 0) parts.push(`${s.networkErrors} network/CORS`);
  if (s.cancelled > 0) parts.push(`${s.cancelled} cancelled`);
  if (s.slowestMs > 0) parts.push(`slowest ${Math.round(s.slowestMs / 100) / 10} s`);
  return `${host} ${s.requests} req: ${parts.join(', ') || '-'}`;
}

/** Every host, the busiest first. */
export function netLogLine(stats: ReadonlyMap<string, HostStats>): string {
  return [...stats.entries()]
    .sort((a, b) => b[1].requests - a[1].requests)
    .map(([h, s]) => hostLine(h, s))
    .join(' | ');
}
