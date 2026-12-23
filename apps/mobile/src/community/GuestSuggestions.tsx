/**
 * "Suggestions without an account (N)" on a community map's screen, for its creator and moderators
 * (@triangulair/sync community/guest.ts): what visitors of the map's public page sent under a
 * pseudonym, read from my guest inbox on my storage. Per suggestion: what the visitor said (place
 * or comment, category, coup de cœur / to test, link, status), then "Accept" (it becomes operations
 * of my feed, signed by me, shown under the visitor's pseudonym), "Edit then accept" (everything
 * editable: name, comment, categories with « Autre » mapped to a category of the map or kept as a
 * new one, the opinion, link and status), "Refuse". The creator turns the feature on or off (on by
 * default). Opening this section makes my guest inbox (key and drop) when I have none. A visitor
 * who then made an account in their browser sends their join request here too: "Admit as
 * contributor" or "Ignore" (one carrying the admission ticket of an account request I accepted with
 * the map is admitted without showing here).
 */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { communityUrl, type CommunityFav, type CommunityStatus, type CommunityTag, type GuestDetails, type GuestJoin, type GuestPending, type Suggestion } from '@triangulair/sync';

import { Banner, Button } from '../components/ui';
import { Card, Strong } from '../contacts/ui';
import { useI18n } from '../i18n';
import { Field, Muted, Section } from '../storage/components';
import { useSync } from '../sync/SyncProvider';
import type { GuestDropStatus } from '../sync/controller';
import { LinkifiedText } from '../components/LinkifiedText';
import { FavBubble, FavToggles, MapTagPicker, StatusPicker, detailsOf, tagLabel, type TagRef } from './ContribFields';

/** The drop box's status line (« Boîte de dépôt prête », or why visitors will send a link). */
export function dropStatusText(t: (k: string, p?: Record<string, string | number>) => string, st: GuestDropStatus | null, hasDrop: boolean | null): { text: string; tone: 'ok' | 'warning' } | null {
  if (st?.state === 'ready') return { text: t(st.passwordEnforced ? 'community.guest.drop.password' : 'community.guest.drop.ready'), tone: 'ok' };
  if (!st) return hasDrop === false ? { text: t('community.guest.noDrop'), tone: 'warning' } : null;
  const p = st.problem;
  switch (p.code) {
    case 'unsupported':
      return { text: t('community.guest.noDrop'), tone: 'warning' };
    case 'uploadDisabled':
    case 'linksDisabled':
    case 'noPublicDav':
      return { text: t(`community.guest.drop.${p.code}`), tone: 'warning' };
    case 'refused':
      if (p.status === undefined) return { text: t('community.guest.drop.unreachable'), tone: 'warning' };
      return { text: p.message ? t('community.guest.drop.refusedMessage', { status: p.status, message: p.message }) : t('community.guest.drop.refused', { status: p.status }), tone: 'warning' };
    default:
      return { text: t('community.guest.drop.unreachable'), tone: 'warning' };
  }
}

