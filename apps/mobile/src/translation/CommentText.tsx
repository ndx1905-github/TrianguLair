/**
 * A comment as a reader sees it (a friend's on the card, a public one on the public page):
 *
 * - the author's own version in the reader's language when there is one ("Version by the author",
 *   or "Translated automatically by the author's device"), else the original;
 * - marked with its language (`lang` on the web, `accessibilityLanguage` on phones), so the
 *   reader's browser or system can translate it and screen readers pronounce it right;
 * - when it is in another language than the reader's, with no version of the author in it:
 *   translated automatically on the reader's side when "Translate comments automatically" is on
 *   (Settings › Translation) and a translator may and can do it (providers.ts: the browser's
 *   on-device translator, else the reader's own Nextcloud's Ollama, "Translated by my server",
 *   else the reader's own Ollama server called by the browser), one comment at a time and only
 *   while it is on screen (queue.ts), kept in my document (`autoTr`, synced to my devices, never
 *   published: stock.ts) and in a cache on this device (cache.ts): "Translated automatically · Show
 *   original". The background queue (agent.tsx) translates the rest of the stock the same way. Otherwise a "Translate" action when the browser
 *   can translate on the device after a tap (its model download needs one).
 * - on a friend's comment shown translated, "Propose this translation to the author": the reader
 *   can correct it and send it to that friend only (suggestions.ts).
 */
import { MAX_TRANSLATION_CHARS, commentFor, primaryLang, type CommentTranslations } from '@triangulair/data';
import { useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type TextStyle } from 'react-native';

import { Button } from '../components/ui';
import { useMaybeData } from '../data/DataProvider';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { ownerName } from '../sync/ownerName';
import { shareWithComment, useTranslationSettingsVersion } from './agent';
import { useMaybeSync } from '../sync/SyncProvider';
import { translationCache } from './cache';
import { classifyLanguage, detectLanguageLocally, sourceShouldDetect } from './detect';
import { undeterminedLang } from './failures';
import { commentHash } from './hash';
import { fromLanguage, languageName, readerLanguage, sameLanguage } from './languages';
import { onDeviceAvailability, translateOnDevice, type OnDeviceAvailability } from './onDevice';
import { chooseProvider } from './providers';
import { CancelledError, readerQueue } from './queue';
import { autoTranslateComments } from './settings';
import { langOf, readKey, readValue, syncedTranslation } from './stock';
import { markVisible } from './visible';
import { myProposal, proposalEntry } from './suggestions';
import { LinkifiedText } from '../components/LinkifiedText';

/** Props that mark a text's language: `lang` (web, react-native-web forwards it) and the native one. */
export function langProps(tag: string | null | undefined): Record<string, string> {
  if (!tag) return {};
  return Platform.OS === 'web' ? { lang: tag } : { accessibilityLanguage: tag };
}

type State =
  | { kind: 'idle' }
  | { kind: 'working'; progress: number | null; partial?: string; auto?: boolean }
  | { kind: 'done'; text: string; auto: boolean; via?: string }
  | { kind: 'failed' };

