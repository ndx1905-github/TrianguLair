// SPDX-License-Identifier: MPL-2.0
/**
 * Import safety budgets (decimal bytes). They refuse zip bombs, absurdly deep
 * or huge documents and runaway parser work *before* anything is allocated or
 * written, while staying far above real exports: a TrianguLair archive of
 * several thousand places with their photos (full images up to 1.5 MiB plus
 * thumbnails, stored uncompressed), a Mapstr, Pin Drop or Google Takeout
 * export, or a KML from Google My Maps.
 */
import { Unzip, UnzipInflate, UnzipPassThrough, unzipSync, type Unzipped } from 'fflate';
export const IMPORT_LIMITS = Object.freeze({
  /** The picked file itself. */
  inputBytes: 1_000_000_000,
  /** All selected archive members once decompressed, declared and actual. */
  expandedBytes: 1_500_000_000,
  /** One archive member (the former document cap was 256 MiB). */
  entryBytes: 268_435_456,
  /** Archive members (a photo is two: full image and thumbnail). */
  entries: 50_000,
  /** Places, tags, lists and other counted records. */
  records: 500_000,
  /** JSON / XML nesting. */
  depth: 64,
});

export type ImportLimitKind = keyof typeof IMPORT_LIMITS;
export type ImportLimits = { readonly [K in ImportLimitKind]: number };
export type ImportStructuralLimit = 'csvCells' | 'csvColumns' | 'jsonTokens' | 'xmlNodes';
export class ImportLimitError extends Error {
  readonly code = 'import-limit';
  constructor(readonly limit: ImportLimitKind | ImportStructuralLimit, readonly maximum: number) {
    super(`Import exceeds the supported ${limit} safety limit (${maximum}).`);
    this.name = 'ImportLimitError';
  }
}
export class ImportUnsupportedError extends Error {
  readonly code = 'import-unsupported';
  constructor(message = 'This runtime cannot safely extract this archive. Nothing was imported.') {
    super(message);
    this.name = 'ImportUnsupportedError';
  }
}

export function enforceImportLimit(kind: ImportLimitKind, actual: number, limits: ImportLimits = IMPORT_LIMITS): void {
  if (!Number.isSafeInteger(actual) || actual > limits[kind]) {
    throw new ImportLimitError(kind, limits[kind]);
  }
}

/** Must be called before converting bytes to text or handing them to a parser. */
export function utf8ByteLength(text: string, stopAfter = Number.MAX_SAFE_INTEGER): number {
  let size = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) size += 1;
    else if (c < 0x800) size += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) { size += 4; i++; }
      else size += 3; // WHATWG UTF-8 encodes an unpaired surrogate as U+FFFD.
    } else size += 3; // Includes unpaired low surrogates (also replaced by U+FFFD).
    if (size > stopAfter) return size;
  }
  return size;
}

export function checkImportInput(file: { bytes?: Uint8Array; text?: string }, limits: ImportLimits = IMPORT_LIMITS): void {
  if (file.bytes) enforceImportLimit('inputBytes', file.bytes.byteLength, limits);
  if (file.text !== undefined) {
    // UTF-8 size, computed without allocating a second encoded copy.
    enforceImportLimit('inputBytes', utf8ByteLength(file.text, limits.inputBytes), limits);
  }
}

const COUNTED_ARRAYS = new Set(['features', 'places', 'data', 'lists', 'tags', 'tag_mappings', 'items', 'media']);
/**
 * fflate 0.8.3's synchronous Inflate grows its working output buffer in
 * 131072-byte steps. DEFLATE can emit at most 258 bytes for a two-bit
 * length/distance pair (1032:1 byte ratio). An incomplete stored block can
 * leave at most 65535 raw bytes buffered, plus one 1024-byte feed (≤1.06 MB
 * DEFLATE output): under 1.13 MB per callback. cbuf's doubling/step growth
 * stays under 2.5 MB. We reject callbacks over 1.2 MB before retaining them.
 * Keep fflate version pinned by the package lock and revisit this source
 * audit if that implementation changes.
 */
export const ZIP_INPUT_CHUNK_BYTES = 1024;
export const ZIP_MAX_OUTPUT_OVERSHOOT_BYTES = 1_200_000;
export const ZIP_MAX_DECODER_WORKING_BYTES = 2_500_000;
export const MAX_CSV_COLUMNS = 1_024;
export const MAX_CSV_CELLS = 20_000_000;
export const MAX_JSON_TOKENS = 64_000_000;
export const MAX_XML_NODES = 16_000_000;
export const MAX_XML_TAG_BYTES = 4_000_000;
export const MAX_XML_ATTRIBUTES = 1_024;

