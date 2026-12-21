/**
 * Web file access for import/export (testing build): a hidden file input, and
 * the export offered to the share sheet when the browser can share files
 * (mobile browsers), otherwise downloaded.
 */
import { IMPORT_LIMITS, ImportLimitError, type ImportFile } from '@triangulair/import';
import { abortError, readBoundedStream } from './readBoundedStream';

export const IMPORT_ACCEPT = '.json,.geojson,.umap,.kml,.kmz,.zip,.csv,.tsv,.txt,application/json,application/geo+json,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz,application/zip,application/x-zip-compressed,text/csv';

/**
 * `onSelected`: a file was chosen and is being read. A file over the import size limit is refused
 * before it is read; the read is streamed into a buffer of the announced size and can be cancelled
 * with `signal`.
 */
/** `accept`: the file types offered (default: the import formats). */
export function pickImportFile(signal?: AbortSignal, onSelected?: () => void, accept: string = IMPORT_ACCEPT): Promise<ImportFile | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    input.setAttribute('data-testid', 'import-file-input');
    let settled = false;
    const finish = () => {
      settled = true;
      signal?.removeEventListener('abort', abort);
      input.remove();
    };
    function abort() {
      if (settled) return;
      finish();
      reject(abortError());
    }
    const done = (v: ImportFile | null) => {
      if (settled) return;
      finish();
      resolve(v);
    };
    const fail = (e: unknown) => {
      if (settled) return;
      finish();
      reject(e);
    };
    input.addEventListener('change', () => {
      if (signal?.aborted) return abort();
      const f = input.files?.[0];
      if (!f) return done(null);
      if (f.size > IMPORT_LIMITS.inputBytes) return fail(new ImportLimitError('inputBytes', IMPORT_LIMITS.inputBytes));
      onSelected?.();
      const read =
        typeof f.stream === 'function'
          ? readBoundedStream(f.stream(), f.size, signal)
          : f.arrayBuffer().then((buf) => new Uint8Array(buf));
      read
        .then((bytes) => {
          if (bytes.byteLength > IMPORT_LIMITS.inputBytes) throw new ImportLimitError('inputBytes', IMPORT_LIMITS.inputBytes);
          done({ name: f.name, bytes });
        })
        .catch(fail);
    });
    input.addEventListener('cancel', () => done(null));
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort, { once: true });
    document.body.appendChild(input);
    input.click();
  });
}

export async function saveExportFile(name: string, data: string | Uint8Array, mimeType: string, dialogTitle: string): Promise<'shared' | 'downloaded'> {
  const blob = new Blob([typeof data === 'string' ? data : new Uint8Array(data)], { type: mimeType });
  const file = typeof File === 'function' ? new File([blob], name, { type: mimeType }) : null;
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  if (file && coarse && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: dialogTitle });
      return 'shared';
    } catch (e) {
      if ((e as { name?: string }).name === 'AbortError') return 'shared';
      // fall back to a download
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.setAttribute('data-testid', 'export-download');
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'downloaded';
}
