/** Whether a hosted guest's space was deleted by the host (410 `spaceDeleted`): hosted/SpaceDeleted.tsx. */
import type { FetchLike } from '@triangulair/storage';

import type { HostedConfig } from '../storage/config';
import { hostedServer } from './friendHost';

/** Whether my hosted space was deleted by its host (false when unsure: offline, another error). */
export async function spaceDeleted(c: HostedConfig, f?: FetchLike): Promise<boolean> {
  const h = hostedServer(c);
  if (!h) return false;
  try {
    const res = await (f ?? ((i, init) => globalThis.fetch(i, init)))(`${h.guestBase}/invite`, { method: 'GET', headers: { Accept: 'application/json', 'X-TrianguLair-Token': c.token }, credentials: 'omit', cache: 'no-store' });
    if (res.status !== 410) return false;
    const j = (await res.json().catch(() => ({}))) as { error?: unknown };
    return j.error === 'spaceDeleted';
  } catch {
    return false;
  }
}
