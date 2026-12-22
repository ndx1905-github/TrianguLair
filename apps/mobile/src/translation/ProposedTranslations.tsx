/**
 * "Proposed translations (N)": translations my friends propose for my comments (suggestions.ts).
 * On the place card (that place only) and in What's new (all). Each one: accept (it becomes my
 * version in that language, synced and shared like the others), edit then accept, or refuse
 * (remembered on this device). Proposals whose original changed since are not shown.
 */
import { MAX_TRANSLATION_CHARS } from '@triangulair/data';
import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { Button } from '../components/ui';
import { useData } from '../data/DataProvider';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useSync } from '../sync/SyncProvider';
import { ownerName } from '../sync/ownerName';
import { langProps } from './CommentText';
import { languageName } from './languages';
import { pendingProposals, refuseProposal, refusedProposals, type IncomingProposal } from './suggestions';

/** The pending proposals (all, or one place's). */
export function useProposals(placeId?: string): IncomingProposal[] {
  const { repo } = useData();
  const sync = useSync();
  // Read at each render (a few entries): a refusal or an acceptance redraws.
  const incoming = (sync.controller()?.trSuggestions() ?? []).filter((p) => !placeId || p.s.place === placeId);
  return pendingProposals(incoming, (place) => repo.getMySaveForPlace(place), refusedProposals());
}

export function ProposedTranslations({ placeId, showPlace = false }: { placeId?: string; showPlace?: boolean }) {
  const c = useUiColors();
  const { t } = useI18n();
  const list = useProposals(placeId);
  const [, bump] = useState(0);
  if (!list.length) return null;
  return (
    <View style={styles.root} testID="proposed-translations">
      <Text style={[styles.title, { color: c.text }]} maxFontSizeMultiplier={2}>
        {t('translation.proposals', { count: list.length })}
      </Text>
      {list.map((p) => (
        <Proposal key={`${p.from}|${p.s.place}|${p.s.lang}`} p={p} showPlace={showPlace} onDone={() => bump((n) => n + 1)} />
      ))}
    </View>
  );
}

function Proposal({ p, showPlace, onDone }: { p: IncomingProposal; showPlace: boolean; onDone: () => void }) {
  const c = useUiColors();
  const { t, locale } = useI18n();
  const { repo, mutate } = useData();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(p.s.text);
  const [problem, setProblem] = useState(false);
  const name = ownerName(repo, p.from, t);
  const place = repo.getPlace(p.s.place)?.name ?? '';
  const accept = (text: string) => {
    try {
      mutate((st) => st.updateSave(p.s.place, { commentTr: { [p.s.lang]: text.trim() } }));
      onDone();
    } catch {
      setProblem(true); // at most 6 versions
    }
  };
  return (
    <View style={[styles.item, { borderColor: c.border }]} testID="proposed-translation">
      <Text style={[styles.note, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
        {showPlace && place ? `${place} · ` : ''}
        {t('translation.proposalBy', { name, language: languageName(p.s.lang, locale) })}
      </Text>
      {editing ? (
        <TextInput
          value={draft}
          onChangeText={(s) => setDraft(s.slice(0, MAX_TRANSLATION_CHARS))}
          multiline
          style={[styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.surfaceAlt }]}
          accessibilityLabel={t('translation.proposalEdit')}
          {...langProps(p.s.lang)}
          testID="proposed-translation-input"
        />
      ) : (
        <Text style={{ color: c.text, fontSize: 15 }} maxFontSizeMultiplier={2} {...langProps(p.s.lang)}>
          {p.s.text}
        </Text>
      )}
      {problem ? (
        <Text style={[styles.note, { color: c.danger }]} maxFontSizeMultiplier={2}>
          {t('translation.proposalTooMany')}
        </Text>
      ) : null}
      <View style={styles.row}>
        <Button label={t('translation.proposalAccept')} onPress={() => accept(editing ? draft : p.s.text)} disabled={editing && !draft.trim()} testID="proposed-translation-accept" />
        {editing ? null : <Button kind="secondary" label={t('translation.proposalEdit')} onPress={() => setEditing(true)} testID="proposed-translation-edit" />}
        <Button
          kind="secondary"
          label={t('translation.proposalRefuse')}
          onPress={() => {
            refuseProposal(p);
            onDone();
          }}
          testID="proposed-translation-refuse"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 8, marginTop: 12 },
  title: { fontSize: 15, fontWeight: '700' },
  item: { borderWidth: 1, borderRadius: 12, padding: 10, gap: 6 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  note: { fontSize: 12 },
  input: { minHeight: 64, borderWidth: 1, borderRadius: 12, padding: 10, fontSize: 15, textAlignVertical: 'top' },
});
