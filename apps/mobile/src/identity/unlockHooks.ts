/**
 * Other ways to open my identity in a browser that does not have it, for the unlock screen
 * (src/ncKeys/NcKeysGate.tsx). The passkey module (`identity/passkey.ts`, WebAuthn PRF) registers
 * itself here when it is part of the build:
 *
 *   registerPasskeyUnlock({ available, unlock });
 *
 * - `available()`: a passkey of mine can be used in this browser on this origin.
 * - `unlock()`: asks for the passkey and gives my identity secret as the primary device keeps it
 *   (b64url TLPI) and the certified read address of my storage (null: the Nextcloud folder's).
 *
 * The unlock screen then asks "Is this a public or shared computer?" (memory-only session,
 * src/session/memoryOnly.ts) and restores exactly as with the Nextcloud key copy
 * (ncKeys/deposit.ts `restoreFromPayload`). Nothing here depends on how the passkey works.
 */
export interface PasskeyUnlock {
  available(): Promise<boolean>;
  unlock(): Promise<{ primaryIdentity: string; location: string | null }>;
}

let passkey: PasskeyUnlock | null = null;

export function registerPasskeyUnlock(p: PasskeyUnlock | null): void {
  passkey = p;
}

export function passkeyUnlock(): PasskeyUnlock | null {
  return passkey;
}
