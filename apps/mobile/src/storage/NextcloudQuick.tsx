/**
 * "Connect my Nextcloud" in one field (UX audit, journey A): the address (a bare domain is fine),
 * "Connect", the Nextcloud page to allow access (Login Flow v2: the account and an app password
 * come back by themselves), then the folder, its read-only public link, the connection test and
 * the certificate, chained (nextcloudAuto.ts). Details appear only when something fails.
 *
 * Used by the first launch (app/welcome/storage.tsx) and by Settings › Storage when no storage is
 * set yet (app/storage/setup.tsx). A device without the master key asks for the 12 words at the end.
 */
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Text, View } from 'react-native';

import { Banner, Button } from '../components/ui';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useIdentity } from '../identity/IdentityProvider';
import type { MasterKeySource } from './certify';
import { MasterKeyPrompt, TestResults, Field } from './components';
import type { StorageConfig } from './config';
import { runConnectionTest, type TestReport } from './connectionTest';
import { linkTestAndUse, type AutoResult, type AutoStep } from './nextcloudAuto';
import { NextcloudError, ensurePublicShare, nextcloudUserId, startLoginFlow, waitForLogin, type NextcloudProblem } from './nextcloud';
import { useStorage } from './StorageProvider';

type Phase =
  | { k: 'idle' }
  | { k: 'starting' }
  | { k: 'waiting'; loginUrl: string }
  | { k: 'working'; step: AutoStep }
  /** Tested; waiting for the 12 words (no master key here) or for "use this folder" (it holds content). */
  | { k: 'confirm'; config: StorageConfig; existing: boolean }
  | { k: 'done'; host: string }
  | { k: 'problem'; text: string; report?: TestReport };

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function NextcloudQuick({ onDone, onStart, testID = 'nc-quick' }: { onDone: (host: string) => void; onStart?: () => void; testID?: string }) {
  const { t } = useI18n();
  const c = useUiColors();
  const storage = useStorage();
  const identity = useIdentity();
  const primary = identity.state.kind === 'ready' && identity.state.record.primary;
  const [server, setServer] = useState('');
  const [phase, setPhase] = useState<Phase>({ k: 'idle' });
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const problemText = (r: Extract<AutoResult, { ok: false }>): string => {
    if (r.step === 'test') return t('onboarding.storage.problem.test');
    if (r.step === 'certify') return t('storage.setup.error.certify');
    return r.problem === 'config' ? t('storage.nc.problem.failed') : t(`storage.nc.problem.${r.problem}`);
  };

  const finish = (config: StorageConfig) => {
    const host = hostOf(config.readUrl);
    setPhase({ k: 'done', host });
    onDone(host);
  };

  const certify = async (config: StorageConfig, master: MasterKeySource) => {
    setPhase({ k: 'working', step: 'certify' });
    try {
      await storage.switchTo(config, master);
      finish(config);
    } catch (e) {
      setPhase({ k: 'problem', text: t(e instanceof Error && e.message === 'phrase-mismatch' ? 'storage.setup.error.phrase' : 'storage.setup.error.certify') });
    }
  };

  const connect = async () => {
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    onStart?.();
    setPhase({ k: 'starting' });
    try {
      const flow = await startLoginFlow(server);
      setPhase({ k: 'waiting', loginUrl: flow.loginUrl });
      await Linking.openURL(flow.loginUrl).catch(() => undefined);
      const login = await waitForLogin(flow, { signal: ctl.signal });
      const r = await linkTestAndUse(login, {
        userId: (s, creds) => nextcloudUserId(s, creds),
        ensureShare: (s, id, creds) => ensurePublicShare(s, id, creds),
        test: (config) =>
          runConnectionTest(config, {
            platform: Platform.OS === 'web' ? 'web' : 'native',
            origin: Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : null,
          }),
        certify: primary ? (config) => storage.switchTo(config, { kind: 'primary' }).then(() => undefined) : undefined,
        onStep: (step) => !ctl.signal.aborted && setPhase({ k: 'working', step }),
      });
      if (ctl.signal.aborted) return;
      if (!r.ok) return setPhase({ k: 'problem', text: problemText(r), report: r.report });
      if (r.certified) return finish(r.config);
      setPhase({ k: 'confirm', config: r.config, existing: r.report.hasIndex });
    } catch (e) {
      const problem: NextcloudProblem = e instanceof NextcloudError ? e.problem : 'failed';
      setPhase(problem === 'cancelled' ? { k: 'idle' } : { k: 'problem', text: t(`storage.nc.problem.${problem}`) });
    }
  };

  const busy = phase.k === 'starting' || phase.k === 'waiting' || phase.k === 'working';
  if (phase.k === 'done') {
    return (
      <View style={{ gap: 8 }} testID={testID}>
        <Banner testID={`${testID}-ok`}>{`✓ ${t('onboarding.storage.connected', { host: phase.host })}`}</Banner>
        <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2}>
          {t('onboarding.storage.connectedHelp')}
        </Text>
      </View>
    );
  }
  return (
    <View style={{ gap: 10 }} testID={testID}>
      <Field
        label={t('onboarding.storage.ncAddress')}
        value={server}
        onChange={(v) => {
          setServer(v);
          if (phase.k === 'problem') setPhase({ k: 'idle' });
        }}
        placeholder="https://cloud.example.org"
        keyboard="url"
        problems={[]}
        testID={`${testID}-server`}
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button label={t('onboarding.storage.connect')} onPress={() => void connect()} disabled={busy || !server.trim() || !storage.loaded} testID={`${testID}-connect`} />
        {phase.k === 'waiting' && <Button kind="secondary" label={t('storage.nc.cancel')} onPress={() => abort.current?.abort()} testID={`${testID}-cancel`} />}
      </View>
      {phase.k === 'waiting' && (
        <>
          <Banner testID={`${testID}-waiting`}>{t('onboarding.storage.waiting')}</Banner>
          <View style={{ alignSelf: 'flex-start' }}>
            <Button kind="secondary" label={t('storage.nc.openAgain')} onPress={() => void Linking.openURL(phase.loginUrl).catch(() => undefined)} testID={`${testID}-open`} />
          </View>
        </>
      )}
      {(phase.k === 'starting' || phase.k === 'working') && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} accessibilityLiveRegion="polite" testID={`${testID}-working`}>
          <ActivityIndicator color={c.accent} />
          <Text style={{ color: c.textMuted, fontSize: 14, flexShrink: 1 }} maxFontSizeMultiplier={2}>
            {t(phase.k === 'starting' ? 'onboarding.storage.step.start' : `onboarding.storage.step.${phase.step}`)}
          </Text>
        </View>
      )}
      {phase.k === 'confirm' && (
        <View style={{ gap: 8 }}>
          {phase.existing && <Banner tone="warning">{t('storage.setup.hasIndex')}</Banner>}
          {primary ? (
            <Button label={t('onboarding.storage.useFolder')} onPress={() => void certify(phase.config, { kind: 'primary' })} testID={`${testID}-use`} />
          ) : (
            <MasterKeyPrompt actionLabel={t('storage.setup.use')} onReady={(m) => void certify(phase.config, m)} testID={`${testID}-master`} />
          )}
        </View>
      )}
      {phase.k === 'problem' && (
        <>
          <Banner tone="warning" testID={`${testID}-problem`}>
            {phase.text}
          </Banner>
          {phase.report && <TestResults steps={phase.report.steps} />}
        </>
      )}
    </View>
  );
}