/** Validate JSON nesting and aggregate count-bearing arrays before JSON.parse allocates objects. */
export function validateJsonText(text: string, limits: ImportLimits = IMPORT_LIMITS, maxTokens = MAX_JSON_TOKENS): void {
  type Frame = { kind: '{' | '['; key?: string; currentKey?: string | undefined; keyExpected?: boolean; escape?: boolean; string?: boolean; stringStart?: number; readingKey?: boolean };
  const stack: Frame[] = [];
  let count = 0;
  let tokens = 0;
  const token = () => {
    if (++tokens > maxTokens) throw new ImportLimitError('jsonTokens', maxTokens);
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const top = stack[stack.length - 1];
    if (top?.string) {
      if (top.escape) top.escape = false;
      else if (ch === '\\') top.escape = true;
      else if (ch === '"') {
        top.string = false;
        if (top.kind === '{' && top.readingKey) {
          if (i - top.stringStart! <= 128) {
            try { top.currentKey = JSON.parse(text.slice(top.stringStart!, i + 1)) as string; } catch { top.currentKey = undefined; }
          } else top.currentKey = undefined;
          top.readingKey = false;
        }
      }
      continue;
    }
    if (ch === '"') {
      token();
      if (top) {
        if (top.kind === '[' && COUNTED_ARRAYS.has(top.key ?? '')) {
          count++;
          enforceImportLimit('records', count, limits);
        }
        top.string = true;
        top.stringStart = i;
        if (top.kind === '{' && top.keyExpected) top.readingKey = true;
      }
      continue;
    }
    if (ch === '{' || ch === '[') {
      token();
      if (top?.kind === '[' && COUNTED_ARRAYS.has(top.key ?? '')) {
        count++;
        enforceImportLimit('records', count, limits);
      }
      if (stack.length + 1 > limits.depth) throw new ImportLimitError('depth', limits.depth);
      const key = top?.kind === '{' ? top.currentKey : undefined;
      if (top?.kind === '{') top.currentKey = undefined;
      stack.push({ kind: ch, ...(key !== undefined && { key }), keyExpected: true });
    } else if (ch === '}' || ch === ']') { token(); stack.pop(); }
    else if (ch === ',' && top?.kind === '{') top.keyExpected = true;
    else if (ch === ':' && top?.kind === '{') top.keyExpected = false;
    else if (top && !/\s/.test(ch) && ch !== ',' && ch !== ':') {
      token();
      if (top.kind === '[' && COUNTED_ARRAYS.has(top.key ?? '')) {
        count++;
        enforceImportLimit('records', count, limits);
      }
      // Do not count subsequent characters of scalar values; jump strings handled above.
      while (i + 1 < text.length && !/[,:}\]\s]/.test(text[i + 1]!)) i++;
    }
  }
}

/** Read ZIP central-directory metadata through fflate without inflating any member. */
export function inspectZip(bytes: Uint8Array, limits: ImportLimits = IMPORT_LIMITS): { name: string; size: number }[] {
  const entries: { name: string; size: number }[] = [];
  const names = new Set<string>();
  let declaredExpanded = 0;
  // Returning false makes fflate skip decompression. Metadata is checked before
  // any selected member can be allocated by the subsequent extraction pass.
  unzipSync(bytes, { filter: (entry) => {
    if (entries.length >= limits.entries) throw new ImportLimitError('entries', limits.entries);
    if (!Number.isSafeInteger(entry.originalSize) || entry.originalSize < 0) throw new ImportUnsupportedError('Archive entry size is unavailable. Nothing was imported.');
    if (names.has(entry.name)) throw new ImportUnsupportedError('Archive contains ambiguous duplicate file names. Nothing was imported.');
    names.add(entry.name);
    declaredExpanded += entry.originalSize;
    enforceImportLimit('expandedBytes', declaredExpanded, limits);
    entries.push({ name: entry.name, size: entry.originalSize });
    return false;
  } });
  return entries;
}

/** One archive's shared metadata and actual-byte accounting across extraction passes. */
export class BoundedZip {
  readonly entries: readonly { name: string; size: number }[];
  private readonly byName: Map<string, number>;
  private actualTotal = 0;
  private readonly extracted = new Set<string>();

  constructor(private readonly bytes: Uint8Array, readonly limits: ImportLimits = IMPORT_LIMITS) {
    this.entries = inspectZip(bytes, limits);
    this.byName = new Map(this.entries.map(({ name, size }) => [name, size]));
  }

