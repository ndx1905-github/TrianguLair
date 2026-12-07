import type { PhotoInput } from '@triangulair/sync';

import type { PhotoMeta } from './location';

/** What the platform pickers hand to the processing step. */
export interface Picked {
  /** A URI the platform can load (file:// on the phone, blob: or data: on the web). */
  uri: string;
  width: number;
  height: number;
  /** Web: the chosen file. */
  file?: Blob;
  /** Phone: where and when it was taken, from the picker's EXIF (read before re-encoding). */
  meta?: PhotoMeta | null;
}

export type PickSource = 'camera' | 'library';

/**
 * The step of adding a photo that failed (the card's "Details" line, the technical log): reading
 * the file, recognising its format, the browser's decoders, drawing it down, the encoder, reading
 * its EXIF (never fatal: only logged), then encryption and storage on this device.
 */
export type PhotoStep = 'read' | 'sniff' | 'createImageBitmap' | 'img decode' | 'canvas draw' | 'toBlob' | 'encode' | 'EXIF parse' | 'encryption' | 'storage';

/**
 * The image could not be read or encoded. `heic`: a HEIC / HEIF photo this browser cannot decode
 * (the card says how to get a JPEG); `format`: not an image the platform can read; `encode`: the
 * platform could not write any of our formats; `read`: the file itself could not be opened (iOS:
 * a photo still in iCloud, a file that went away). `step`: where it failed.
 */
export class PhotoProcessError extends Error {
  readonly step: PhotoStep;
  constructor(
    readonly code: 'format' | 'heic' | 'encode' | 'read',
    msg: string,
    step?: PhotoStep,
  ) {
    super(msg);
    this.name = 'PhotoProcessError';
    this.step = step ?? (code === 'read' ? 'read' : code === 'encode' ? 'encode' : 'createImageBitmap');
  }
}

/**
 * A processed photo. `fallback`: the platform could not re-encode it and it was stored as it is
 * (asis.ts), with what failed first (for the technical log).
 */
export interface Processed extends PhotoInput {
  fallback?: { step: PhotoStep; error: string };
}

/** Camera or photo library permission refused. */
export class PhotoPermissionError extends Error {
  constructor() {
    super('permission refused');
    this.name = 'PhotoPermissionError';
  }
}
