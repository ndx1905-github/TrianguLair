/**
 * The file address handed to the public page by "Open a link" on a phone (the page reads the link
 * that opened the app otherwise). In memory only. The web app opens the page with a full page load
 * instead (src/links/useOpenLink.ts), so the page runs without identity or data (app/_layout.tsx).
 */
let pending: string | null = null;

export function setPendingViewerFile(fileUrl: string): void {
  pending = fileUrl;
}

export function takePendingViewerFile(): string | null {
  const p = pending;
  pending = null;
  return p;
}
