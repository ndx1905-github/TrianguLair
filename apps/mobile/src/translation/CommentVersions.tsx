/**
 * Manage mode, under my comment: its language (detected on the device when I save it; I can
 * correct it) and my versions of it in other languages, for readers who do not read mine (tourists
 * passing by, friends abroad). Each version is mine: I write it, or ask for a suggestion
 * ("Suggest a translation": the browser's on-device Translator first, else my own Ollama server
 * when Settings › Translation has one, streamed as it comes, with the time it takes; the button is
 * hidden otherwise) and review it. Nothing is saved before I tap "Save this version", except by
 * the background translation I can turn on in Settings › Translation: its versions are marked
 * "Translated automatically" until I edit them.
 *
 * Versions follow the comment's visibility: private stays on my devices, friends go to my
 * friends' packs, public ones also to public and link-only lists.
 */
import { MAX_COMMENT_TRANSLATIONS, MAX_TRANSLATION_CHARS, primaryLang, type CommentTranslations } from '@triangulair/data';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button } from '../components/ui';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { langProps } from './CommentText';
import { detectLanguageLocally } from './detect';
import { PICKER_LANGS, defaultVersionLang, languageLabel, languageName, sameLanguage } from './languages';
import { onDeviceAvailability, translateOnDevice } from './onDevice';
import { OLLAMA_SLOW_MS, OllamaError, ollamaConfig, ollamaTranslate } from './ollama';

interface Props {
  comment: string;
  commentLang: string | null;
  versions: CommentTranslations;
  /** Versions made automatically (language → source hash). */
  autoVersions?: Readonly<Record<string, string>>;
  onLangChange: (lang: string | null) => void;
  /** Saves one version (null: removes it). */
  onSaveVersion: (lang: string, text: string | null) => void;
}

