/**
 * "Sign in with my passkey" (identity/passkey.ts), as one block the first-launch and unlock screens
 * can place where they want: the storage read address (from the kit; skipped when the screen
 * already has storage access, for example the Nextcloud session: `location` + `deps`), then one
 * WebAuthn prompt (this device's passkeys, or a phone by QR code). `onJoined` gets the same result
 * as the other ways of adding a device (`IdentityApi.adoptJoined`).
 */
import { useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { HttpsReadOnlyAdapter } from '@triangulair/storage';

import { Button } from '../components/ui';
import type { Joined, NewDeviceDeps } from '../devices/sessions';
import { ErrorText } from '../devices/ui';
import { Frame } from '../firstLaunch/Frame';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { writeAdapter } from '../storage/adapters';
import { Field } from '../storage/components';
import { isIpHost, signInErrorCode, signInWithPasskey } from './passkey';

/** The default: anonymous reads at the read address, like the restore with the 12 words. */
export const PASSKEY_DEFAULT_DEPS: NewDeviceDeps = {
  readAdapter: (location) => new HttpsReadOnlyAdapter({ baseUrl: location }),
  writeAdapter: (config) => writeAdapter(config),
};

/**
 * Whether to show the entry at all: a browser with WebAuthn on a site name (the PRF support is
 * checked when the passkey is used; a passkey without it says so).
 */
export function passkeyEntryVisible(): boolean {
  const w = (globalThis as { window?: { document?: unknown; PublicKeyCredential?: unknown; isSecureContext?: boolean; location?: { hostname?: string } } }).window;
  return !!w && typeof w.document !== 'undefined' && !!w.PublicKeyCredential && w.isSecureContext !== false && !isIpHost(w.location?.hostname ?? '');
}

export function PasskeySignIn({ onJoined, location, deps = PASSKEY_DEFAULT_DEPS }: { onJoined: (j: Joined) => void; location?: string; deps?: NewDeviceDeps }) {
  const { t } = useI18n();
  const c = useUiColors();
  const [address, setAddress] = useState(location ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      onJoined(await signInWithPasskey(address, deps));
    } catch (e) {
      const code = signInErrorCode(e);
      setError(code.startsWith('restore-') ? `device.error.${code.slice(8)}` : `passkey.error.${code}`);
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: 12 }} testID="passkey-signin">
      <Frame.Note>{t('passkey.signIn.lead')}</Frame.Note>
      {location === undefined && (
        <Field label={t('passkey.signIn.address')} value={address} onChange={setAddress} keyboard="url" placeholder="https://…" help={t('passkey.signIn.addressHelp')} testID="passkey-signin-address" />
      )}
      {error && <ErrorText testID="passkey-signin-error">{t(error)}</ErrorText>}
      {busy ? <ActivityIndicator color={c.accent} /> : <Button label={t('passkey.signIn.go')} onPress={() => void go()} disabled={!address.trim()} testID="passkey-signin-go" />}
    </View>
  );
}
