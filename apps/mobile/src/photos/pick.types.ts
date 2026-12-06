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
 * The image could not be read or encoded. `heic`: a HEIC / HEIF photo this browser cannot decode
 * (the card says how to get a JPEG); `format`: not an image the platform can read; `encode`: the
 * platform could not write any of our formats.
 */
export class PhotoProcessError extends Error {
  constructor(
    readonly code: 'format' | 'heic' | 'encode',
    msg: string,
  ) {
    super(msg);
    this.name = 'PhotoProcessError';
  }
}

/** Camera or photo library permission refused. */
export class PhotoPermissionError extends Error {
  constructor() {
    super('permission refused');
    this.name = 'PhotoPermissionError';
  }
}
