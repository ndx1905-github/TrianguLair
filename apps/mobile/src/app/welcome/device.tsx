import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Linking, Platform, View } from 'react-native';
import { IosPasteAsk } from '../../links/ClipboardLinkPrompt';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { ready } from '@triangulair/crypto';
import { HttpsReadOnlyAdapter } from '@triangulair/storage';
import * as Clipboard from 'expo-clipboard';

import { Banner, Button } from '../../components/ui';
import { takePendingLink } from '../../contacts/pending';
import { uploadToDrop } from '../../contacts/dropUpload';
import { LinkActions, QrCode } from '../../contacts/ui';
import { confirmDigits, DROP_OFFER_PREFIX } from '../../devices/channel';
import { Scanner } from '../../contacts/Scanner';
import { defaultDeviceName } from '../../devices/local';
import { DropReceiver, LinkReceiver, QrReceiver, RestoreFailed, restoreWithPhrase, type Joined, type NewDeviceDeps } from '../../devices/sessions';
import { ErrorText, Fingerprint, WordsField, useMachine, usePoll } from '../../devices/ui';
import { probe, type ReadFailure } from '../../devices/reach';
import { cleanWordText, wordsFromText } from '../../devices/words';
import { Frame } from '../../firstLaunch/Frame';
import { ToggleRow } from '../../firstLaunch/ToggleRow';
import { useUiColors } from '../../hooks/useUiColors';
import { useI18n } from '../../i18n';
import { useIdentity } from '../../identity/IdentityProvider';
import { passkeyEntryVisible } from '../../identity/PasskeySignIn';
import { useNextcloud } from '../../nextcloud/state';
import { parseKitText } from '../../identity/kit';
import { classifyLink } from '../../links/classify';
import type { OpenNotice } from '../../links/notice';
import { OpenNoticeView } from '../../links/OpenNoticeView';
import { useOpenLink } from '../../links/useOpenLink';
import { writeAdapter } from '../../storage/adapters';
import { ChoiceCard, Field } from '../../storage/components';

type Way = 'onescan' | 'link' | 'phrase';

const deps: NewDeviceDeps = {
  readAdapter: (location) => new HttpsReadOnlyAdapter({ baseUrl: location }),
  writeAdapter: (config) => writeAdapter(config),
  ...(Platform.OS === 'web' && { probe }),
};

/**
 * Under a read failure without an HTTP status: whether the server is there at all from this site
 * (reach.ts), and for a storage hosted by a Nextcloud opened from another origin, a button to do
 * the same step on that Nextcloud's own web app.
 */
function ReadHelp({ failure, way }: { failure: Partial<ReadFailure>; way: 'onescan' | 'link' | 'phrase' }) {
  const { t } = useI18n();
  if (!failure.reach && !failure.openAt) return null;
  const host = failure.openAt ? new URL(failure.openAt).host : '';
  return (
    <View style={{ gap: 8 }} testID="device-read-help">
      {failure.reach && (
        <View testID={`device-reach-${failure.reach}`}>
          <Frame.Note>{t(`device.reach.${failure.reach}`)}</Frame.Note>
        </View>
      )}
      {failure.openAt && (
        <Button
          kind="secondary"
          label={t('device.openAt', { host })}
          onPress={() => void Linking.openURL(`${failure.openAt}welcome/device${way === 'onescan' ? '' : `?way=${way}`}`)}
          testID="device-open-at"
        />
      )}
    </View>
  );
}

/**
 * "I already have an account" (spec "Adding a device", T-206, one scan): one screen that tries the
 * automatic ways first. Keys kept in Nextcloud are offered before this screen (ncKeys/NcKeysGate);
 * a passkey comes first when the browser supports one; then the pairing with my other device, with
 * one scan: this device shows its code (a computer without a camera scans nothing) and, when it has
 * a camera, can scan the other device's code instead. No device name to type (an automatic one,
 * renamed in Settings › Devices). Link + 6-word code and the recovery kit are "Other ways". The new
 * device makes its own keys; the other device (or the 12 words) certifies them; the sharing key,
 * the vault data key and the storage access come with it; then it syncs.
 */
