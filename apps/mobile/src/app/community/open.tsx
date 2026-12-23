/**
 * A community map link (`https://<app>/c#…`, handed over by app/c.tsx; spec "Community maps"): either the map's link (the
 * preview after a tap, then "Follow this map") or a contribution request sent to me as the map's
 * creator or moderator (opened: the contributor is added at once, open community). The deep link
 * hands the link over in memory; nothing is downloaded before a tap on a map link (as for lists,
 * review L-07). A request is acted on when it is opened (I chose to open it), after its checks:
 * made with the current map link, and the contributor's index is theirs at the address given.
 */
import { useEffect, useState } from 'react';
import { useRouter, type Href } from 'expo-router';
import { CommunityError, CommunityLinkError, type CommunityPreview } from '@triangulair/sync';

import { DataGate } from '../../components/DataGate';
import { Banner, Button } from '../../components/ui';
import { takePendingLink } from '../../contacts/pending';
import { Card, PasteField, Strong } from '../../contacts/ui';
import { communityFragmentOf } from '../../community/links';
import { useI18n } from '../../i18n';
import type { OpenNotice } from '../../links/notice';
import { OpenNoticeView } from '../../links/OpenNoticeView';
import { useOpenLink } from '../../links/useOpenLink';
import { Muted, Section, StorageScreen } from '../../storage/components';
import { useSync } from '../../sync/SyncProvider';

type Problem = 'not-map' | 'unreachable' | 'gone' | 'deleted' | 'subscribe-failed';
type JoinResult = { kind: 'accepted' | 'already'; name: string } | { kind: 'problem'; code: 'unknownMap' | 'notAllowed' | 'oldLink' | 'self' | 'failed' };

function OpenCommunityScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const sync = useSync();
  const ctl = sync.controller();
  const ready = !!sync.snapshot?.ready && !!ctl;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<CommunityPreview | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [join, setJoin] = useState<JoinResult | null>(null);
  const [notice, setNotice] = useState<OpenNotice | null>(null);
  const { open: openOther } = useOpenLink();

  const open = async (value: string) => {
    setPreview(null);
    setProblem(null);
    setJoin(null);
    setNotice(null);
    const fragment = communityFragmentOf(value);
    if (!fragment) {
      setBusy(true);
      try {
        setNotice(await openOther(value));
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!ctl) return;
    setBusy(true);
    try {
      const svc = ctl.communityService();
      const parsed = svc?.parse(fragment);
      if (parsed?.kind === 'join') {
        try {
          const r = await ctl.acceptCommunityJoin(fragment);
          const name = ctl.communities().find((m) => m.id === r.id)?.name ?? '';
          setJoin({ kind: r.already ? 'already' : 'accepted', name });
        } catch (e) {
          const code =
            e instanceof CommunityError
              ? e.code === 'unknown-map'
                ? 'unknownMap'
                : e.code === 'not-allowed'
                  ? 'notAllowed'
                  : e.code === 'old-link'
                    ? 'oldLink'
                    : e.code === 'self'
                      ? 'self'
                      : 'failed'
              : 'failed';
          setJoin({ kind: 'problem', code });
        }
      } else {
        setPreview(await ctl.previewCommunity(fragment));
      }
      setText(value);
    } catch (e) {
      setProblem(e instanceof CommunityLinkError ? 'not-map' : e instanceof CommunityError && (e.code === 'gone' || e.code === 'deleted') ? e.code : 'unreachable');
    } finally {
      setBusy(false);
    }
  };

  // A link opened from outside: in memory only. A map link waits for a tap; a request is opened.
  const [pending] = useState(() => takePendingLink());
  const [offered, setOffered] = useState(false);
  useEffect(() => {
    if (!pending) return;
    setText(pending.text);
    const f = communityFragmentOf(pending.text);
    let kind: string | null = null;
    try {
      kind = f ? (ctl?.communityService()?.parse(f).kind ?? null) : null;
    } catch {
      kind = null;
    }
    if (kind === 'join' && ready) void open(pending.text);
    else setOffered(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, ready]);

  const subscribe = async () => {
    if (!ctl || !preview) return;
    const fragment = communityFragmentOf(text);
    if (!fragment) return;
    setBusy(true);
    try {
      const r = await ctl.subscribeCommunity(fragment);
      if (r.status === 'gone' || r.status === 'deleted') setProblem(r.status);
      else if (r.status === 'error') setProblem('subscribe-failed');
      else router.replace(`/community/${encodeURIComponent(preview.id)}` as Href);
    } catch {
      setProblem('subscribe-failed');
    } finally {
      setBusy(false);
    }
  };

  const meta = (p: CommunityPreview) => t('community.preview.meta', { places: t('filters.places', { count: p.places }), members: t('community.members', { count: p.members }) });

  return (
    <StorageScreen title={t('community.open.title')} testID="community-open-screen">
      <Section title={t('community.open.link')}>
        <Muted>{t('community.open.lead')}</Muted>
        <PasteField
          label={t('community.open.link')}
          value={text}
          onChange={setText}
          onSubmit={() => void open(text)}
          onPasteOpen={(v) => void open(v)}
          action={t('community.open.action')}
          busy={busy}
          disabled={!ready}
          testID="community-link"
        />
        {notice && <OpenNoticeView notice={notice} testID="community-notice" />}
        {offered && !preview && !problem && !join && (
          <Card testID="community-offer">
            <Strong>{t('community.open.offer')}</Strong>
            <Muted>{t('community.open.offerHelp')}</Muted>
            <Button
              label={t('community.open.showPreview')}
              disabled={!ready || busy}
              onPress={() => {
                setOffered(false);
                void open(text);
              }}
              testID="community-show-preview"
            />
          </Card>
        )}
        {problem && (
          <Banner tone="warning" testID={`community-problem-${problem}`}>
            {problem === 'not-map' ? t('community.open.notMap') : problem === 'gone' ? t('community.open.goneLink') : problem === 'deleted' ? t('viewer.community.deleted') : problem === 'subscribe-failed' ? t('community.subscribeFailed') : t('community.open.unreachable')}
          </Banner>
        )}
        {join && (
          <Card testID={`community-join-${join.kind === 'problem' ? join.code : join.kind}`}>
            <Strong>{t('community.join.received')}</Strong>
            {join.kind === 'problem' ? <Banner tone="warning">{t(`community.join.${join.code}`)}</Banner> : <Muted>{t(`community.join.${join.kind}`, { name: join.name })}</Muted>}
          </Card>
        )}
      </Section>
      {preview && (
        <Section title={t('community.preview.title')}>
          <Card testID="community-preview">
            <Strong testID="community-preview-name">{preview.name || t('community.unnamed')}</Strong>
            <Muted testID="community-preview-meta">{meta(preview)}</Muted>
            {preview.known && ctl?.communities().some((m) => m.id === preview.id && !m.hidden) ? (
              <>
                <Banner testID="community-already">{t('community.already')}</Banner>
                <Button label={t('community.see')} onPress={() => router.replace(`/community/${encodeURIComponent(preview.id)}` as Href)} testID="community-see" />
              </>
            ) : (
              <Button label={t('community.subscribe')} onPress={() => void subscribe()} disabled={busy} testID="community-subscribe" />
            )}
            <Muted>{t('community.subscribeHelp')}</Muted>
          </Card>
        </Section>
      )}
    </StorageScreen>
  );
}

export default function OpenCommunityRoute() {
  return (
    <DataGate>
      <OpenCommunityScreen />
    </DataGate>
  );
}