export function CommentText({
  text,
  lang,
  versions,
  autoVersions,
  author = 'public',
  placeId,
  style,
  quoted = false,
  numberOfLines,
  testID,
}: {
  text: string;
  /** The comment's language as its author stored it (null: unknown, guessed here on the device). */
  lang: string | null | undefined;
  versions?: CommentTranslations | null;
  /** Languages of `versions` the author's device translated automatically. */
  autoVersions?: Readonly<Record<string, string>> | null;
  /** Whose comment: a friend's owner id, or 'public' (a public page). Decides who may translate it. */
  author?: string;
  /** The friend's place (for "Propose this translation to the author"). */
  placeId?: string;
  style?: StyleProp<TextStyle>;
  /** Shown between quotation marks (the friends section). */
  quoted?: boolean;
  /** Folded to this many lines (a long comment on the card); absent: all of it. */
  numberOfLines?: number;
  testID?: string;
}) {
  const c = useUiColors();
  const { t, locale, chosen } = useI18n();
  const data = useMaybeData();
  const sync = useMaybeSync();
  const settings = useTranslationSettingsVersion();
  const reader = readerLanguage(locale, chosen);
  const shown = commentFor(text, lang ?? null, versions, reader);
  // The original's language: its author's tag, else found here (common words, script).
  const original0 = lang ?? detectLanguageLocally(text) ?? classifyLanguage(text).lang;
  const source = shown.translated ? shown.lang : original0;
  const [avail, setAvail] = useState<OnDeviceAvailability | null>(null);
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [original, setOriginal] = useState(false);
  // A language the device cannot place (Basque, a mixed text…), long enough: the translation source detects it.
  const detectable = !shown.translated && !source && sourceShouldDetect(text);
  // The language the source found here (« Traduit automatiquement du basque »).
  const [found, setFound] = useState<string | null>(null);
  // Translated already by one of my devices (synced in my document).
  const syncedHit = useMemo(() => {
    if (!data || shown.translated || !(source ? !sameLanguage(source, reader) : classifyLanguage(text).kind === 'other' || detectable)) return null;
    const hit = syncedTranslation((k) => data.store.autoTrEntry(k), text, reader);
    // The source found it in my language after all: the original, as it is.
    return hit && !sameLanguage(hit.source, reader) ? hit : null;
  }, [data, data?.version, text, reader, source, shown.translated, detectable]); // eslint-disable-line react-hooks/exhaustive-deps
  const synced = syncedHit?.text ?? null;
  // Named in « Translated automatically from Spanish » (the source's detection when the device could not tell).
  const fromLang = original0 ?? syncedHit?.source ?? found;
  useEffect(() => (placeId ? markVisible(placeId) : undefined), [placeId]);

  useEffect(() => {
    setAvail(null);
    setFound(null);
    const cached = !shown.translated && (source ? !sameLanguage(source, reader) : detectable) ? (synced ?? (source ? translationCache().peek(text, reader) : null)) : null;
    setState(cached ? { kind: 'done', text: cached, auto: true } : { kind: 'idle' });
    if (shown.translated || (!source && !detectable) || (source && sameLanguage(source, reader)) || cached) return;
    let live = true;
    let cancel: (() => void) | null = null;
    if (Platform.OS === 'web' && source) void onDeviceAvailability(source, reader).then((a) => live && setAvail(a));
    if (autoTranslateComments()) {
      void (async () => {
        // A text the device cannot place is not cached on this device (its language is not known here).
        const hit = source ? await translationCache().get(text, reader) : null;
        if (!live) return;
        if (hit) {
          setState({ kind: 'done', text: hit, auto: true });
          return;
        }
        // Unknown here: the source detects the language ('') and tells it.
        let detected: string | null = null;
        const req = { text, source: source ?? '', target: reader, author, onDetected: (l: string) => void (detected = l) };
        const provider = await chooseProvider(req);
        if (!live || !provider) return;
        setState({ kind: 'working', progress: null, auto: true });
        const job = readerQueue.add(`${commentHash(text)}|${reader}`, (signal) =>
          provider.translate({ ...req, signal, onPartial: (p) => live && setState({ kind: 'working', progress: null, partial: p, auto: true }) }),
        );
        cancel = job.cancel;
        try {
          const out = (await job.promise).trim();
          if (!live) return;
          if (!out) return setState({ kind: 'idle' });
          if (!source) {
            const d = detected as string | null;
            // The source cannot tell, or it is my language after all: the original stays.
            if (!d || undeterminedLang(d) || sameLanguage(d, reader)) return setState({ kind: 'idle' });
            setFound(d);
            const to = primaryLang(reader);
            if (data && provider.scope === 'mine' && (to === 'fr' || to === 'en')) {
              try {
                data.mutate((st) => st.editAutoTr({ [readKey(commentHash(text), to)]: readValue(out, d, Date.now()) }));
                if (placeId) shareWithComment(data, sync?.controller()?.communityService() ?? null, author, placeId, text, to, out);
              } catch {
                // My document is full or read-only here.
              }
            }
            return setState({ kind: 'done', text: out, auto: true, via: provider.id });
          }
          // A friend's server's translation is not cached under my own (its label names the server).
          if (provider.scope === 'mine') {
            await translationCache().set(text, reader, out);
            // Into French or English: kept for all my devices (the background queue then skips it).
            const from = langOf(text, lang);
            const to = primaryLang(reader);
            if (data && from && from.source !== to && (to === 'fr' || to === 'en')) {
              try {
                data.mutate((st) => st.editAutoTr({ [readKey(commentHash(text), to)]: readValue(out, from.source, Date.now()) }));
                // And with the comment itself, under its own access (a friend's, a community map's).
                if (placeId) shareWithComment(data, sync?.controller()?.communityService() ?? null, author, placeId, text, to, out);
              } catch {
                // My document is full or read-only here: the device cache keeps it.
              }
            }
          }
          if (live) setState({ kind: 'done', text: out, auto: true, via: provider.id });
        } catch (e) {
          if (live && !(e instanceof CancelledError)) setState({ kind: 'idle' });
        }
      })();
    }
    return () => {
      live = false;
      cancel?.();
    };
  }, [text, source, reader, shown.translated, author, settings, synced, detectable]); // eslint-disable-line react-hooks/exhaustive-deps

  const translate = async () => {
    if (!source) return;
    setState({ kind: 'working', progress: avail === 'available' ? null : 0 });
    try {
      const out = await translateOnDevice(text, source, reader, { onProgress: (p) => setState({ kind: 'working', progress: p }) });
      if (out.trim()) void translationCache().set(text, reader, out.trim());
      setState(out.trim() ? { kind: 'done', text: out, auto: false } : { kind: 'failed' });
      setOriginal(false);
    } catch {
      setState({ kind: 'failed' });
    }
  };

  const partial = state.kind === 'working' && state.partial ? state.partial : null;
  const showingTranslation = (state.kind === 'done' || !!partial) && !original;
  const translation = state.kind === 'done' ? state.text : (partial ?? '');
  const showingVersion = shown.translated && !original;
  const body = showingTranslation ? translation : showingVersion ? shown.text : text;
  const bodyLang = showingTranslation ? reader : showingVersion ? shown.lang : (lang ?? null);
  const canTranslate = !shown.translated && !!source && avail !== null && avail !== 'unavailable';
  const versionIsAuto = shown.translated && !!shown.lang && autoVersions?.[shown.lang] !== undefined;
  const friend = author !== 'public' && data && placeId ? author : null;
  // « Translated automatically from Spanish · Show original » (without the language when unknown).
  const autoLabel = fromLang && !sameLanguage(fromLang, reader) ? t('translation.autoFrom', { from: fromLanguage(fromLang, locale) }) : t('translation.auto');

  return (
    <View style={styles.root} testID={testID}>
      <Text style={style} maxFontSizeMultiplier={2} numberOfLines={numberOfLines} {...langProps(bodyLang)} testID={testID ? `${testID}-text` : undefined}>
        {quoted ? '“' : ''}
        <LinkifiedText text={body} />
        {quoted ? '”' : ''}
      </Text>
      {showingVersion || showingTranslation ? (
        <View style={styles.row}>
          <Text style={[styles.note, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="comment-translated-note">
            {partial
              ? t('translation.autoWorking')
              : showingTranslation
                ? state.kind === 'done' && state.via === 'owner-server' && data
                  ? t('translation.ownerServer.via', { name: ownerName(data.repo, author, t) })
                  : state.kind === 'done' && state.via === 'my-server'
                  ? t('translation.myServer.via')
                  : state.kind === 'done' && state.auto
                  ? autoLabel
                  : t('translation.onDevice')
                : versionIsAuto
                  ? fromLang && !sameLanguage(fromLang, bodyLang ?? reader)
                    ? t('translation.autoFrom', { from: fromLanguage(fromLang, locale) })
                    : t('translation.authorAuto', { language: languageName(bodyLang ?? reader, locale) })
                  : t('translation.authorVersion', { language: languageName(bodyLang ?? reader, locale) })}
          </Text>
          {partial ? null : <Link label={t('translation.showOriginal')} onPress={() => setOriginal(true)} testID="comment-show-original" />}
        </View>
      ) : (shown.translated || state.kind === 'done') && original ? (
        <View style={styles.row}>
          <Link
            label={shown.translated ? t('translation.showVersion', { language: languageName(shown.lang ?? reader, locale) }) : t('translation.showTranslation')}
            onPress={() => setOriginal(false)}
            testID="comment-show-translation"
          />
        </View>
      ) : state.kind === 'working' && state.auto ? (
        <Text style={[styles.note, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="comment-translating">
          {t('translation.autoWorking')}
        </Text>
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
      {friend && state.kind === 'done' && showingTranslation ? (
        <ProposeToAuthor friend={friend} placeId={placeId!} lang={reader} original={text} translation={state.text} />
      ) : null}
    </View>
  );
}

/** "Propose this translation to the author": correct it, then send it to that friend only. */
function ProposeToAuthor({ friend, placeId, lang, original, translation }: { friend: string; placeId: string; lang: string; original: string; translation: string }) {
  const c = useUiColors();
  const { t } = useI18n();
  const data = useMaybeData();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(translation);
  if (!data) return null;
  let mine = null;
  try {
    mine = myProposal(data.store.trSuggestions(), friend, placeId, lang);
  } catch {
    return null;
  }
  if (mine && mine.src === commentHash(original)) {
    return (
      <Text style={[styles.note, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="comment-proposed">
        {t('translation.proposed')}
      </Text>
    );
  }
  if (!editing) {
    return (
      <View style={styles.row}>
        <Link
          label={t('translation.propose')}
          onPress={() => {
            setDraft(translation);
            setEditing(true);
          }}
          testID="comment-propose"
        />
      </View>
    );
  }
  const send = () => {
    const text = draft.trim();
    if (!text) return;
    const [k, v] = proposalEntry(friend, placeId, lang, original, text);
    data.mutate((s) => s.editTrSuggestions({ [k]: v }));
    setEditing(false);
  };
  return (
    <View style={{ gap: 6 }} testID="comment-propose-editor">
      <Text style={[styles.note, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
        {t('translation.proposeHint')}
      </Text>
      <TextInput
        value={draft}
        onChangeText={(s) => setDraft(s.slice(0, MAX_TRANSLATION_CHARS))}
        multiline
        style={[styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.surfaceAlt }]}
        accessibilityLabel={t('translation.propose')}
        {...langProps(lang)}
        testID="comment-propose-input"
      />
      <View style={styles.row}>
        <Button label={t('translation.proposeSend')} onPress={send} disabled={!draft.trim()} testID="comment-propose-send" />
        <Button kind="secondary" label={t('common.cancel')} onPress={() => setEditing(false)} testID="comment-propose-cancel" />
      </View>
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
  input: { minHeight: 64, borderWidth: 1, borderRadius: 12, padding: 10, fontSize: 15, textAlignVertical: 'top' },
});
