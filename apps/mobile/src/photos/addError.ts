/**
 * What the card says when a photo could not be added, and the "Details" line under it (pure; both
 * platforms). Each failure gets its own message: a file that could not be opened, a photo the
 * browser cannot read (HEIC: how to get a JPEG), a photo it read but could not convert, and a photo
 * it read and converted but could not keep on this device (encryption, storage), which is never
 * "this image cannot be read".
 *
 * The details name the file's type, extension, size and first bytes, the step that failed and the
 * error; they are copyable and written to the technical log. Never the file name, never the image,
 * never its position.
 */
import { PhotoError } from '@triangulair/sync';

import { diagnosticsLine, errorText, extensionOf, hexMagic, type PhotoDiagnostics } from './decode';
import { sniffFormat } from './location';
import { PhotoProcessError, type Picked, type PhotoStep } from './pick.types';

/** `process`: reading and converting the photo; `save`: keeping it on this device (`Photos.add`). */
export type AddPhase = 'process' | 'save';

export interface AddFailure {
  /** The i18n key of the card's message. */
  key: string;
  step: PhotoStep;
  error: string;
}

const CRYPTO = /crypt|cipher|sodium|nacl|\bkey\b/i;

export function classifyAddError(e: unknown, phase: AddPhase): AddFailure {
  const error = errorText(e, 300);
  if (e instanceof PhotoProcessError) {
    const key = e.code === 'heic' ? 'photos.error.heic' : e.code === 'read' ? 'photos.error.read' : e.code === 'encode' ? 'photos.error.encode' : 'photos.error.format';
    return { key, step: e.step, error };
  }
  if (phase === 'save') {
    if (e instanceof PhotoError) {
      if (e.code === 'no-save') return { key: 'photos.saveFirst', step: 'storage', error };
      // Our own converted image was refused by the checks before storing: a conversion problem.
      return { key: 'photos.error.encode', step: 'encode', error };
    }
    const name = e instanceof Error ? `${e.name} ${e.message}` : String(e);
    return { key: 'photos.error.save', step: CRYPTO.test(name) ? 'encryption' : 'storage', error };
  }
  return { key: 'photos.error.other', step: 'encode', error };
}

/** The picked file's name, when the platform gives one (a web File); never shown, only its extension. */
function nameOf(p: Picked): string {
  const f = p.file as { name?: unknown } | undefined;
  return typeof f?.name === 'string' ? f.name : p.uri;
}

/** The "Details" of a failure, from the picked file and its first bytes (`head`, null when unread). */
export function describeFailure(p: Picked, head: Uint8Array | null, f: Pick<AddFailure, 'step' | 'error'>): PhotoDiagnostics {
  return {
    type: p.file?.type ?? '',
    ext: extensionOf(nameOf(p)),
    size: p.file ? p.file.size : null,
    magic: hexMagic(head),
    sniffed: head ? sniffFormat(head) : undefined,
    step: f.step,
    error: f.error,
  };
}

/** One line of the technical log: `2026-12-07T10:00:00.000Z photo not added: type=… step=… error=…`. */
export function photoLogLine(what: 'not added' | 'stored as is', d: PhotoDiagnostics, at: number): string {
  return `${new Date(at).toISOString()} photo ${what}: ${diagnosticsLine(d)}`;
}
