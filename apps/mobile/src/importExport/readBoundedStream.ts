/** Reads a picked file's stream into a buffer of its announced size, refusing more, and cancels it on abort. */
import { IMPORT_LIMITS, ImportLimitError, ImportUnsupportedError } from '@triangulair/import';

export function abortError(): Error {
  return Object.assign(new Error('The import was cancelled.'), { name: 'AbortError' });
}

/** Consume a picker stream into a size-capped buffer and cancel the underlying reader on abort. */
export async function readBoundedStream(
  stream: ReadableStream<Uint8Array>,
  expectedSize: number,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  if (signal?.aborted) throw abortError();
  if (!Number.isSafeInteger(expectedSize) || expectedSize < 0) {
    throw new ImportUnsupportedError('This file picker cannot safely verify the file size. Nothing was imported.');
  }
  if (expectedSize > IMPORT_LIMITS.inputBytes) throw new ImportLimitError('inputBytes', IMPORT_LIMITS.inputBytes);

  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try {
    reader = stream.getReader();
  } catch {
    throw new ImportUnsupportedError('This runtime cannot safely stream the selected file. Nothing was imported.');
  }
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const bytes = new Uint8Array(expectedSize);
    let offset = 0;
    while (true) {
      if (signal?.aborted) throw abortError();
      const part = await reader.read();
      if (signal?.aborted) throw abortError();
      if (part.done) break;
      if (part.value.byteLength === 0) continue;
      if (part.value.byteLength > expectedSize - offset) {
        throw new ImportUnsupportedError('This file changed while being read. Nothing was imported.');
      }
      offset += part.value.byteLength;
      if (offset > IMPORT_LIMITS.inputBytes) throw new ImportLimitError('inputBytes', IMPORT_LIMITS.inputBytes);
      bytes.set(part.value, offset - part.value.byteLength);
    }
    if (offset !== expectedSize) throw new ImportUnsupportedError('This file changed while being read. Nothing was imported.');
    return bytes;
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (signal?.aborted) throw abortError();
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}
