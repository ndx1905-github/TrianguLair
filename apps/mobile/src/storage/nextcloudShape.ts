/**
 * The Nextcloud server and folder of a WebDAV address (`<server>/remote.php/dav/files/<user>/<folder>/`
 * or the legacy `<server>/remote.php/webdav/<folder>/`), without dependencies (storage/config.ts
 * and storage/nextcloudDetect.ts use it).
 */
export interface NextcloudShape {
  /** Base URL without trailing slash ("https://x.org/nextcloud"). */
  server: string;
  /** The folder's path in the user's files ("/TrianguLair"), "" for the root. */
  folderPath: string;
  /** The account id of a `dav/files` address (absent for the legacy `webdav` one). */
  userId?: string;
}

const DAV_FILES = /^(.*?)\/remote\.php\/dav\/files\/([^/]+)(?:\/(.*))?$/;
const LEGACY = /^(.*?)\/remote\.php\/webdav(?:\/(.*))?$/;

function decode(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

/** The Nextcloud server and folder of a WebDAV address, or null when it has neither shape. */
export function nextcloudShape(url: string): NextcloudShape | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const files = DAV_FILES.exec(u.pathname);
  const legacy = files ? null : LEGACY.exec(u.pathname);
  const m = files ?? legacy;
  if (!m) return null;
  const rest = (files ? files[3] : legacy![2]) ?? '';
  const folder = decode(rest.replace(/\/+$/, ''));
  const userId = files ? decode(files[2]!) : undefined;
  if (folder === null || userId === null) return null;
  return {
    server: `${u.protocol}//${u.host}${m[1]!.replace(/\/+$/, '')}`,
    folderPath: folder ? `/${folder}` : '',
    ...(userId && { userId }),
  };
}
