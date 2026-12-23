/**
 * "Contribute" on a community map's public page (`/v#c.…`): the page sets this session flag before
 * opening the app with the map's link (`/c#…`), so that a browser without an identity starts the
 * first launch with the link kept for afterwards, instead of showing the public page again. Only a
 * flag (the link itself stays in the address, then in the secret store).
 */
export const CONTRIBUTE_FLAG = 'tl-community-contribute';

/** Reads and clears the flag (web only; false elsewhere). */
export function takeContributeFlag(): boolean {
  try {
    const s = (globalThis as { sessionStorage?: Storage }).sessionStorage;
    if (!s) return false;
    const on = s.getItem(CONTRIBUTE_FLAG) === '1';
    if (on) s.removeItem(CONTRIBUTE_FLAG);
    return on;
  } catch {
    return false;
  }
}
