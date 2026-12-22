/**
 * Spreadsheet export and re-import (docs/SPEC.md "Spreadsheet export and re-import"): my places
 * (all, the current filter or the places of "Edit these N places…"; optionally only those without a comment) to
 * .xlsx or CSV, edited elsewhere, then picked again: rows matched by id, a per-field preview of what
 * changed, per row, applied in one change and undoable as a batch. The logic is in
 * @triangulair/import (sheet/); this screen only chooses and shows.
 */
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { strToU8 } from 'fflate';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { applySheet, diffSheet, readSheet, sheetCsv, sheetFileName, sheetXlsx, undoSheet, XLSX_MIME, type SheetChange, type SheetDiff, type SheetUndo, type SheetWarning } from '@triangulair/import';
import { MAX_COMMENT_TRANSLATIONS } from '@triangulair/data';

import { DataGate } from '../components/DataGate';
import { ScreenHeader } from '../components/ScreenHeader';
import { Banner, Button, SectionTitle, Segmented } from '../components/ui';
import { ToggleRow } from '../firstLaunch/ToggleRow';
import { useData } from '../data/DataProvider';
import { getSetting, removeSetting, setSetting } from '../data/deviceSettings';
import { newId } from '../data/identity';
import { useFactsLookup, useTags } from '../data/usePlaces';
import { useLayout } from '../hooks/useLayout';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { SUPPORTED_LOCALES } from '../i18n/core';
import { pickImportFile, saveExportFile } from '../importExport/files';
import { UNDO_DAYS } from '../importExport/logic';
import { expandTagSelection, isFilterActive, matchPlace } from '../places/filters';
import { useDetailedForm } from '../places/formMode';
import { scopeIds, takeSheetSelection, type SheetScope } from '../sheet/scope';
import { useAppState } from '../state/AppState';

const UNDO_KEY = 'sheet-undo';
const SHEET_ACCEPT = `.xlsx,.csv,.tsv,.txt,${XLSX_MIME},text/csv`;

function storedUndo(now: number): SheetUndo | null {
  try {
    const u = JSON.parse(getSetting(UNDO_KEY) ?? 'null') as SheetUndo | null;
    return u && now - u.at < UNDO_DAYS * 86_400_000 ? u : null;
  } catch {
    return null;
  }
}

function short(s: string): string {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > 140 ? `${one.slice(0, 139)}…` : one;
}

