/**
 * The new device's answer (its request link, `/d#` with first byte 2) belongs to the "Add a device"
 * screen that made the link, while that screen waits for it (devices/add.tsx registers here). "Open
 * a link" (or a deep link) hands it over, so it can be pasted anywhere in the app.
 *
 * Web: the answer often comes back as a link clicked in a mail, which opens the web app in another
 * tab. That tab hands it to the waiting screen of this browser's other tab over a BroadcastChannel
 * (same origin only; the request carries no secret: public keys and a name, sealed under the
 * channel key), and says to go back there.
 */
type Handler = (text: string) => void;

const CHANNEL = 'triangulair-device-request';
const ACK_MS = 1500;

let handler: Handler | null = null;

function channel(): BroadcastChannel | null {
  return typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL) : null;
}

/** Registers the waiting screen; returns the function that unregisters it. */
export function waitForDeviceRequest(h: Handler): () => void {
  handler = h;
  const bc = channel();
  if (bc) {
    bc.onmessage = (e: MessageEvent) => {
      const m = e.data as { kind?: string; text?: unknown; id?: unknown };
      if (m?.kind !== 'request' || typeof m.text !== 'string' || typeof m.id !== 'string' || handler !== h) return;
      bc.postMessage({ kind: 'ack', id: m.id });
      h(m.text);
    };
  }
  return () => {
    if (handler === h) handler = null;
    bc?.close();
  };
}

/**
 * Hands the request to the waiting screen: 'here' (this tab), 'other-tab' (another tab of this
 * browser took it), or false when no screen waits for one.
 */
export async function deliverDeviceRequest(text: string): Promise<'here' | 'other-tab' | false> {
  if (handler) {
    handler(text);
    return 'here';
  }
  const bc = channel();
  if (!bc) return false;
  const id = Math.random().toString(36).slice(2);
  try {
    return await new Promise<'other-tab' | false>((resolve) => {
      const timer = setTimeout(() => resolve(false), ACK_MS);
      bc.onmessage = (e: MessageEvent) => {
        const m = e.data as { kind?: string; id?: unknown };
        if (m?.kind === 'ack' && m.id === id) {
          clearTimeout(timer);
          resolve('other-tab');
        }
      };
      bc.postMessage({ kind: 'request', text, id });
    });
  } finally {
    bc.close();
  }
}