export default function DeviceEntry() {
  const { state, adoptJoined } = useIdentity();
  const { t } = useI18n();
  const router = useRouter();
  const nc = useNextcloud();
  const params = useLocalSearchParams<{ way?: string }>();
  const initial: Way = params.way === 'link' || params.way === 'phrase' ? params.way : 'onescan';
  const [way, setWay] = useState<Way>(initial);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  // My read address, known without asking on the web app of my Nextcloud (the folder's public link).
  const knownLocation = nc.config?.user ? nc.config.share?.readUrl ?? null : null;
  const name = useMemo(() => defaultDeviceName(), []);

  const join = useCallback(
    async (j: Joined) => {
      setJoining(true);
      setJoinError(null);
      try {
        await adoptJoined(j, { deviceName: name, profileName: j.profileName });
        router.replace('/');
      } catch (e) {
        console.error('Could not store the new device', e);
        // Said, not only logged: the screen came back without a word (beta.63 report).
        setJoinError(e instanceof Error && e.message ? e.message.slice(0, 200) : 'error');
        setJoining(false);
      }
    },
    [adoptJoined, name, router],
  );

  if (state.kind === 'ready') return <Redirect href="/" />;
  const back = () => (way !== initial ? setWay(initial) : router.canGoBack() ? router.back() : router.replace('/welcome'));

  return (
    <Frame
      title={t('device.join.title')}
      lead={way === 'onescan' ? t('device.join.lead') : undefined}
      testID="welcome-device-screen"
      actions={
        <>
          {way === 'onescan' && <Button kind="secondary" label={t('device.startInstead')} onPress={() => router.replace('/welcome/profile')} testID="device-start" />}
          <Button kind="secondary" label={t('common.back')} onPress={back} testID="device-back" />
        </>
      }
    >
      {joining ? (
        <ActivityIndicator />
      ) : (
        <>
          <IosPasteAsk />
          {joinError && (
            <Banner tone="warning" testID="device-join-error">
              {t('device.error.store', { reason: joinError })}
            </Banner>
          )}
          {way === 'onescan' && passkeyEntryVisible() && (
            <ChoiceCard title={t('device.passkey')} help={t('device.passkeyHelp')} onPress={() => router.push('/welcome/passkey')} testID="device-passkey" />
          )}
          {way === 'onescan' && <OneScanWay name={name} location={knownLocation} onJoined={join} />}
          {way === 'link' && <LinkWay name={name} onJoined={join} />}
          {way === 'phrase' && <PhraseWay location={knownLocation} onJoined={join} />}
          {way === 'onescan' && (
            <View style={{ gap: 8 }} testID="device-other-ways">
              <Frame.Note>{t('device.otherWays')}</Frame.Note>
              <Button kind="secondary" label={t('device.phrase')} onPress={() => setWay('phrase')} testID="device-phrase" />
              <Button kind="secondary" label={t('device.link')} onPress={() => setWay('link')} testID="device-link" />
            </View>
          )}
        </>
      )}
    </Frame>
  );
}

function useCryptoReady(): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    void ready().then(() => setOk(true));
  }, []);
  return ok;
}

