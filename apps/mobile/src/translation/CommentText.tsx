/**
 * A comment as a reader sees it (a friend's on the card, a public one on the public page):
 *
 * - the author's own version in the reader's language when there is one ("Version by the author"),
 *   else the original;
 * - marked with its language (`lang` on the web, `accessibilityLanguage` on phones), so the
 *   reader's browser or system can translate it and screen readers pronounce it right;
 * - when it is in another language than the reader's and the browser translates on the device
 *   (Translator API), a small "Translate" action: the translation is made on this device and shown
 *   with "Translated on this device" and "Show original". Nothing is translated before the tap,
 *   and never by a network service.
 */
import { commentFor, type CommentTranslations } from '@triangulair/data';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';

import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { detectLanguageLocally } from './detect';
import { languageName, readerLanguage, sameLanguage } from './languages';
import { onDeviceAvailability, translateOnDevice, type OnDeviceAvailability } from './onDevice';

/** Props that mark a text's language: `lang` (web, react-native-web forwards it) and the native one. */
export function langProps(tag: string | null | undefined): Record<string, string> {
  if (!tag) return {};
  return Platform.OS === 'web' ? { lang: tag } : { accessibilityLanguage: tag };
}

type State =
  | { kind: 'idle' }
  | { kind: 'working'; progress: number | null }
  | { kind: 'done'; text: string }
  | { kind: 'failed' };

export function CommentText({
  text,
  lang,
  versions,
  style,
  quoted = false,
  numberOfLines,
  testID,
}: {
  text: string;
  /** The comment's language as its author stored it (null: unknown, guessed here on the device). */
  lang: string | null | undefined;
  versions?: CommentTranslations | null;
  style?: StyleProp<TextStyle>;
  /** Shown between quotation marks (the friends section). */
  quoted?: boolean;
  /** Folded to this many lines (a long comment on the card); absent: all of it. */
  numberOfLines?: number;
  testID?: string;
}) {
  const c = useUiColors();
  const { t, locale, chosen } = useI18n();
  const reader = readerLanguage(locale, chosen);
  const shown = commentFor(text, lang ?? null, versions, reader);
  const source = shown.translated ? shown.lang : (lang ?? detectLanguageLocally(text));
  const [avail, setAvail] = useState<OnDeviceAvailability | null>(null);
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [original, setOriginal] = useState(false);

  useEffect(() => {
    setState({ kind: 'idle' });
    setAvail(null);
    if (Platform.OS !== 'web' || shown.translated || !source || sameLanguage(source, reader)) return;
    let live = true;
    void onDeviceAvailability(source, reader).then((a) => live && setAvail(a));
    return () => {
      live = false;
    };
  }, [text, source, reader, shown.translated]);

  const translate = async () => {
    if (!source) return;
    setState({ kind: 'working', progress: avail === 'available' ? null : 0 });
    try {
      const out = await translateOnDevice(text, source, reader, { onProgress: (p) => setState({ kind: 'working', progress: p }) });
      setState(out.trim() ? { kind: 'done', text: out } : { kind: 'failed' });
      setOriginal(false);
    } catch {
      setState({ kind: 'failed' });
    }
  };

  const q = (s: string) => (quoted ? `“${s}”` : s);
  const showingTranslation = state.kind === 'done' && !original;
  const showingVersion = shown.translated && !original;
  const body = showingTranslation ? state.text : showingVersion ? shown.text : text;
  const bodyLang = showingTranslation ? reader : showingVersion ? shown.lang : (lang ?? null);
  const canTranslate = !shown.translated && !!source && avail !== null && avail !== 'unavailable';

  return (
    <View style={styles.root} testID={testID}>
      <Text style={style} maxFontSizeMultiplier={2} numberOfLines={numberOfLines} {...langProps(bodyLang)} testID={testID ? `${testID}-text` : undefined}>
        {q(body)}
      </Text>
      {showingVersion || showingTranslation ? (
        <View style={styles.row}>
          <Text style={[styles.note, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="comment-translated-note">
            {showingTranslation ? t('translation.onDevice') : t('translation.authorVersion', { language: languageName(bodyLang ?? reader, locale) })}
          </Text>
          <Link label={t('translation.showOriginal')} onPress={() => setOriginal(true)} testID="comment-show-original" />
        </View>
      ) : (shown.translated || state.kind === 'done') && original ? (
        <View style={styles.row}>
          <Link
            label={shown.translated ? t('translation.showVersion', { language: languageName(shown.lang ?? reader, locale) }) : t('translation.showTranslation')}
            onPress={() => setOriginal(false)}
            testID="comment-show-translation"
          />
        </View>
      ) : canTranslate ? (
        <View style={styles.row}>
          {state.kind === 'working' ? (
            <Text style={[styles.note, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="comment-translating">
              {state.progress !== null && state.progress < 1
                ? t('translation.downloading', { percent: Math.round(state.progress * 100) })
                : t('translation.translating')}
            </Text>
          ) : (
            <Link
              label={t('translation.translate')}
              accessibilityLabel={t('translation.translateA11y', { language: languageName(source!, locale) })}
              onPress={() => void translate()}
              testID="comment-translate"
            />
          )}
          {state.kind === 'failed' ? (
            <Text style={[styles.note, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
              {t('translation.failed')}
            </Text>
          ) : avail === 'downloadable' && state.kind === 'idle' ? (
            <Text style={[styles.note, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
              {t('translation.needsDownload')}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function Link({ label, onPress, testID, accessibilityLabel }: { label: string; onPress: () => void; testID?: string; accessibilityLabel?: string }) {
  const c = useUiColors();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} hitSlop={8} testID={testID}>
      <Text style={[styles.link, { color: c.accent }]} maxFontSizeMultiplier={2}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { gap: 2 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 2 },
  note: { fontSize: 12 },
  link: { fontSize: 13, fontWeight: '600', minHeight: 24, paddingVertical: 2 },
});