export function CommentVersions({ comment, commentLang, versions, autoVersions, onLangChange, onSaveVersion }: Props) {
  const c = useUiColors();
  const { t, locale } = useI18n();
  const [picking, setPicking] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const langs = Object.keys(versions);
  const guess = useMemo(() => (commentLang ? null : detectLanguageLocally(comment)), [comment, commentLang]);
  const name = (l: string) => languageName(l, locale);
  if (!comment.trim()) return null;

  return (
    <View style={styles.root} testID="comment-versions">
      <View style={styles.row}>
        <Text style={[styles.label, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="comment-lang">
          {commentLang ? t('translation.commentLang', { language: name(commentLang) }) : t('translation.commentLangUnknown')}
        </Text>
        <SmallLink label={picking ? t('common.cancel') : t('translation.changeLang')} onPress={() => setPicking(!picking)} testID="comment-lang-change" />
        {guess && !picking ? (
          <SmallLink label={t('translation.useDetected', { language: name(guess) })} onPress={() => onLangChange(guess)} testID="comment-lang-use-detected" />
        ) : null}
      </View>
      {picking ? (
        <LangPicker
          value={commentLang}
          allowNone
          onPick={(l) => {
            onLangChange(l);
            setPicking(false);
          }}
          testID="comment-lang-picker"
        />
      ) : null}

      {langs.map((l) => (
        <VersionField
          key={l}
          lang={l}
          stored={versions[l] ?? ''}
          comment={comment}
          commentLang={commentLang}
          auto={autoVersions?.[l] !== undefined}
          onSave={(text) => onSaveVersion(l, text)}
        />
      ))}

      {adding !== null ? (
        <>
          <Text style={[styles.label, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
            {t('translation.versionLangPick')}
          </Text>
          <LangPicker
            value={adding}
            exclude={[...langs, ...(commentLang ? [commentLang] : [])]}
            onPick={(l) => l && setAdding(l)}
            testID="version-lang-picker"
          />
          <VersionField
            key={`new-${adding}`}
            lang={adding}
            stored=""
            comment={comment}
            commentLang={commentLang}
            isNew
            onSave={(text) => {
              if (text) onSaveVersion(adding, text);
              setAdding(null);
            }}
          />
        </>
      ) : langs.length < MAX_COMMENT_TRANSLATIONS ? (
        <View style={{ alignItems: 'flex-start' }}>
          <Button kind="secondary" label={t('translation.addVersion')} onPress={() => setAdding(defaultVersionLang(commentLang, langs))} testID="comment-add-version" />
        </View>
      ) : null}
      <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
        {t('translation.versionsHint')}
      </Text>
    </View>
  );
}

/** One version: its text (a draft until saved), "Suggest a translation", save and remove. */
function VersionField({
  lang,
  stored,
  comment,
  commentLang,
  isNew = false,
  auto = false,
  onSave,
}: {
  lang: string;
  stored: string;
  comment: string;
  commentLang: string | null;
  isNew?: boolean;
  /** Made automatically (background translation): shown with a badge until I edit it. */
  auto?: boolean;
  onSave: (text: string | null) => void;
}) {
  const c = useUiColors();
  const { t, locale } = useI18n();
  const [draft, setDraft] = useState(stored);
  useEffect(() => setDraft(stored), [stored]);
  const source = commentLang ?? detectLanguageLocally(comment);
  const [onDevice, setOnDevice] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (startedAt === null) return;
    const i = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(i);
  }, [startedAt]);
  const ollama = ollamaConfig();
  useEffect(() => {
    setOnDevice(false);
    if (!source || sameLanguage(source, lang)) return;
    let live = true;
    void onDeviceAvailability(source, lang).then((a) => live && setOnDevice(a !== null && a !== 'unavailable'));
    return () => {
      live = false;
    };
  }, [source, lang]);
  const canSuggest = !!source && !sameLanguage(source, lang) && (onDevice || !!ollama);

  const suggest = async () => {
    if (!source) return;
    setProblem(null);
    try {
      let out: string;
      if (onDevice) {
        setBusy(t('translation.translating'));
        out = await translateOnDevice(comment, source, lang, {
          onProgress: (p) => setBusy(p < 1 ? t('translation.downloading', { percent: Math.round(p * 100) }) : t('translation.translating')),
        });
      } else {
        setBusy(t('translation.askingOllama'));
        const t0 = Date.now();
        setStartedAt(t0);
        setNow(t0);
        out = await ollamaTranslate(ollama!, comment, source, lang, { onPartial: (p) => setDraft(p.slice(0, MAX_TRANSLATION_CHARS)) });
      }
      setDraft(out.slice(0, MAX_TRANSLATION_CHARS));
    } catch (e) {
      setProblem(e instanceof OllamaError ? t(`translation.ollama.${e.problem}`) : t('translation.failed'));
    } finally {
      setBusy(null);
      setStartedAt(null);
    }
  };

  const dirty = draft.trim() !== stored.trim();
  const title = t('translation.versionIn', { language: languageName(lang, locale) });
  return (
    <View style={[styles.version, { borderColor: c.border }]} testID={`comment-version-${lang}`}>
      <Text style={[styles.versionTitle, { color: c.text }]} maxFontSizeMultiplier={2}>
        {title}
      </Text>
      <TextInput
        value={draft}
        onChangeText={(s) => setDraft(s.slice(0, MAX_TRANSLATION_CHARS))}
        multiline
        placeholder={t('translation.versionPlaceholder', { language: languageName(lang, locale) })}
        placeholderTextColor={c.textMuted}
        style={[styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.surfaceAlt }]}
        accessibilityLabel={title}
        {...langProps(lang)}
        testID={`comment-version-input-${lang}`}
      />
      {auto && !dirty ? (
        <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID={`comment-version-auto-${lang}`}>
          {t('translation.autoBadge')}
        </Text>
      ) : null}
      {busy ? (
        <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="comment-version-busy">
          {startedAt !== null ? t('translation.elapsed', { what: busy, seconds: Math.max(0, Math.round((now - startedAt) / 1000)) }) : busy}
        </Text>
      ) : null}
      {busy && startedAt !== null && now - startedAt >= OLLAMA_SLOW_MS ? (
        <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="comment-version-slow">
          {t('translation.slowHint')}
        </Text>
      ) : null}
      {problem ? (
        <Text style={[styles.hint, { color: c.danger }]} maxFontSizeMultiplier={2} testID="comment-version-problem">
          {problem}
        </Text>
      ) : null}
      <View style={styles.row}>
        {canSuggest ? (
          <Button
            kind="secondary"
            label={t('translation.suggest')}
            onPress={() => void suggest()}
            disabled={!!busy}
            accessibilityLabel={t(onDevice ? 'translation.suggestOnDeviceA11y' : 'translation.suggestOllamaA11y', { language: languageName(lang, locale) })}
            testID="comment-version-suggest"
          />
        ) : null}
        {dirty && draft.trim() ? <Button label={t('translation.saveVersion')} onPress={() => onSave(draft.trim())} testID="comment-version-save" /> : null}
        {isNew ? (
          <Button kind="secondary" label={t('common.cancel')} onPress={() => onSave(null)} testID="comment-version-cancel" />
        ) : (
          <Button kind="secondary" label={t('translation.removeVersion')} onPress={() => onSave(null)} testID="comment-version-remove" />
        )}
      </View>
      {canSuggest ? (
        <Text style={[styles.hint, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
          {onDevice ? t('translation.suggestOnDeviceHint') : t('translation.suggestOllamaHint', { address: ollama!.url })}
        </Text>
      ) : null}
    </View>
  );
}

/** A row of languages to pick from (the current one marked). */
function LangPicker({
  value,
  onPick,
  exclude = [],
  allowNone = false,
  testID,
}: {
  value: string | null;
  onPick: (lang: string | null) => void;
  exclude?: readonly string[];
  allowNone?: boolean;
  testID?: string;
}) {
  const c = useUiColors();
  const { t, locale } = useI18n();
  const ex = new Set(exclude.map(primaryLang));
  const list = [...new Set([...(value && !PICKER_LANGS.includes(value as never) ? [value] : []), ...PICKER_LANGS])].filter((l) => l === value || !ex.has(primaryLang(l)));
  const options: (string | null)[] = [...(allowNone ? [null] : []), ...list];
  return (
    <View style={styles.wrap} testID={testID}>
      {options.map((l) => {
        const on = l === value;
        return (
          <Pressable
            key={l ?? 'none'}
            onPress={() => onPick(l)}
            accessibilityRole="radio"
            aria-checked={on}
            style={[styles.chip, { borderColor: on ? c.accent : c.border, backgroundColor: on ? c.accent : c.surface }]}
            testID={`${testID}-${l ?? 'none'}`}
          >
            <Text style={{ color: on ? '#FFFFFF' : c.text, fontSize: 14 }} maxFontSizeMultiplier={2}>
              {l ? languageLabel(l, locale) : t('translation.langUnknown')}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function SmallLink({ label, onPress, testID }: { label: string; onPress: () => void; testID?: string }) {
  const c = useUiColors();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" hitSlop={8} testID={testID}>
      <Text style={{ color: c.accent, fontSize: 13, fontWeight: '600', paddingVertical: 4 }} maxFontSizeMultiplier={2}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { gap: 8, marginTop: 10 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  label: { fontSize: 13 },
  hint: { fontSize: 12 },
  version: { borderWidth: 1, borderRadius: 12, padding: 10, gap: 8 },
  versionTitle: { fontSize: 14, fontWeight: '600' },
  input: { minHeight: 64, borderWidth: 1, borderRadius: 12, padding: 10, fontSize: 15, textAlignVertical: 'top' },
  chip: { paddingHorizontal: 12, paddingVertical: 6, minHeight: 32, borderRadius: 999, borderWidth: 1.5, justifyContent: 'center' },
});