function LinkWay({ name, onJoined }: { name: string; onJoined: (j: Joined) => void }) {
  const { t } = useI18n();
  const c = useUiColors();
  const cryptoOk = useCryptoReady();
  const [receiver, setReceiver] = useState<LinkReceiver | null>(null);
  // The device link opened from outside ("Open a link", the /d# deep link): in memory.
  const [link, setLink] = useState(() => {
    const p = takePendingLink();
    return p && classifyLink(p.text)?.kind === 'device' ? p.text : '';
  });
  const [code, setCode] = useState('');
  const [phrase, setPhrase] = useState('');
  const [notice, setNotice] = useState<OpenNotice | null>(null);
  const { open: openOther } = useOpenLink();
  const s = useMachine(receiver);
  const linkKind = classifyLink(link)?.kind;
  const other = !!linkKind && linkKind !== 'device';

  // The device keys are made once the name is typed and the link opened (a new receiver per try).
  const open = async () => {
    setNotice(null);
    // Another kind of link (an invitation…): it opens where it belongs.
    if (other) {
      setNotice(await openOther(link));
      return;
    }
    const r = receiver && receiver.state.phase === 'enter' ? receiver : new LinkReceiver(deps, name.trim());
    setReceiver(r);
    await r.open(link, cleanWordText(code));
  };
  const poll = useCallback(() => receiver?.poll(), [receiver]);
  usePoll(s?.phase === 'waiting', poll);
  useEffect(() => {
    if (s?.phase === 'approved') onJoined(s.joined);
  }, [s, onJoined]);

  if (!cryptoOk) return <ActivityIndicator color={c.accent} />;
  const enterError = s?.phase === 'enter' ? s.error : undefined;
  if (!s || s.phase === 'enter') {
    return (
      <View style={{ gap: 12 }} testID="device-link-form">
        <Frame.Note>{t('device.link.lead')}</Frame.Note>
        <WordsField label={t('device.link.field')} value={link} onChange={setLink} testID="device-link-input" lines={3} error={enterError === 'bad-link'} />
        <WordsField label={t('device.link.code')} value={code} onChange={setCode} testID="device-code" lines={2} words error={enterError === 'wrong-code'} />
        <Frame.Note>{t('device.link.codeHelp')}</Frame.Note>
        {enterError && <ErrorText testID="device-link-error">{t(`device.error.${enterError}`, { detail: s?.phase === 'enter' ? (s.detail ?? '') : '' })}</ErrorText>}
        {s?.phase === 'enter' && <ReadHelp failure={s} way="link" />}
        {notice && <OpenNoticeView notice={notice} testID="device-link-notice" />}
        <Button label={t('device.link.open')} onPress={() => void open()} disabled={!link.trim() || (!other && wordsFromText(code).length !== 6)} testID="device-link-open" />
      </View>
    );
  }
  if (s.phase === 'opening' || s.phase === 'approved') return <ActivityIndicator color={c.accent} accessibilityLabel={t('device.working')} />;
  if (s.phase === 'failed') {
    return (
      <View style={{ gap: 12 }}>
        <Banner tone="warning" testID="device-link-failed">{t(`device.error.${s.error}`)}</Banner>
        <Button kind="secondary" label={t('add.again')} onPress={() => setReceiver(null)} testID="device-link-again" />
      </View>
    );
  }
  return (
    <View style={{ gap: 12 }} testID="device-link-waiting">
      <Frame.Note>{t('device.link.reply')}</Frame.Note>
      <LinkActions link={s.requestLink} message={t('device.link.message', { link: s.requestLink })} testID="device-request" />
      <Frame.Note>{t('device.link.check')}</Frame.Note>
      <Fingerprint value={confirmDigits(s.fingerprint)} testID="device-digits" />
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <ActivityIndicator color={c.accent} />
        <Frame.Note>{t('device.link.waiting')}</Frame.Note>
      </View>
      <Frame.Note>{t('device.link.orPhrase')}</Frame.Note>
      <WordsField label={t('device.link.phrase')} value={phrase} onChange={setPhrase} testID="device-link-phrase" words error={!!s.error} />
      {s.error && <ErrorText>{t(`device.error.${s.error}`)}</ErrorText>}
      <Button kind="secondary" label={t('device.link.usePhrase')} onPress={() => void receiver?.certifyWithPhrase(phrase)} disabled={wordsFromText(phrase).length !== 12} testID="device-link-use-phrase" />
    </View>
  );
}