export function GuestSuggestions({ mapId, creator, on, hasDrop, tags = [] }: { mapId: string; creator: boolean; on: boolean; hasDrop: boolean | null; tags?: CommunityTag[] }) {
  const { t } = useI18n();
  const ctl = useSync().controller();
  const [dropStatus, setDropStatus] = useState<GuestDropStatus | null>(() => ctl?.guestDropStatus(mapId) ?? null);
  const [items, setItems] = useState<GuestPending[]>(() => ctl?.pendingGuestSuggestions(mapId) ?? []);
  const [joins, setJoins] = useState<GuestJoin[]>(() => ctl?.pendingGuestJoins(mapId) ?? []);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = () => {
    if (!ctl) return;
    setFailed(false);
    // Each opening (and "Retry") makes my drop box again when it has none, or checks the one I have.
    void ctl
      .ensureGuestInbox(mapId, { force: true })
      .catch(() => false)
      .then(() => {
        setDropStatus(ctl.guestDropStatus(mapId));
        return ctl.refreshGuestSuggestions(mapId);
      })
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

  const process = (g: GuestPending, accept: Suggestion | null, details?: GuestDetails | null) => {
    if (!ctl) return;
    setNotice(null);
    void ctl.processGuestSuggestion(mapId, g, accept, details).then(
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
        {on &&
          (() => {
            const line = dropStatusText(t, dropStatus, hasDrop);
            if (!line) return null;
            const expires = dropStatus?.state === 'ready' && dropStatus.expires ? dropStatus.expires : null;
            return (
              <View style={{ gap: 6 }} testID="community-guest-drop">
                {line.tone === 'ok' ? (
                  <Muted testID="community-guest-drop-ready">{line.text}</Muted>
                ) : (
                  <Banner tone="warning" testID="community-guest-nodrop">
                    {line.text}
                  </Banner>
                )}
                {expires && <Muted testID="community-guest-drop-expires">{t('community.guest.drop.expires', { date: expires })}</Muted>}
                {line.tone === 'warning' && <Button kind="secondary" label={t('community.guest.drop.retry')} onPress={refresh} testID="community-guest-drop-retry" />}
              </View>
            );
          })()}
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
        {items.length === 0 ? (
          <Muted testID="community-guest-none">{t('community.guest.none')}</Muted>
        ) : (
          items.map((g) => <Item key={g.sid} g={g} tags={tags} onAccept={(s, x) => process(g, s, x)} onRefuse={() => process(g, null)} />)
        )}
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

/** What the visitor said beyond the text: category, « Autre », opinion, status, link. */
function DetailsLine({ s, x }: { s: Suggestion; x: GuestDetails | undefined }) {
  const { t } = useI18n();
  const names = (x?.tags ?? []).map(tagLabel);
  return (
    <>
      {names.length > 0 && <Muted testID="community-guest-category">{t('community.guest.category', { names: names.join(', ') })}</Muted>}
      {x?.other && <Muted testID="community-guest-other">{t('community.guest.otherProposed', { other: x.other })}</Muted>}
      {x?.fav && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }} testID={`community-guest-fav-${x.fav}`}>
          <FavBubble fav={x.fav} />
          <Muted>{t(`contrib.${x.fav}`)}</Muted>
        </View>
      )}
      {x?.status && <Muted testID="community-guest-status">{t(`contrib.status.${x.status}`)}</Muted>}
      {s.kind === 'place' && s.url ? (
        <Muted testID="community-guest-link">
          <LinkifiedText text={t('community.guest.link', { url: s.url })} />
        </Muted>
      ) : null}
    </>
  );
}

function Item({ g, tags: mapTags, onAccept, onRefuse }: { g: GuestPending; tags: CommunityTag[]; onAccept: (s: Suggestion, x?: GuestDetails | null) => void; onRefuse: () => void }) {
  const { t } = useI18n();
  const s = g.suggestion;
  const x = g.details;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(s.kind === 'place' ? s.name : '');
  const [text, setText] = useState(s.text ?? '');
  const [url, setUrl] = useState(s.kind === 'place' ? (s.url ?? '') : '');
  const [tags, setTags] = useState<TagRef[]>(x?.tags ?? []);
  const [other, setOther] = useState<string | null>(x?.other ?? null);
  const [fav, setFav] = useState<CommunityFav | null>(x?.fav ?? null);
  const [status, setStatus] = useState<CommunityStatus | null>(x?.status ?? null);
  const badUrl = !!url.trim() && !communityUrl(url);
  const edited = (): [Suggestion, GuestDetails | null] => {
    const details = detailsOf({ tags, other, fav, status, osm: x?.osm, cat: x?.cat });
    if (s.kind === 'comment') return [{ ...s, text: text.trim() || s.text }, details];
    const { text: _old, url: _url, ...rest } = s;
    const link = communityUrl(url);
    return [{ ...rest, name: name.trim() || s.name, ...(text.trim() && { text: text.trim() }), ...(link && { url: link }) }, details];
  };
  const missingCategory = editing && s.kind === 'place' && tags.length === 0 && !other?.trim();
  return (
    <Card testID={`community-guest-${s.kind === 'place' ? s.name : (s.placeName ?? s.place)}`}>
      <Strong>{s.kind === 'place' ? t('community.guest.place', { name: s.name }) : t('community.guest.comment', { name: s.placeName ?? '' })}</Strong>
      <Muted testID="community-guest-from">{`${t('community.guest.from', { from: s.from ?? '' })}${g.edited ? ` ${t('community.guest.edited')}` : ''}`}</Muted>
      {s.kind === 'place' && s.where ? <Muted>{s.where}</Muted> : null}
      {s.text && !editing ? (
        <Muted testID="community-guest-text">
          <LinkifiedText text={s.text} />
        </Muted>
      ) : null}
      {!editing && <DetailsLine s={s} x={x} />}
      {editing && (
        <View style={{ gap: 8 }} testID="community-guest-editor">
          {s.kind === 'place' && <Field label={t('community.guest.name')} value={name} onChange={setName} testID="community-guest-edit-name" />}
          {s.kind === 'place' && (
            <>
              {x?.other ? <Muted>{t('contrib.mapOther', { other: x.other })}</Muted> : null}
              <MapTagPicker tags={mapTags} selected={tags} onChange={setTags} other={other} onOther={setOther} required testID="community-guest-edit-tags" />
            </>
          )}
          <FavToggles value={fav} onChange={setFav} testID="community-guest-edit-fav" />
          <Field label={t('community.guest.text')} value={text} onChange={setText} testID="community-guest-edit-text" />
          {s.kind === 'place' && <Field label={t('contrib.link')} value={url} onChange={setUrl} {...(badUrl && { help: t('contrib.badLink') })} testID="community-guest-edit-url" />}
          <StatusPicker value={status} onChange={setStatus} testID="community-guest-edit-status" />
        </View>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button
          label={t(editing ? 'community.guest.acceptEdited' : 'community.guest.accept')}
          disabled={badUrl || missingCategory}
          onPress={() => (editing ? onAccept(...edited()) : onAccept(s, x ?? null))}
          testID="community-guest-accept"
        />
        {!editing && <Button kind="secondary" label={t('community.guest.edit')} onPress={() => setEditing(true)} testID="community-guest-edit" />}
        <Button kind="secondary" label={t('community.guest.refuse')} onPress={onRefuse} testID="community-guest-refuse" />
      </View>
    </Card>
  );
}