  extract(names: ReadonlySet<string>, observe?: (compressedChunk: number, outputChunk: number) => void): Unzipped {
    const selected = this.entries.filter((e) => names.has(e.name));
    let expectedTotal = 0;
    for (const e of selected) {
      if (this.extracted.has(e.name)) throw new ImportUnsupportedError('Archive member selected more than once. Nothing was imported.');
      enforceImportLimit('entryBytes', e.size, this.limits);
      expectedTotal += e.size;
      enforceImportLimit('expandedBytes', this.actualTotal + expectedTotal, this.limits);
    }

    const outputs = new Map<string, Uint8Array<ArrayBuffer>>();
    const sizes = new Map<string, number>();
    const seen = new Set<string>();
    const completed = new Set<string>();
    const localNames = new Set<string>();
    let failure: Error | undefined;
    const unzip = new Unzip((file) => {
      if (failure) return;
      if (localNames.has(file.name) || !this.byName.has(file.name)) {
        failure = new ImportUnsupportedError('Archive entry names changed or repeated during extraction. Nothing was imported.');
        return;
      }
      localNames.add(file.name);
      if (!names.has(file.name)) return;
      seen.add(file.name);
      outputs.set(file.name, new Uint8Array(this.byName.get(file.name)!) as Uint8Array<ArrayBuffer>);
      sizes.set(file.name, 0);
      file.ondata = (err, data, final) => {
        if (failure) { file.terminate(); return; }
        if (err || !data) {
          failure = new ImportUnsupportedError('This archive uses an unsupported or invalid compression method. Nothing was imported.');
          file.terminate();
          return;
        }
        observe?.(0, data.byteLength);
        if (data.byteLength > ZIP_MAX_OUTPUT_OVERSHOOT_BYTES) {
          failure = new ImportUnsupportedError('Archive decoder output exceeded its verified chunk bound. Nothing was imported.');
          file.terminate();
          return;
        }
        const size = (sizes.get(file.name) ?? 0) + data.byteLength;
        if (size > this.byName.get(file.name)!) {
          failure = new ImportUnsupportedError('Archive entry expanded beyond its declared length. Nothing was imported.');
          file.terminate();
          return;
        }
        if (size > this.limits.entryBytes) {
          failure = new ImportLimitError('entryBytes', this.limits.entryBytes);
          file.terminate();
          return;
        }
        if (this.actualTotal + data.byteLength > this.limits.expandedBytes) {
          failure = new ImportLimitError('expandedBytes', this.limits.expandedBytes);
          file.terminate();
          return;
        }
        outputs.get(file.name)!.set(data, size - data.byteLength);
        sizes.set(file.name, size);
        this.actualTotal += data.byteLength;
        if (final) completed.add(file.name);
      };
      try { file.start(); }
      catch { failure = new ImportUnsupportedError(); }
    });
    unzip.register(UnzipInflate);
    unzip.register(UnzipPassThrough);
    try {
      for (let offset = 0; offset < this.bytes.byteLength; offset += ZIP_INPUT_CHUNK_BYTES) {
        if (failure) break;
        const end = Math.min(offset + ZIP_INPUT_CHUNK_BYTES, this.bytes.byteLength);
        observe?.(end - offset, 0);
        unzip.push(this.bytes.subarray(offset, end), end === this.bytes.byteLength);
      }
    } catch { failure ??= new ImportUnsupportedError(); }
    if (failure) throw failure;

    if (localNames.size !== this.entries.length || this.entries.some((e) => !localNames.has(e.name))) {
      throw new ImportUnsupportedError('Archive local entries did not match its directory. Nothing was imported.');
    }
    for (const e of selected) {
      if (!seen.has(e.name) || !completed.has(e.name)) {
        throw new ImportUnsupportedError('A selected archive member was missing or incomplete. Nothing was imported.');
      }
      if (sizes.get(e.name) !== e.size) {
        throw new ImportUnsupportedError('Archive entry length did not match its declared size. Nothing was imported.');
      }
    }
    const out: Unzipped = {};
    for (const e of selected) {
      out[e.name] = outputs.get(e.name)!;
      this.extracted.add(e.name);
    }
    return out;
  }
}

/** Decompress only named members with one-pass archive accounting. */
export function extractZipSelected(bytes: Uint8Array, names: ReadonlySet<string>, limits: ImportLimits = IMPORT_LIMITS): Unzipped {
  return new BoundedZip(bytes, limits).extract(names);
}