/**
 * One scan: my code for the other device to scan (`QrReceiver`; with my read address known here,
 * it fetches its keys by itself), and, with a camera, the other device's code to scan instead
 * (`DropReceiver`). Both show the digits the other device asks about. Without my read address, the
 * other device answers with its own code, scanned or pasted here (the side-by-side way of before).
 */
function OneScanWay({ name, location, onJoined }: { name: string; location: string | null; onJoined: (j: Joined) => void }) {
  const { t } = useI18n();
  const c = useUiColors();
  const cryptoOk = useCryptoReady();
  const [answer, setAnswer] = useState('');
  const receiver = useMemo(() => (cryptoOk ? new QrReceiver(deps, name, { location }) : null), [cryptoOk, name, location]);
  const dropper = useMemo(() => (cryptoOk ? new DropReceiver({ ...deps, upload: (d, f, b) => uploadToDrop(d, f, b) }, name) : null), [cryptoOk, name]);
  const s = useMachine(receiver);
  const ds = useMachine(dropper);
  usePoll(s?.phase === 'showing' && !!s.finds, useCallback(() => receiver?.poll(), [receiver]));
  usePoll(ds?.phase === 'waiting', useCallback(() => dropper?.poll(), [dropper]));
  useEffect(() => {
    if (s?.phase === 'approved') onJoined(s.joined);
  }, [s, onJoined]);
  useEffect(() => {
    if (ds?.phase === 'approved') onJoined(ds.joined);
  }, [ds, onJoined]);
  // Whatever is scanned or pasted here: the other device's code (one scan) or its answer code.
  const scanned = (text: string) => {
    if (text.includes(DROP_OFFER_PREFIX)) void dropper?.scanned(text);
    else void receiver?.scanned(text);
  };
  if (!receiver || !dropper || !s || !ds) return <ActivityIndicator color={c.accent} />;
  if (s.phase !== 'showing' || ds.phase === 'sending' || ds.phase === 'approved') return <ActivityIndicator color={c.accent} accessibilityLabel={t('device.working')} />;
  if (ds.phase === 'waiting') {
    return (
      <View style={{ gap: 12 }} testID="device-onescan-waiting">
        <Frame.Note>{t('device.onescan.sent')}</Frame.Note>
        <Fingerprint value={confirmDigits(ds.fingerprint)} testID="device-digits" />
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <ActivityIndicator color={c.accent} />
          <Frame.Note>{t('device.onescan.waiting')}</Frame.Note>
        </View>
        <Button kind="secondary" label={t('add.again')} onPress={() => dropper.reset()} testID="device-onescan-again" />
      </View>
    );
  }
  return (
    <View style={{ gap: 12 }} testID="device-qr-showing">
      <Frame.Note>{t('device.onescan.lead')}</Frame.Note>
      <QrCode value={s.offer} label={t('device.qr.label')} testID="device-qr-code" />
      <Frame.Note>{t('device.onescan.digits')}</Frame.Note>
      <Fingerprint value={confirmDigits(s.fingerprint)} testID="device-digits" />
      {s.finds && (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <ActivityIndicator color={c.accent} />
          <Frame.Note>{t('device.onescan.waiting')}</Frame.Note>
        </View>
      )}
      <Frame.Note>{s.finds ? t('device.onescan.scanInstead') : t('device.onescan.scanAnswer')}</Frame.Note>
      <Scanner onScanned={scanned} testID="device-qr-scan" />
      <WordsField label={t('device.onescan.paste')} value={answer} onChange={setAnswer} testID="device-qr-answer" lines={2} />
      {(s.error || ds.error) && <ErrorText testID="device-qr-error">{t(`device.error.${s.error ?? ds.error}`, { detail: s.detail ?? '' })}</ErrorText>}
      {s.error && <ReadHelp failure={s} way="onescan" />}
      <Button label={t('device.qr.open')} onPress={() => scanned(answer)} disabled={!answer.trim()} testID="device-qr-open" />
    </View>
  );
}

