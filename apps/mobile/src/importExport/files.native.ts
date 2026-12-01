/**
 * Native file access for import/export: the system document picker
 * (expo-document-picker), the file read as bytes (expo-file-system, needed for
 * KMZ) and the share sheet for the export (expo-sharing: save to Files, send
 * by mail…). These are native modules: a new development build is needed.
 */
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { ImportFile } from '@triangulair/import';
import { IMPORT_LIMITS, ImportLimitError, ImportUnsupportedError } from '@triangulair/import';
import { abortError, readBoundedStream } from './readBoundedStream';

export async function pickImportFile(signal?: AbortSignal): Promise<ImportFile | null> {
  // Any type: the formats are told apart by content (a Mapstr or TrianguLair ZIP, KMZ, CSV, GeoJSON…);
  // pickers often give a .geojson or .kmz a generic type, so a type list would grey them out.
  const r = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: false, multiple: false });
  if (signal?.aborted) throw abortError();
  if (r.canceled || !r.assets?.[0]) return null;
  const asset = r.assets[0];
  if (typeof asset.size !== 'number' || !Number.isSafeInteger(asset.size) || asset.size < 0) {
    throw new ImportUnsupportedError('This file picker cannot safely verify the file size. Nothing was imported.');
  }
  if (asset.size > IMPORT_LIMITS.inputBytes) throw new ImportLimitError('inputBytes', IMPORT_LIMITS.inputBytes);
  const source = new File(asset.uri);
  const size = source.size;
  if (size !== asset.size) {
    throw new ImportUnsupportedError('This file picker cannot safely verify the file size. Nothing was imported.');
  }
  if (typeof source.stream !== 'function') {
    throw new ImportUnsupportedError('This native runtime cannot safely stream the selected file. Nothing was imported.');
  }
  return { name: asset.name, bytes: await readBoundedStream(source.stream(), size, signal) };
}

/**
 * Writes the export to the cache and opens the share sheet. Returns how it was handed over. The file
 * holds my photos decrypted (the archive): it is deleted from the cache once the share sheet closes.
 */
export async function saveExportFile(name: string, data: string | Uint8Array, mimeType: string, dialogTitle: string): Promise<'shared' | 'downloaded'> {
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  file.write(data);
  try {
    if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
    await Sharing.shareAsync(file.uri, { mimeType, UTI: mimeType === 'application/zip' ? 'public.zip-archive' : 'public.json', dialogTitle });
  } finally {
    try {
      if (file.exists) file.delete();
    } catch {
      // the OS clears the cache folder eventually
    }
  }
  return 'shared';
}