function SheetScreen() {
  const c = useUiColors();
  const tr = useI18n();
  const { t } = tr;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { gutter } = useLayout();
  const { repo, mutate, version } = useData();
  const { tags } = useTags();
  const lookup = useFactsLookup();
  const { filter } = useAppState();
  const detailed = useDetailedForm();
  const [selection] = useState(() => takeSheetSelection());
  const [scope, setScope] = useState<SheetScope>(selection ? 'selection' : 'all');
  const [noComment, setNoComment] = useState(false);
  const [message, setMessage] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  const [preview, setPreview] = useState<{ diff: SheetDiff; picked: Set<string>; createNew: boolean } | null>(null);
  const [undo, setUndo] = useState<SheetUndo | null>(() => storedUndo(Date.now()));

  const mine = useMemo(
    () =>
      repo
        .ownSaveIds()
        .map((id) => repo.getSave(id))
        .filter((s) => s !== null && s.deletedAt === null)
        .map((s) => ({ placeId: s!.placeId, comment: s!.comment })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [repo, version],
  );
  const filtered = useMemo(() => {
    if (!isFilterActive(filter)) return null;
    const ctx = { tagSet: expandTagSelection(filter.tagIds, tags), now: new Date(), ...(tr.region ? { country: tr.region } : {}) };
    return new Set(mine.filter((m) => {
      const f = lookup(m.placeId);
      return f && matchPlace(f, filter, ctx) === 'match';
    }).map((m) => m.placeId));
  }, [mine, filter, tags, lookup, tr.region]);
  const input = { mine, filtered, selection };
  const ids = scopeIds(input, scope, noComment);
  const scopes: SheetScope[] = ['all', ...(filtered ? (['filter'] as const) : []), ...(selection ? (['selection'] as const) : [])];

  const doExport = async (kind: 'xlsx' | 'csv') => {
    setMessage(null);
    if (ids.length === 0) {
      setMessage({ tone: 'info', text: t('sheet.exported', { count: 0 }) });
      return;
    }
    try {
      const name = sheetFileName(kind);
      const opts = { placeIds: ids, detailed, langs: SUPPORTED_LOCALES };
      // CSV: a byte order mark, so that Excel reads it as UTF-8.
      if (kind === 'xlsx') await saveExportFile(name, sheetXlsx(repo, opts), XLSX_MIME, t('sheet.title'));
      else await saveExportFile(name, `\uFEFF${sheetCsv(repo, opts)}`, 'text/csv', t('sheet.title'));
      setMessage({ tone: 'info', text: t('sheet.exported', { count: ids.length, file: name }) });
    } catch {
      setMessage({ tone: 'warning', text: t('sheet.exportFailed') });
    }
  };

  const pick = async () => {
    setMessage(null);
    try {
      const file = await pickImportFile(undefined, undefined, SHEET_ACCEPT);
      if (!file) return;
      const bytes = file.bytes ?? strToU8(file.text ?? '');
      const diff = diffSheet(repo, readSheet(bytes));
      setPreview({ diff, picked: new Set(diff.updates.map((u) => u.placeId)), createNew: false });
    } catch {
      setMessage({ tone: 'warning', text: t('sheet.readFailed') });
    }
  };

  const apply = () => {
    if (!preview) return;
    const { diff, picked, createNew } = preview;
    const result = mutate((s) => applySheet(s, diff, { placeIds: picked, newRows: new Set(createNew ? diff.newRows.map((n) => n.row) : []), newId }));
    setSetting(UNDO_KEY, JSON.stringify(result));
    setUndo(result);
    setPreview(null);
    setMessage({ tone: 'info', text: t('sheet.applied', { count: result.saves.length + result.created.length }) });
  };

  const doUndo = () => {
    if (!undo) return;
    mutate((s) => undoSheet(s, undo));
    removeSetting(UNDO_KEY);
    setUndo(null);
    setMessage({ tone: 'info', text: t('sheet.undone') });
  };

  const value = (s: string) => (s ? short(s) : t('sheet.empty'));
  const changeText = (ch: SheetChange) =>
    ch.outdated
      ? t('sheet.outdated', { lang: ch.lang ?? '' })
      : t('sheet.change', { field: ch.field === 'translation' ? t('sheet.field.translation', { lang: ch.lang ?? '' }) : t(`sheet.field.${ch.field}`), before: value(ch.before), after: value(ch.after) });
  const warningText = (w: SheetWarning) => t(`sheet.warn.${w.kind}`, { value: w.value, row: w.row ?? 0, max: MAX_COMMENT_TRANSLATIONS });

  const body = preview ? (
    <View style={{ gap: 12 }} testID="sheet-preview">
      <Text style={[styles.small, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="sheet-preview-counts">
        {t('sheet.preview.counts', { changed: preview.diff.updates.length, unchanged: preview.diff.unchanged, created: preview.diff.newRows.length, skipped: preview.diff.skipped.length })}
      </Text>
      {preview.diff.warnings.length > 0 && (
        <Banner tone="warning" testID="sheet-warnings">
          {preview.diff.warnings.slice(0, 20).map(warningText).join('\n')}
        </Banner>
      )}
      {preview.diff.updates.length === 0 && preview.diff.newRows.length === 0 ? <Banner testID="sheet-preview-none">{t('sheet.preview.none')}</Banner> : null}
      {preview.diff.updates.length > 0 && (
        <View style={styles.row}>
          <Button kind="secondary" label={t('sheet.preview.all')} onPress={() => setPreview({ ...preview, picked: new Set(preview.diff.updates.map((u) => u.placeId)) })} testID="sheet-all" />
          <Button kind="secondary" label={t('sheet.preview.nonePick')} onPress={() => setPreview({ ...preview, picked: new Set() })} testID="sheet-none" />
        </View>
      )}
      {preview.diff.updates.map((u) => {
        const on = preview.picked.has(u.placeId);
        return (
          <Pressable
            key={u.placeId}
            onPress={() => {
              const next = new Set(preview.picked);
              if (on) next.delete(u.placeId);
              else next.add(u.placeId);
              setPreview({ ...preview, picked: next });
            }}
            accessibilityRole="checkbox"
            aria-checked={on}
            accessibilityLabel={u.name}
            style={[styles.box, { borderColor: on ? c.accent : c.border, backgroundColor: c.surface }]}
            testID={`sheet-row-${u.name}`}
          >
            <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }} maxFontSizeMultiplier={2}>
              {`${on ? '☑' : '☐'} ${u.name}`}
            </Text>
            {u.changes.map((ch) => {
              const id = `${ch.field}${ch.lang ? `-${ch.lang}` : ''}`;
              return (
                <Text key={id} style={[styles.small, { color: ch.outdated ? c.textMuted : c.text }]} maxFontSizeMultiplier={2} testID={`sheet-change-${id}`}>
                  {changeText(ch)}
                </Text>
              );
            })}
          </Pressable>
        );
      })}
      {preview.diff.newRows.length > 0 && (
        <>
          <ToggleRow label={t('sheet.preview.newRows', { count: preview.diff.newRows.length })} value={preview.createNew} onChange={(createNew) => setPreview({ ...preview, createNew })} testID="sheet-create-new" />
          {preview.diff.newRows.map((n) => (
            <Text key={n.row} style={[styles.small, { color: c.textMuted }]} maxFontSizeMultiplier={2}>
              {t('sheet.preview.newRow', { name: n.name })}
            </Text>
          ))}
        </>
      )}
      {preview.diff.newTagPaths.length > 0 && (
        <Text style={[styles.small, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="sheet-new-tags">
          {t('sheet.preview.newTags', { tags: preview.diff.newTagPaths.join(', ') })}
        </Text>
      )}
      <Button
        label={t('sheet.preview.apply', { count: preview.picked.size + (preview.createNew ? preview.diff.newRows.length : 0) })}
        disabled={preview.picked.size === 0 && !(preview.createNew && preview.diff.newRows.length > 0)}
        onPress={apply}
        testID="sheet-apply"
      />
      <Button kind="secondary" label={t('sheet.preview.cancel')} onPress={() => setPreview(null)} testID="sheet-cancel" />
    </View>
  ) : (
    <>
      <SectionTitle>{t('sheet.exportSection')}</SectionTitle>
      <Text style={[styles.p, { color: c.text }]} maxFontSizeMultiplier={2}>
        {t('sheet.exportIntro')}
      </Text>
      {scopes.length > 1 && (
        <Segmented
          options={scopes.map((s) => ({ value: s, label: t(`sheet.scope.${s}`, { count: scopeIds(input, s, false).length }) }))}
          value={scope}
          onChange={setScope}
          testID="sheet-scope"
        />
      )}
      <ToggleRow label={t('sheet.noComment')} value={noComment} onChange={setNoComment} testID="sheet-no-comment" />
      <Button label={t('sheet.exportXlsx')} onPress={() => void doExport('xlsx')} testID="sheet-export-xlsx" />
      <Button kind="secondary" label={t('sheet.exportCsv')} onPress={() => void doExport('csv')} testID="sheet-export-csv" />
      <SectionTitle>{t('sheet.importSection')}</SectionTitle>
      <Text style={[styles.p, { color: c.text }]} maxFontSizeMultiplier={2}>
        {t('sheet.importIntro')}
      </Text>
      <Button label={t('sheet.pick')} onPress={() => void pick()} testID="sheet-pick" />
    </>
  );

  return (
    <View style={[styles.root, { backgroundColor: c.background }]}>
      <ScreenHeader title={t('sheet.title')} onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
      <ScrollView contentContainerStyle={{ padding: gutter, paddingBottom: insets.bottom + 32, gap: 12, maxWidth: 760, width: '100%', alignSelf: 'center' }} testID="sheet-screen">
        {message && (
          <Banner tone={message.tone} testID="sheet-message">
            {message.text}
          </Banner>
        )}
        {undo && !preview && <Button kind="secondary" label={t('sheet.undo')} onPress={doUndo} testID="sheet-undo" />}
        {body}
      </ScrollView>
    </View>
  );
}

export default function SheetRoute() {
  return (
    <DataGate>
      <SheetScreen />
    </DataGate>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  p: { fontSize: 15 },
  small: { fontSize: 14 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  box: { borderWidth: 1.5, borderRadius: 12, padding: 12, gap: 4 },
});