/**
 * The recovery kit: "Paste my kit" first (the 12 words and the address together); the address is
 * filled from the kit, or known here (the web app of my Nextcloud), and asked only when missing.
 */
function PhraseWay({ location, onJoined }: { location: string | null; onJoined: (j: Joined) => void }) {
  const { t } = useI18n();
  const c = useUiColors();
  const [phrase, setPhrase] = useState('');
  const [address, setAddress] = useState(location ?? '');
  const [primary, setPrimary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<ReadFailure | null>(null);
  const [found, setFound] = useState<'both' | 'words' | 'address' | 'nothing' | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await ready();
      onJoined(await restoreWithPhrase(phrase, address, deps, { primary }));
    } catch (e) {
      setError(e instanceof RestoreFailed ? e.code : 'failed');
      setFailure(e instanceof RestoreFailed ? (e.info ?? null) : null);
      setBusy(false);
    }
  };
  // A whole kit pasted (the password-manager entry, the copied fields, the printed page's text):
  // keep only the 12 words in the field, and fill the address in.
  const take = (text: string, from: 'typed' | 'clipboard') => {
    setError(null);
    const k = parseKitText(text);
    const isKit = !!k.address || (!!k.phrase && text !== k.phrase);
    if (from === 'typed' && !isKit) {
      setPhrase(text);
      setFound(null);
      return;
    }
    if (k.phrase) setPhrase(k.phrase);
    else if (from === 'typed') setPhrase(text);
    if (k.address) setAddress(k.address);
    setFound(k.phrase && k.address ? 'both' : k.phrase ? 'words' : k.address ? 'address' : 'nothing');
  };
  const paste = async () => {
    try {
      take(await Clipboard.getStringAsync(), 'clipboard');
    } catch {
      setFound('nothing');
    }
  };
  return (
    <View style={{ gap: 12 }} testID="device-phrase-form">
      <Frame.Note>{t('device.phrase.lead')}</Frame.Note>
      <Button label={t('device.phrase.paste')} onPress={() => void paste()} testID="device-kit-paste" />
      <Frame.Note>{t('device.phrase.pasteHelp')}</Frame.Note>
      {found && (
        <Banner tone={found === 'both' ? 'info' : 'warning'} testID={found === 'both' ? 'device-kit-found' : 'device-kit-partial'}>
          {t(`device.phrase.found.${found}`)}
        </Banner>
      )}
      <WordsField label={t('device.phrase.words')} value={phrase} onChange={(v) => take(v, 'typed')} testID="device-phrase-words" error={error === 'phrase'} />
      {(!location || error === 'address' || error === 'not-found') && found !== 'both' && (
        <>
          <Field label={t('device.phrase.address')} value={address} onChange={setAddress} keyboard="url" placeholder="https://…" testID="device-phrase-address" />
          <Frame.Note>{t('device.phrase.scanHelp')}</Frame.Note>
          <Scanner
            onScanned={(text) => {
              const k = parseKitText(text);
              if (k.address) setAddress(k.address);
              setFound(k.address ? null : 'nothing');
            }}
            testID="device-phrase-scan"
          />
        </>
      )}
      <ToggleRow label={t('device.phrase.primary')} help={t('device.phrase.primaryHelp')} value={primary} onChange={setPrimary} testID="device-phrase-primary" />
      {error && <ErrorText testID="device-phrase-error">{t(`device.error.${error}`)}{failure ? ` (${failure.detail})` : ''}</ErrorText>}
      {error && failure && <ReadHelp failure={failure} way="phrase" />}
      {busy ? (
        <ActivityIndicator color={c.accent} />
      ) : (
        <Button label={t('device.phrase.go')} onPress={() => void go()} disabled={phrase.trim().split(/\s+/).length !== 12 || !address.trim()} testID="device-phrase-go" />
      )}
    </View>
  );
}
