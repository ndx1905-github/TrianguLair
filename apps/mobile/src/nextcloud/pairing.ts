/**
 * "Add my phone" from the page inside Nextcloud: the existing "link + code" transfer of
 * src/devices (channel.ts, sessions.ts; the crypto package is unchanged), handed over as one QR code.
 *
 * The computer shows a QR code of `<web>/pair#<device link payload>.<6-word code>`: the public
 * route of the app on the same Nextcloud, with the device link's payload (slot and read address,
 * no secret) and the code after "#", which the browser never sends to the server. The phone opens
 * it, gets its own app password with Login Flow v2 (one tap, "Grant access" on its Nextcloud), so it
 * can write its request next to the invitation itself (no link to send back), shows the 12-digit
 * number of its new key, and the computer approves once the user typed the last 4 digits there.
 * As with a QR code scanned side by side, the code travels with the link: what authenticates the
 * phone is the number checked on both screens, and nothing is given before the approval.
 *
 * On an iPhone, a web app added to the Home Screen does not share its storage with Safari: the
 * transfer must end in the installed app. `pairManifestUrl` is the manifest whose start address
 * carries the transfer (`<web>/pair?ref=…`), so the app added from that page opens on it.
 */

/** Separates the device link payload (base64url) from the code (words joined by "-"). */
const SEP = '.';
const B64URL = /^[A-Za-z0-9_-]+$/;
const WORD = /^[a-z]{3,12}$/;

/** The device link's payload: what follows "/d#". */
function payloadOf(deviceLink: string): string {
  const m = /\/d#([A-Za-z0-9_-]+)\s*$/.exec(deviceLink.trim());
  if (!m) throw new Error('bad-link');
  return m[1]!;
}

function words(code: string): string[] {
  const w = code.trim().toLowerCase().split(/[\s-]+/).filter(Boolean);
  if (w.length !== 6 || !w.every((x) => WORD.test(x))) throw new Error('bad-code');
  return w;
}

/** What the QR code on the computer holds. */
export function pairReference(deviceLink: string, code: string): string {
  return `${payloadOf(deviceLink)}${SEP}${words(code).join('-')}`;
}

export function pairUrl(web: string, deviceLink: string, code: string): string {
  return `${web.replace(/\/+$/, '')}/pair#${pairReference(deviceLink, code)}`;
}

export interface PairTarget {
  /** The device link as `LinkReceiver.open` takes it. */
  deviceLink: string;
  code: string;
  /** The reference itself (for the iPhone manifest). */
  ref: string;
}

/**
 * The transfer in `#<ref>` (the scanned address) or `?ref=<ref>` (the Home Screen app's start
 * address). Null when absent or damaged.
 */
export function parsePairReference(ref: string | null | undefined, web: string): PairTarget | null {
  const r = (ref ?? '').trim().replace(/^[#?]/, '').replace(/^ref=/, '');
  let text: string;
  try {
    text = decodeURIComponent(r);
  } catch {
    return null;
  }
  const i = text.lastIndexOf(SEP);
  if (i <= 0 || text.length > 1000) return null;
  const payload = text.slice(0, i);
  if (!B64URL.test(payload)) return null;
  let w: string[];
  try {
    w = words(text.slice(i + 1));
  } catch {
    return null;
  }
  return { deviceLink: `${web.replace(/\/+$/, '')}/d#${payload}`, code: w.join(' '), ref: `${payload}${SEP}${w.join('-')}` };
}

/** The manifest of an iPhone Home Screen app that opens on this transfer (served by the Nextcloud app). */
export function pairManifestUrl(web: string, ref: string): string {
  return `${web.replace(/\/+$/, '')}/pair.webmanifest?ref=${encodeURIComponent(ref)}`;
}
