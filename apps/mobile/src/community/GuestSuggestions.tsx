/**
 * "Suggestions without an account (N)" on a community map's screen, for its creator and moderators
 * (@triangulair/sync community/guest.ts): what visitors of the map's public page sent under a
 * pseudonym, read from my guest inbox on my storage. Per suggestion: "Accept" (it becomes operations
 * of my feed, signed by me, shown under the visitor's pseudonym), "Edit then accept", "Refuse". The
 * creator turns the feature on or off (on by default). Opening this section makes my guest inbox
 * (key and drop) when I have none. A visitor who then made an account in their browser sends their
 * join request here too: "Admit as contributor" or "Ignore" (one carrying the admission ticket of an
 * account request I accepted with the map is admitted without showing here).
 */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { GuestJoin, GuestPending, Suggestion } from '@triangulair/sync';

import { Banner, Button } from '../components/ui';
import { Card, Strong } from '../contacts/ui';
import { useI18n } from '../i18n';
import { Field, Muted, Section } from '../storage/components';
import { useSync } from '../sync/SyncProvider';
import { LinkifiedText } from '../components/LinkifiedText';

export function GuestSuggestions({ mapId, creator, on, hasDrop }: { mapId: string; creator: boolean; on: boolean; hasDrop: boolean | null }) {
  const { t } = useI18n();
  const ctl = useSync().controller();
  const [items, setItems] = useState<GuestPending[]>(() => ctl?.pendingGuestSuggestions(mapId) ?? []);
  const [joins, setJoins] = useState<GuestJoin[]>(() => ctl?.pendingGuestJoins(mapId) ?? []);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = () => {
    if (!ctl) return;
    setFailed(false);
    void ctl
      .ensureGuestInbox(mapId)
      .catch(() => false)
      .then(() => ctl.refreshGuestSuggestions(mapId))
      .then(
        (x) => {
          setItems(x);
          setJoins(ctl.pendingGuestJoins(mapId));
        },
        () => setFailed(true),
      );
  };

  const join = (j: GuestJoin, admit: boolean) => {
    if (!ctl) return;
    setNotice(null);
    void ctl.processGuestJoin(mapId, j, admit).then(
      () => {
        setJoins(ctl.pendingGuestJoins(mapId));
        if (admit) setNotice(t('community.guest.joinAdmitted', { name: j.name }));
      },
      () => setFailed(true),
    );
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(refresh, [ctl, mapId, on]);

  const process = (g: GuestPending, accept: Suggestion | null) => {
    if (!ctl) return;
    setNotice(null);
    void ctl.processGuestSuggestion(mapId, g, accept).then(
      (r) => {
        setItems(ctl.pendingGuestSuggestions(mapId));
        if (r?.merged && g.suggestion.kind === 'place') setNotice(t('community.guest.merged', { name: g.suggestion.name }));
        else setNotice(t(accept ? 'community.guest.accepted' : 'community.guest.refused'));
      },
      () => setFailed(true),
    );
  };

  return (
    <Section title={t('community.guest.title', { count: items.length })}>
      <View testID="community-guest">
        <Muted>{t('community.guest.lead')}</Muted>
        {!on && <Banner testID="community-guest-off">{t('community.guest.isOff')}</Banner>}
        {on && hasDrop === false && <Muted testID="community-guest-nodrop">{t('community.guest.noDrop')}</Muted>}
        {failed && (
          <Banner tone="warning" testID="community-guest-failed">
            {t('community.guest.failed')}
          </Banner>
        )}
        {notice && <Banner testID="community-guest-notice">{notice}</Banner>}
        {joins.map((j) => (
          <Card key={j.sid} testID={`community-guest-join-${j.name}`}>
            <Strong>{t('community.guest.join', { name: j.name || t('community.member.noName') })}</Strong>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Button label={t('community.guest.joinAdmit')} onPress={() => join(j, true)} testID="community-guest-join-admit" />
              <Button kind="secondary" label={t('community.guest.joinIgnore')} onPress={() => join(j, false)} testID="community-guest-join-ignore" />
            </View>
          </Card>
        ))}
        {items.length === 0 ? <Muted testID="community-guest-none">{t('community.guest.none')}</Muted> : items.map((g) => <Item key={g.sid} g={g} onAccept={(s) => process(g, s)} onRefuse={() => process(g, null)} />)}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Button kind="secondary" label={t('community.guest.refresh')} onPress={refresh} testID="community-guest-refresh" />
          {creator && (
            <Button
              kind="secondary"
              label={t(on ? 'community.guest.turnOff' : 'community.guest.turnOn')}
              onPress={() => ctl?.communityEdit((svc) => svc.setGuestsOn(mapId, !on))}
              testID="community-guest-toggle"
            />
          )}
        </View>
      </View>
    </Section>
  );
}

function Item({ g, onAccept, onRefuse }: { g: GuestPending; onAccept: (s: Suggestion) => void; onRefuse: () => void }) {
  const { t } = useI18n();
  const s = g.suggestion;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(s.kind === 'place' ? s.name : '');
  const [text, setText] = useState(s.text ?? '');
  const edited = (): Suggestion => {
    if (s.kind === 'comment') return { ...s, text: text.trim() || s.text };
    const { text: _old, ...rest } = s;
    return { ...rest, name: name.trim() || s.name, ...(text.trim() && { text: text.trim() }) };
  };
  return (
    <Card testID={`community-guest-${s.kind === 'place' ? s.name : (s.placeName ?? s.place)}`}>
      <Strong>{s.kind === 'place' ? t('community.guest.place', { name: s.name }) : t('community.guest.comment', { name: s.placeName ?? '' })}</Strong>
      <Muted testID="community-guest-from">{`${t('community.guest.from', { from: s.from ?? '' })}${g.edited ? ` ${t('community.guest.edited')}` : ''}`}</Muted>
      {s.kind === 'place' && s.where ? <Muted>{s.where}</Muted> : null}
      {s.text && !editing ? <Muted testID="community-guest-text"><LinkifiedText text={s.text} /></Muted> : null}
      {editing && (
        <>
          {s.kind === 'place' && <Field label={t('community.guest.name')} value={name} onChange={setName} testID="community-guest-edit-name" />}
          <Field label={t('community.guest.text')} value={text} onChange={setText} testID="community-guest-edit-text" />
        </>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button label={t(editing ? 'community.guest.acceptEdited' : 'community.guest.accept')} onPress={() => onAccept(editing ? edited() : s)} testID="community-guest-accept" />
        {!editing && <Button kind="secondary" label={t('community.guest.edit')} onPress={() => setEditing(true)} testID="community-guest-edit" />}
        <Button kind="secondary" label={t('community.guest.refuse')} onPress={onRefuse} testID="community-guest-refuse" />
      </View>
    </Card>
  );
}
