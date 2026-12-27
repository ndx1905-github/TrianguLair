/**
 * The recovery kit step (spec "Recovery kit"), shared by the kit screen (app/kit.tsx: onboarding
 * reminder, Settings, community contribution, guest to account, device move) and a hosted guest's
 * first screen (app/welcome/guest-kit.tsx). Made to be quick:
 *
 * - the 12 words are shown at once, large and numbered (« Assurez-vous que personne ne voit votre
 *   écran » above them);
 * - one primary action, « Enregistrer » (identity/saveKit.ts: the password manager, the share
 *   sheet or the clipboard, one text block with the words without numbers, the address and the
 *   notes), and one secondary, « Imprimer / PDF »;
 * - « Continuer » is enabled once the kit was saved, copied or printed, or « Je l'ai notée » ticked
 *   (a line under it says so while it is not). The word check comes later and is optional
 *   (`KitCheck`).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { Banner, Button, SectionTitle } from '../components/ui';
import { Frame } from '../firstLaunch/Frame';
import { useLayout } from '../hooks/useLayout';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { protocolOf } from '../storage/config';
import { useStorage } from '../storage/StorageProvider';
import { onClipboardCleared } from './clipboard';
import { useIdentity } from './IdentityProvider';
import { checkChoices, kitEntry, passwordManagerText, phraseWords, pickCheckIndexes, printableKitHtml, type KitInput } from './kit';
import { printHtml } from './print';
import { saveKitText } from './saveKit';

/** The phrase while it is on this device: undefined while reading, null once gone. Forgotten on unmount. */
export function usePendingPhrase(): [string | null | undefined, (p: string | null) => void] {
  const { state, readPendingPhrase } = useIdentity();
  const [phrase, setPhrase] = useState<string | null | undefined>(undefined);
  const ready = state.kind === 'ready';
  useEffect(() => {
    if (!ready) return;
    let live = true;
    void readPendingPhrase().then((p) => live && setPhrase(p));
    return () => {
      live = false;
      // Do not keep the words in memory once the screen is gone.
      setPhrase(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  return [phrase, setPhrase];
}

export function KitSave({
  phrase,
  title,
  lead,
  header,
  top,
  bottom,
  continueLabel,
  saved: savedBefore = false,
  onContinue,
}: {
  phrase: string;
  title?: string;
  lead?: string;
  header?: ReactNode;
  /** Above the words (a hosted guest's warning). */
  top?: ReactNode;
  /** Under « Continuer » (« Plus tard »). */
  bottom?: ReactNode;
  continueLabel?: string;
  /** Already saved (seen again before the check): « Continuer » enabled from the start. */
  saved?: boolean;
  onContinue: () => void | Promise<void>;
}) {
  const { state } = useIdentity();
  const tr = useI18n();
  const { t, locale } = tr;
  const c = useUiColors();
  const storage = useStorage();
  const { fontScale, width } = useLayout();
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState(savedBefore);
  const [noted, setNoted] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => onClipboardCleared(() => setMessage(t('kit.cleared'))), []); // eslint-disable-line react-hooks/exhaustive-deps
  if (state.kind !== 'ready') return null;

  const cur = storage.state.current;
  const input: KitInput = { phrase, owner: state.record.owner, readAddress: cur?.readUrl ?? null, protocol: cur ? t(`storage.protocol.${protocolOf(cur)}`) : null, name: state.profile.name, date: new Date() };
  const entry = kitEntry(input, t);
  const words = phraseWords(phrase);
  const canGo = done || noted;

  const save = async () => {
    const r = await saveKitText({ text: passwordManagerText(entry, t), title: entry.title, id: entry.title, password: entry.password });
    if (r === 'dismissed') return;
    setMessage(t(`kit.saved.${r}`));
    if (r !== 'failed') setDone(true);
  };
  const print = async () => {
    try {
      await printHtml(printableKitHtml(input, t, locale));
      setDone(true);
    } catch {
      setMessage(t('kit.printFailed'));
    }
  };
  const go = async () => {
    setBusy(true);
    try {
      await onContinue();
    } finally {
      setBusy(false);
    }
  };

  // Word cells: as many columns as fit (3 on wide screens, 1 with very large text on a small phone).
  const cellMin = Math.min(Math.max(130, 112 * fontScale), width - 48);

  return (
    <Frame
      title={title ?? t('kit.title')}
      lead={lead ?? t('kit.lead')}
      testID="kit"
      header={header}
      actions={
        <>
          <Pressable
            onPress={() => setNoted((v) => !v)}
            style={styles.check}
            accessibilityRole="checkbox"
            aria-checked={noted}
            hitSlop={6}
            testID="kit-noted"
          >
            <View style={[styles.box, { borderColor: noted ? c.accent : c.border, backgroundColor: noted ? c.accent : c.surface }]}>
              {noted && <Text style={styles.tick}>✓</Text>}
            </View>
            <Text style={{ color: c.text, fontSize: 16 }} maxFontSizeMultiplier={2}>
              {t('kit.noted')}
            </Text>
          </Pressable>
          <Button label={continueLabel ?? t('common.continue')} onPress={() => void go()} disabled={!canGo || busy} testID="kit-next" />
          {!canGo && (
            <Text style={{ color: c.textMuted, fontSize: 14, textAlign: 'center' }} maxFontSizeMultiplier={2} testID="kit-next-hint">
              {t('kit.nextHint')}
            </Text>
          )}
          {bottom}
        </>
      }
    >
      {top}
      {!cur && <Banner tone="warning">{t('kit.localOnlyNote')}</Banner>}
      <SectionTitle>{t('kit.phraseLabel')}</SectionTitle>
      <Text style={{ color: c.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2}>
        {t('kit.revealHelp')}
      </Text>
      <View style={styles.grid} testID="kit-words">
        {words.map((w, i) => (
          <View
            key={i}
            style={[styles.cell, { minWidth: cellMin, borderColor: c.border, backgroundColor: c.surface }]}
            accessible
            accessibilityLabel={t('kit.word', { n: i + 1, word: w })}
          >
            <Text style={{ color: c.textMuted, fontSize: 14, minWidth: 24 }} maxFontSizeMultiplier={2} selectable={false}>
              {i + 1}
            </Text>
            <Text style={{ color: c.text, fontSize: 21, fontWeight: '700', flexShrink: 1, letterSpacing: 0.3 }} maxFontSizeMultiplier={2} selectable={false}>
              {w}
            </Text>
          </View>
        ))}
      </View>
      <View style={{ gap: 8 }}>
        <Button label={t('kit.save')} onPress={() => void save()} testID="kit-save" />
        <Button kind="secondary" label={t('kit.print')} onPress={() => void print()} testID="kit-print" />
        {message && (
          <View accessibilityLiveRegion="polite">
            <Banner testID="kit-message">{message}</Banner>
          </View>
        )}
      </View>
    </Frame>
  );
}

/**
 * The optional, light check (spec "Recovery kit"): 2 positions, a tap on the right word among 4 of
 * the phrase. Right: the phrase is erased from this device. « Vérifier plus tard » leaves it, with
 * the reminder in Settings and What's new.
 */
export function KitCheck({ phrase, onVerified, onLater, onShow }: { phrase: string; onVerified: () => Promise<void>; onLater: () => void; onShow: () => void }) {
  const { t } = useI18n();
  const c = useUiColors();
  const [indexes] = useState(() => pickCheckIndexes());
  const [choices] = useState(() => indexes.map((i) => checkChoices(phrase, i)));
  const [picked, setPicked] = useState<(string | null)[]>(() => indexes.map(() => null));
  const [wrong, setWrong] = useState(false);
  const words = phraseWords(phrase);
  const confirm = async () => {
    if (indexes.every((i, n) => picked[n] === words[i])) await onVerified();
    else setWrong(true);
  };
  return (
    <Frame
      title={t('kit.check.title')}
      lead={t('kit.check.lead')}
      testID="kit-check"
      actions={
        <>
          <Button label={t('kit.check.confirm')} onPress={() => void confirm()} disabled={picked.some((w) => !w)} testID="kit-confirm" />
          <Button kind="secondary" label={t('kit.check.later')} onPress={onLater} testID="kit-later" />
          <Button kind="secondary" label={t('kit.check.back')} onPress={onShow} testID="kit-show" />
        </>
      }
    >
      {indexes.map((i, n) => (
        <View key={i} style={{ gap: 8 }} testID={`kit-q-${n}`} aria-label={t('kit.check.word', { n: i + 1 })}>
          <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }} maxFontSizeMultiplier={2}>
            {t('kit.check.word', { n: i + 1 })}
          </Text>
          <View style={styles.choices}>
            {choices[n]!.map((w) => (
              <ChoicePill
                key={w}
                label={w}
                selected={picked[n] === w}
                onPress={() => {
                  setWrong(false);
                  setPicked((cur) => cur.map((x, k) => (k === n ? w : x)));
                }}
                testID={`kit-q-${n}-${w}`}
              />
            ))}
          </View>
        </View>
      ))}
      {wrong && (
        <Text style={{ color: c.danger }} maxFontSizeMultiplier={2} accessibilityLiveRegion="polite" testID="kit-wrong">
          {t('kit.check.wrong')}
        </Text>
      )}
    </Frame>
  );
}

function ChoicePill({ label, selected, onPress, testID }: { label: string; selected: boolean; onPress: () => void; testID: string }) {
  const c = useUiColors();
  return (
    <Pressable
      onPress={onPress}
      style={[styles.choice, { borderColor: selected ? c.accent : c.border, backgroundColor: selected ? c.selectedBg : c.surface }]}
      accessibilityRole="radio"
      aria-checked={selected}
      testID={testID}
    >
      <Text style={{ color: c.text, fontSize: 18, fontWeight: selected ? '700' : '500' }} maxFontSizeMultiplier={2}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cell: { flexGrow: 1, flexBasis: 0, flexDirection: 'row', alignItems: 'baseline', gap: 8, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 12 },
  check: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, ...(Platform.OS === 'web' ? { cursor: 'pointer' as const } : null) },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  tick: { color: '#FFFFFF', fontSize: 16, fontWeight: '800', lineHeight: 18 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 10, minHeight: 44, justifyContent: 'center' },
});
