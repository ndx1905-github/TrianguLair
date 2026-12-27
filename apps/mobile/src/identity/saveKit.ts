/**
 * « Enregistrer » on the recovery kit screen: the best this device offers, in one tap
 * (identity/kit.ts `kitSaveMethod`). On the web the whole text block goes to the clipboard first
 * (Safari wants it inside the tap), then, where the browser has the Credential Management API, the
 * words are offered to its password manager. On a phone, the share sheet (password manager, notes),
 * with the clipboard when it cannot open.
 */
import { Platform, Share } from 'react-native';

import { copySecret } from './clipboard';
import { kitSaveMethod } from './kit';

/** `manager`: offered to the browser's password manager and copied; `copied`; `shared`; `dismissed` (share sheet closed); `failed`. */
export type KitSaveOutcome = 'manager' | 'copied' | 'shared' | 'dismissed' | 'failed';

interface CredentialCtor {
  new (o: { id: string; password: string; name?: string }): unknown;
}

function passwordCredential(): CredentialCtor | null {
  const g = globalThis as unknown as { PasswordCredential?: CredentialCtor; navigator?: { credentials?: { store?: unknown } } };
  return typeof g.PasswordCredential === 'function' && typeof g.navigator?.credentials?.store === 'function' ? g.PasswordCredential : null;
}

export async function saveKitText(o: { text: string; title: string; id: string; password: string }): Promise<KitSaveOutcome> {
  const Cred = Platform.OS === 'web' ? passwordCredential() : null;
  const method = kitSaveMethod({ web: Platform.OS === 'web', passwordCredential: !!Cred });
  if (method === 'share') {
    try {
      const r = await Share.share({ message: o.text, title: o.title });
      return r.action === Share.dismissedAction ? 'dismissed' : 'shared';
    } catch {
      return (await copySecret(o.text)) ? 'copied' : 'failed';
    }
  }
  const copied = await copySecret(o.text);
  if (method === 'manager' && Cred) {
    try {
      const cred = new Cred({ id: o.id, password: o.password, name: o.title });
      const store = (navigator as unknown as { credentials: { store(c: unknown): Promise<unknown> } }).credentials.store(cred);
      // The browser may never answer (no prompt shown): do not wait for it.
      await Promise.race([store, new Promise((r) => setTimeout(r, 3000))]);
      return 'manager';
    } catch {
      // No manager after all: the copy is what remains.
    }
  }
  return copied ? 'copied' : 'failed';
}
