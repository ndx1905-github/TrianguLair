/**
 * Native file access for import/export: the system document picker
 * (expo-document-picker), the file read as bytes (expo-file-system, needed for
 * KMZ) and the share sheet for the export (expo-sharing: save to Files, send
 * by mail…). These are native modules: a new development build is needed.
 */
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { IMPORT_LIMITS, ImportLimitError, type ImportFile } from '@triangulair/import';
import { abortError } from './readBoundedStream';

/**
 * `onSelected`: a file was chosen and is being read. A file over the import size limit is refused
 * before it is read into memory.
 */
/** `_accept`: web only (the picker here offers every type, see below). */
export async function pickImportFile(signal?: AbortSignal, onSelected?: () => void, _accept?: string): Promise<ImportFile | null> {
  // Any type: the formats are told apart by content (a Mapstr or TrianguLair ZIP, KMZ, CSV, GeoJSON…);
  // pickers often give a .geojson or .kmz a generic type, so a type list would grey them out.
  const r = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true, multiple: false });
  if (signal?.aborted) throw abortError();
  if (r.canceled || !r.assets?.[0]) return null;
  const asset = r.assets[0];
  const file = new File(asset.uri);
  const size = typeof asset.size === 'number' ? asset.size : file.size;
  if (typeof size === 'number' && size > IMPORT_LIMITS.inputBytes) throw new ImportLimitError('inputBytes', IMPORT_LIMITS.inputBytes);
  onSelected?.();
  const bytes = await file.bytes();
  if (signal?.aborted) throw abortError();
  if (bytes.byteLength > IMPORT_LIMITS.inputBytes) throw new ImportLimitError('inputBytes', IMPORT_LIMITS.inputBytes);
  return { name: asset.name, bytes };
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
