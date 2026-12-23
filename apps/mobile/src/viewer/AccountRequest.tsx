/**
 * "Get TrianguLair" on a public page served by a Nextcloud that hosts guests (hosted/requests.ts):
 * two clear choices, "Install and keep my data where I want" (the usual first launch: my own storage,
 * or Nextcloud quick connect) and "Ask for an account on this server" (a pseudonym and an optional
 * message, sealed to the administrator; the administrator hosts my files but cannot read my places).
 * While a request waits, this browser polls for the answer; an accepted request continues into the
 * hosted invitation (`/join#…`: identity, then the recovery kit, mandatory). Elsewhere (another web
 * app, a server without hosting or without a requests key), "Get TrianguLair" opens the app as before.
 */
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { Banner, Button } from '../components/ui';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { linkOrigin } from '../links/origin';
import { currentNextcloudUrls } from '../nextcloud/env';
import { joinUrl } from '../hosted/api';
import { keptRequest, pollAccountRequest, requestsOpen, sendAccountRequest, withdrawAccountRequest, type KeptRequest, type RequestProblem } from '../hosted/requests';
import { Field } from '../storage/components';
import { rememberedPseudo, rememberPseudo } from './guest';

const POLL_MS = 20_000;

export function useAccountRequests(): { api: string | null; key: string | null } {
  const [api] = useState(() => currentNextcloudUrls()?.api ?? null);
  const [key, setKey] = useState<string | null>(null);
  useEffect(() => {
    if (!api) return;
    let live = true;
    void requestsOpen(api).then((k) => live && setKey(k));
    return () => {
      live = false;
    };
  }, [api]);
  return { api, key };
}

/** The two choices (shown when "Get TrianguLair" is tapped on such a server), or the pending request's state. */
export function AccountChoice({ api, requestsKey, onClose }: { api: string; requestsKey: string | null; onClose: () => void }) {
  const c = useUiColors();
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  const [pseudo, setPseudo] = useState(rememberedPseudo);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<RequestProblem | null>(null);
  const [kept, setKept] = useState<KeptRequest | null>(() => keptRequest());

  const send = async () => {
    if (!requestsKey) return;
    setBusy(true);
    setProblem(null);
    try {
      const r = await sendAccountRequest(api, requestsKey, pseudo, message);
      if (r.ok) {
        rememberPseudo(pseudo);
        setKept(r.kept);
      } else setProblem(r.problem);
    } finally {
      setBusy(false);
    }
  };

  if (kept) return <PendingRequest api={api} kept={kept} onDone={() => setKept(null)} />;
  return (
    <View style={{ gap: 10, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface, width: '100%', maxWidth: 960, alignSelf: 'center' }} testID="account-choice">
      <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }} accessibilityRole="header" maxFontSizeMultiplier={1.8}>
        {t('viewer.getAppLead')}
      </Text>
      <Button label={t('viewer.account.install')} onPress={() => globalThis.location.assign(`${linkOrigin()}/`)} testID="account-choice-install" />
      <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
        {t('viewer.account.installHelp')}
      </Text>
      {requestsKey && (
        <>
          <Button kind="secondary" label={t('viewer.account.ask')} onPress={() => setAsking(true)} testID="account-choice-ask" />
          <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2} testID="account-choice-e2e">
            {t('viewer.account.askHelp')}
          </Text>
        </>
      )}
      {asking && requestsKey && (
        <View style={{ gap: 8 }} testID="account-request-form">
          <Field label={t('viewer.account.pseudo')} value={pseudo} onChange={setPseudo} testID="account-request-pseudo" />
          <Field label={t('viewer.account.message')} value={message} onChange={setMessage} testID="account-request-message" />
          {problem && (
            <Banner tone="warning" testID={`account-request-${problem}`}>
              {t(`viewer.account.problem.${problem}`)}
            </Banner>
          )}
          <Button label={busy ? t('viewer.guest.sending') : t('viewer.account.send')} disabled={busy || !pseudo.trim()} onPress={() => void send()} testID="account-request-send" />
        </View>
      )}
      <Pressable accessibilityRole="button" onPress={onClose} testID="account-choice-close">
        <Text style={{ color: c.accent, fontSize: 14 }}>{t('viewer.guest.close')}</Text>
      </Pressable>
    </View>
  );
}

/** A request sent from this browser: polled while the page is open; accepted, it opens the invitation. */
export function PendingRequest({ api, kept, onDone }: { api: string; kept: KeptRequest; onDone: () => void }) {
  const c = useUiColors();
  const { t } = useI18n();
  const [state, setState] = useState<'pending' | 'refused' | 'gone' | 'failed'>('pending');
  const check = useCallback(async () => {
    const r = await pollAccountRequest(api, kept);
    if (r.kind === 'invited') {
      await withdrawAccountRequest(api, kept);
      globalThis.location.assign(joinUrl(linkOrigin(), r.token));
      return;
    }
    if (r.kind === 'refused' || r.kind === 'gone') {
      await withdrawAccountRequest(api, kept);
    }
    setState(r.kind === 'pending' ? 'pending' : r.kind);
  }, [api, kept]);
  useEffect(() => {
    void check();
    const h = setInterval(() => void check(), POLL_MS);
    return () => clearInterval(h);
  }, [check]);
  return (
    <View style={{ gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface, width: '100%', maxWidth: 960, alignSelf: 'center' }} testID="account-request-pending">
      <Text style={{ color: c.text, fontSize: 15, fontWeight: '600' }} maxFontSizeMultiplier={2} testID={`account-request-state-${state}`}>
        {t(`viewer.account.state.${state}`, { pseudo: kept.pseudo })}
      </Text>
      {state === 'pending' && (
        <Text style={{ color: c.textMuted, fontSize: 13 }} maxFontSizeMultiplier={2}>
          {t('viewer.account.pendingHelp')}
        </Text>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {state === 'pending' && <Button kind="secondary" label={t('viewer.account.check')} onPress={() => void check()} testID="account-request-check" />}
        <Button
          kind="secondary"
          label={t(state === 'pending' ? 'viewer.account.withdraw' : 'viewer.guest.close')}
          onPress={() => void withdrawAccountRequest(api, kept).then(onDone)}
          testID="account-request-withdraw"
        />
      </View>
    </View>
  );
}
