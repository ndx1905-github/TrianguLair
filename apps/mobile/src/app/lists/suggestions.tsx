/**
 * Suggestions sent through my personal links (spec "Personal links and suggestions"): read from
 * their inboxes on my storage at each sync (and here), opened with the links' inbox keys, shown
 * until I act. Per suggestion: "Add to my list" (a place goes through the usual add screen, with
 * its search and its "already in my places" marks, then into the list; a comment is added to my
 * comment on the place, after I edit it) or "Refuse". Either way its file is deleted. A suggestion
 * link received by message can be pasted here (or opened: `/s#…`, app/s.tsx).
 */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { ReceivedSuggestion } from '@triangulair/sync';

import { DataGate } from '../../components/DataGate';
import { Banner, Button } from '../../components/ui';
import { Card, Strong } from '../../contacts/ui';
import { useData } from '../../data/DataProvider';
import { useI18n } from '../../i18n';
import { Field, Muted, Section, StorageScreen } from '../../storage/components';
import { useSync } from '../../sync/SyncProvider';
import { LinkifiedText } from '../../components/LinkifiedText';

function SuggestionsScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const listId = id ? String(id) : undefined;
  const { t } = useI18n();
  const router = useRouter();
  const { repo, mutate } = useData();
  const sync = useSync();
  const ctl = sync.controller();
  const engineReady = !!sync.snapshot?.ready && !!ctl;
  const [failed, setFailed] = useState(false);
  const [pasted, setPasted] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const list = listId ? repo.getList(listId) : null;
  const items = engineReady ? ctl!.pendingSuggestions(listId) : [];

  const refresh = () => {
    if (!engineReady) return;
    setFailed(false);
    void ctl!.refreshSuggestions().then(
      () => setTick((n) => n + 1),
      () => setFailed(true),
    );
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(refresh, [engineReady]);

  const done = (s: ReceivedSuggestion) =>
    ctl!.dropSuggestion(s.link, s.file).then(
      () => setTick((n) => n + 1),
      () => setFailed(true),
    );

  const open = () => {
    const i = pasted.indexOf('#');
    const fragment = (i >= 0 ? pasted.slice(i + 1) : pasted).trim();
    setNotice(null);
    void ctl!.importSuggestion(fragment).then(
      (r) => {
        setPasted('');
        setNotice(t('plinks.inbox.imported', { link: r.linkName }));
        setTick((n) => n + 1);
      },
      () => setNotice(t('plinks.inbox.notMine')),
    );
  };

  return (
    <StorageScreen title={list ? `${t('plinks.inbox.title')} · ${list.name}` : t('plinks.inbox.title')} testID="suggestions-screen">
      <Muted>{t('plinks.inbox.lead')}</Muted>
      {failed && (
        <Banner tone="warning" testID="suggestions-failed">
          {t('plinks.inbox.failed')}
        </Banner>
      )}
      {items.length === 0 ? <Muted testID="suggestions-none">{t('plinks.inbox.none')}</Muted> : items.map((s) => <Item key={`${s.link}/${s.file}`} s={s} onDone={() => void done(s)} onAddPlace={() => router.push({ pathname: '/add', params: { q: [s.suggestion.kind === 'place' ? s.suggestion.name : '', s.suggestion.kind === 'place' ? (s.suggestion.where ?? '') : ''].join(' ').trim(), toList: s.list, suggestion: `${s.link}/${s.file}` } })} onAddComment={(placeId, text) => {
        const mine = repo.getMySaveForPlace(placeId);
        if (!mine) return false;
        mutate((store) => store.updateSave(placeId, { comment: mine.comment ? `${mine.comment}\n\n${text}` : text }));
        void done(s);
        return true;
      }} />)}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button kind="secondary" label={t('plinks.inbox.refresh')} disabled={!engineReady} onPress={refresh} testID="suggestions-refresh" />
      </View>
      <Section title={t('plinks.inbox.paste')}>
        <Field label={t('plinks.inbox.paste')} value={pasted} onChange={setPasted} keyboard="url" testID="suggestions-paste" />
        <Button kind="secondary" label={t('plinks.inbox.open')} disabled={!engineReady || !pasted.trim()} onPress={open} testID="suggestions-open" />
        {notice && <Banner testID="suggestions-notice">{notice}</Banner>}
      </Section>
    </StorageScreen>
  );
}

function Item({ s, onDone, onAddPlace, onAddComment }: { s: ReceivedSuggestion; onDone: () => void; onAddPlace: () => void; onAddComment: (placeId: string, text: string) => boolean }) {
  const { t } = useI18n();
  const g = s.suggestion;
  const [text, setText] = useState(g.kind === 'comment' ? (g.from ? `${g.text} — ${g.from}` : g.text) : '');
  const [missing, setMissing] = useState(false);
  return (
    <Card testID={`suggestion-${g.kind === 'place' ? g.name : g.placeName ?? g.place}`}>
      <Strong>{g.kind === 'place' ? t('plinks.inbox.place', { name: g.name }) : t('plinks.inbox.comment', { name: g.placeName ?? g.place })}</Strong>
      <Muted testID="suggestion-via">{g.from ? t('plinks.inbox.from', { from: g.from, link: s.linkName }) : t('plinks.inbox.via', { link: s.linkName })}</Muted>
      {g.kind === 'place' && (
        <>
          {g.where ? <Muted>{g.where}</Muted> : null}
          {g.url ? <Muted>{g.url}</Muted> : null}
          {g.text ? <Muted><LinkifiedText text={g.text} /></Muted> : null}
        </>
      )}
      {g.kind === 'comment' && <Field label={t('plinks.inbox.edit')} value={text} onChange={setText} testID="suggestion-text" />}
      {missing && <Banner tone="warning">{t('plinks.inbox.unknownPlace')}</Banner>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button
          label={t(g.kind === 'place' ? 'plinks.inbox.add' : 'plinks.inbox.addComment')}
          disabled={g.kind === 'comment' && !text.trim()}
          onPress={() => {
            if (g.kind === 'place') onAddPlace();
            else setMissing(!onAddComment(g.place, text.trim()));
          }}
          testID="suggestion-add"
        />
        <Button kind="secondary" label={t('plinks.inbox.refuse')} onPress={onDone} testID="suggestion-refuse" />
      </View>
    </Card>
  );
}

export default function SuggestionsRoute() {
  return (
    <DataGate>
      <SuggestionsScreen />
    </DataGate>
  );
}
