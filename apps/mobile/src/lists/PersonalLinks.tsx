/**
 * "Personal links" in a link-only list's share screen (spec "Personal links and suggestions"):
 * "New link for…" with a name, then each link with its date, where its suggestions arrive, its
 * link and QR code, and "Revoke" (which re-encrypts the list for the other links). The single link
 * of the list above stays as it was (older links keep working).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { MAX_PERSONAL_LINKS, type PersonalLinkInfo } from '@triangulair/sync';

import { Banner, Button } from '../components/ui';
import { shareMessage } from '../contacts/links';
import { Card, LinkActions, QrCode, Strong } from '../contacts/ui';
import { useI18n } from '../i18n';
import { linkOrigin } from '../links/origin';
import { Field, Muted, Section } from '../storage/components';
import { useSync } from '../sync/SyncProvider';

/** `https://<app>/v#p.…`: the page of a personal link. */
export function personalPageLink(fragment: string): string {
  return `${linkOrigin().replace(/\/+$/, '')}/v#${fragment}`;
}

export function PersonalLinks({ listId, listName, disabled }: { listId: string; listName: string; disabled: boolean }) {
  const { t, locale } = useI18n();
  const sync = useSync();
  const ctl = sync.controller();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const links = ctl ? ctl.personalLinks(listId) : [];
  const pending = ctl ? ctl.pendingSuggestions(listId) : [];
  const day = (ms: number) => new Date(ms).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setFailed(false);
    try {
      await fn();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
      setTick((n) => n + 1);
    }
  };

  const row = (l: PersonalLinkInfo) => {
    const fragment = ctl?.personalFragment(l) ?? null;
    const page = fragment ? personalPageLink(fragment) : null;
    const last = pending.filter((s) => s.link === l.id).reduce<number | null>((m, s) => (s.received && (!m || s.received > m) ? s.received : m), null);
    return (
      <Card key={l.id} testID={`plink-${l.name}`}>
        <Strong>{l.name}</Strong>
        <Muted testID="plink-created">{t('plinks.created', { date: day(l.created) })}</Muted>
        {last ? <Muted>{t('plinks.lastSuggestion', { date: day(last) })}</Muted> : null}
        <Muted testID="plink-drop">{t(l.drop ? 'plinks.drop' : 'plinks.noDrop')}</Muted>
        {shown === l.id && page ? (
          <>
            <QrCode value={page} testID="plink-qr" label={t('plinks.qrLabel')} />
            <LinkActions link={page} message={shareMessage(t('plinks.sentence', { name: listName }), page)} testID="plink-link" />
          </>
        ) : null}
        {confirm === l.id ? (
          <View style={{ gap: 8 }}>
            <Banner tone="warning">{t('plinks.revokeWarning')}</Banner>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Button label={t('plinks.revokeConfirm')} disabled={busy} onPress={() => void run(async () => { await ctl!.revokePersonalLink(l.id); setConfirm(null); })} testID="plink-revoke-confirm" />
              <Button kind="secondary" label={t('common.cancel')} onPress={() => setConfirm(null)} testID="plink-revoke-cancel" />
            </View>
          </View>
        ) : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Button kind="secondary" label={t(shown === l.id ? 'plinks.hide' : 'plinks.show')} disabled={!page} onPress={() => setShown(shown === l.id ? null : l.id)} testID="plink-show" />
            <Button kind="secondary" label={t('plinks.revoke')} disabled={busy || disabled} onPress={() => setConfirm(l.id)} testID="plink-revoke" />
          </View>
        )}
      </Card>
    );
  };

  return (
    <Section title={t('plinks.title')}>
      <Muted>{t('plinks.lead')}</Muted>
      {links.length === 0 ? <Muted testID="plinks-none">{t('plinks.none')}</Muted> : links.map(row)}
      <Muted>{t('plinks.lastSeenUnknown')}</Muted>
      {links.length < MAX_PERSONAL_LINKS ? (
        <View style={{ gap: 8 }}>
          <Field label={t('plinks.newFor')} value={name} onChange={setName} placeholder={t('plinks.namePlaceholder')} testID="plink-name" />
          <Button
            label={t('plinks.create')}
            disabled={busy || disabled || !ctl || !name.trim()}
            onPress={() =>
              void run(async () => {
                const fragment = await ctl!.newPersonalLink(listId, name);
                const made = ctl!.personalLinks(listId).find((l) => ctl!.personalFragment(l) === fragment);
                setName('');
                if (made) setShown(made.id);
              })
            }
            testID="plink-create"
          />
        </View>
      ) : (
        <Muted>{t('plinks.limit', { count: MAX_PERSONAL_LINKS })}</Muted>
      )}
      {busy && <Banner testID="plinks-busy">{t('sharing.publishing')}</Banner>}
      {failed && (
        <Banner tone="warning" testID="plinks-failed">
          {t('sharing.failed')}
        </Banner>
      )}
    </Section>
  );
}

/** "Suggestions (N) — via Léa's link" on the list's screen, while some wait (opens the suggestions screen). */
export function SuggestionsBanner({ listId, onOpen }: { listId: string; onOpen: () => void }) {
  const { t } = useI18n();
  const sync = useSync();
  const ctl = sync.controller();
  const pending = ctl ? ctl.pendingSuggestions(listId) : [];
  if (!pending.length) return null;
  const names = [...new Set(pending.map((s) => s.linkName))].join(', ');
  return (
    <View style={{ alignSelf: 'flex-start' }}>
      <Button kind="secondary" label={t('plinks.suggestions', { count: pending.length, names })} onPress={onOpen} testID="list-suggestions" />
    </View>
  );
}
