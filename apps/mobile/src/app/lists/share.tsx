/**
 * Sharing one of my lists (T-211, T-212; spec "Creating a sharing list", "Viewing without the
 * app", "Encrypted sharing"):
 *
 * - **Link only**: "Create the link" makes the list's key and publishes (the link works the moment
 *   it is handed out), then the link `https://example.org/l#…` (the key is after the `#`,
 *   never sent to a server), its QR code, share / copy; "New link" cuts everyone who has the old
 *   one; "Stop sharing by link". Then "Personal links" (lists/PersonalLinks.tsx): one link per
 *   person, each revocable on its own, through which its holder can suggest places.
 * - **Public**: a warning first (anyone can read it, the author is responsible, places that look
 *   like a home; confirming publishes those of a filter list as explicit "include"s), the places
 *   a public filter list holds back because they look like a home (publish them or leave them out,
 *   review M-02), then the "Public page" of the web app (`/v#<file>`, app/v.tsx: the lists on a
 *   map for anyone, with its QR code), the address of the GeoJSON file on my storage, "Check the
 *   file" (read anonymously, as strangers would: password, login page, private address, CORS for
 *   other websites), "View on uMap" as a second way (a uMap map that imports the file; uMap's
 *   server downloads it; with the manual import when uMap's link fails) and the in-app link to
 *   follow it.
 * - **Details**: whether link-only and public lists show my tag names (off by default; dates are
 *   always rounded to the day: review L-03). One setting for all my lists, kept in my vault.
 * - **Friends**: pick who sees this list (its name and places) among my contacts.
 *
 * Everything here needs a storage: the "storage needed" card goes through
 * `useStorageForSharing().ensure()` and comes back here.
 */
import { useMemo, useState } from 'react';
import { Linking, Platform, Pressable, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { umapUrl } from '@triangulair/sync';

import { DataGate } from '../../components/DataGate';
import { PUBLIC_LISTS_GUIDE_URL } from '../../config';
import { Banner, Button, Segmented } from '../../components/ui';
import { shareMessage } from '../../contacts/links';
import { Card, LinkActions, QrCode, Strong } from '../../contacts/ui';
import { useData } from '../../data/DataProvider';
import { ToggleRow } from '../../firstLaunch/ToggleRow';
import { useUiColors } from '../../hooks/useUiColors';
import { useI18n } from '../../i18n';
import { HomeConfirm, PublicWarning } from '../../lists/PublicWarning';
import { checkPublicFile, type PublicFileCheck } from '../../lists/publicFileCheck';
import { buildListLink, confirmInFilter, homeLikePlaces } from '../../lists/sharing';
import { PersonalLinks } from '../../lists/PersonalLinks';
import { useListPlaceIds } from '../../lists/useListData';
import { linkOrigin, linkOriginIsPlaceholder } from '../../links/origin';
import { Muted, Section, StorageScreen } from '../../storage/components';
import { StorageNeeded, useStorageForSharing } from '../../storage/useStorageForSharing';
import { useSync } from '../../sync/SyncProvider';
import { buildViewerLink } from '../../viewer/link';

type Busy = null | 'link' | 'new' | 'remove' | 'public' | 'private';

function ShareListScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const listId = String(id);
  const c = useUiColors();
  const { t, locale } = useI18n();
  const router = useRouter();
  const { repo, version, mutate } = useData();
  const sync = useSync();
  const ctl = sync.controller();
  const storage = useStorageForSharing();
  const list = useMemo(() => repo.getList(listId), [repo, listId, version]);
  const placeIds = useListPlaceIds(list ? list.id : null);
  const places = useMemo(() => placeIds.map((p) => repo.getPlace(p)).filter((p): p is NonNullable<typeof p> => !!p), [placeIds, repo, version]);
  const [busy, setBusy] = useState<Busy>(null);
  const [failed, setFailed] = useState(false);
  const [confirmNew, setConfirmNew] = useState(false);
  const [confirmPublic, setConfirmPublic] = useState(false);
  const [checking, setChecking] = useState(false);
  const [check, setCheck] = useState<{ file: string; result: PublicFileCheck } | null>(null);
  const here = `/lists/share?id=${encodeURIComponent(listId)}`;

  if (!list) {
    return (
      <StorageScreen title={t('sharing.titleShort')} testID="share-list-screen">
        <Muted>{t('lists.notFound')}</Muted>
      </StorageScreen>
    );
  }
  const engineReady = !!sync.snapshot?.ready && !!ctl;
  const fragment = engineReady ? ctl!.listLink(list.id) : null;
  const link = fragment ? buildListLink(fragment) : null;
  const pub = engineReady && list.visibility === 'public' ? ctl!.publicList(list.id) : null;
  const friends = (sync.snapshot?.friends ?? []).slice().sort((a, b) => a.name.localeCompare(b.name));
  const viewers = new Set(engineReady ? ctl!.listViewers(list.id) : []);
  const held = engineReady && list.visibility === 'public' && list.kind === 'filter' ? ctl!.heldPublic(list.id) : [];

  const run = async (what: Busy, fn: () => Promise<unknown>) => {
    setBusy(what);
    setFailed(false);
    try {
      await fn();
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  };
  const reason = list.visibility === 'public' ? 'public-list' : 'link-list';
  const connected = storage.loaded && storage.connected;

  return (
    <StorageScreen title={t('sharing.title', { name: list.name })} testID="share-list-screen">
      {storage.loaded && !storage.connected && <StorageNeeded reason={reason} returnTo={here} />}

      <Section title={t('sharing.how')}>
        <Segmented
          options={[
            { value: 'link' as const, label: t('lists.visibility.link') },
            { value: 'public' as const, label: t('lists.visibility.public') },
          ]}
          value={confirmPublic ? 'public' : list.visibility}
          onChange={(v) => {
            if (!storage.ensure(v === 'public' ? 'public-list' : 'link-list', here)) return;
            if (v === 'public' && list.visibility !== 'public') setConfirmPublic(true);
            else if (v === 'link' && list.visibility !== 'link') {
              setConfirmPublic(false);
              void run('private', () => ctl!.setListVisibility(list.id, 'link'));
            } else setConfirmPublic(false);
          }}
          testID="share-visibility"
        />
        <Muted>{list.visibility === 'public' ? t('sharing.public.lead') : t('sharing.link.lead')}</Muted>
        {confirmPublic && (
          <PublicWarning
            places={places}
            busy={busy !== null}
            onCancel={() => setConfirmPublic(false)}
            onConfirm={() =>
              void run('public', async () => {
                // Confirmed here, with the places listed: a filter list publishes them (M-02).
                const homes = homeLikePlaces(places).map((p) => p.id);
                if (list.kind === 'filter' && homes.length) mutate((s) => s.setListFilter(list.id, confirmInFilter(list.filter, homes, true)));
                await ctl!.setListVisibility(list.id, 'public');
                setConfirmPublic(false);
              })
            }
            testID="share-public-warning"
          />
        )}
      </Section>

      {busy !== null && <Banner testID="share-busy">{t('sharing.publishing')}</Banner>}
      {failed && (
        <Banner tone="warning" testID="share-failed">
          {t('sharing.failed')}
        </Banner>
      )}

      {list.visibility === 'link' && !confirmPublic && (
        <Section title={t('sharing.link.title')}>
          {!link ? (
            <>
              <Muted>{t('sharing.link.none')}</Muted>
              <Button
                label={t('sharing.link.create')}
                disabled={busy !== null || (connected && !engineReady)}
                onPress={() => {
                  if (!storage.ensure('link-list', here)) return;
                  void run('link', () => ctl!.newListLink(list.id));
                }}
                testID="share-create-link"
              />
            </>
          ) : (
            <Card testID="share-link-ready">
              <Strong>{t('sharing.link.ready')}</Strong>
              <QrCode value={link} testID="share-qr" label={t('sharing.link.qrLabel')} />
              <LinkActions link={link} message={shareMessage(t('sharing.link.sentence', { name: list.name }), link)} testID="share-link" />
              <Muted>{t('sharing.link.help')}</Muted>
              {confirmNew ? (
                <View style={{ gap: 8 }} testID="share-new-confirm">
                  <Banner tone="warning">{t('sharing.link.newWarning')}</Banner>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    <Button
                      label={t('sharing.link.newConfirm')}
                      disabled={busy !== null}
                      onPress={() =>
                        void run('new', async () => {
                          await ctl!.newListLink(list.id);
                          setConfirmNew(false);
                        })
                      }
                      testID="share-new-link-confirm"
                    />
                    <Button kind="secondary" label={t('common.cancel')} onPress={() => setConfirmNew(false)} testID="share-new-link-cancel" />
                  </View>
                </View>
              ) : (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <Button kind="secondary" label={t('sharing.link.new')} disabled={busy !== null} onPress={() => setConfirmNew(true)} testID="share-new-link" />
                  <Button kind="secondary" label={t('sharing.link.remove')} disabled={busy !== null} onPress={() => void run('remove', () => ctl!.removeListLink(list.id))} testID="share-remove-link" />
                </View>
              )}
            </Card>
          )}
        </Section>
      )}

      {list.visibility === 'link' && !confirmPublic && engineReady && <PersonalLinks listId={list.id} listName={list.name} disabled={!connected} />}

      {held.length > 0 && busy !== 'public' && (
        <Section title={t('sharing.public.heldTitle')}>
          <Muted>{t('sharing.public.heldLead')}</Muted>
          <HomeConfirm
            places={held}
            busy={busy !== null}
            confirmLabel={t('sharing.public.heldPublish')}
            cancelLabel={t('sharing.public.heldLeaveOut')}
            onConfirm={() => void run('public', () => ctl!.decideHeld(list.id, held.map((p) => p.id), true))}
            onCancel={() => void run('public', () => ctl!.decideHeld(list.id, held.map((p) => p.id), false))}
            testID="share-held"
          />
        </Section>
      )}

      {list.visibility === 'public' && pub && busy !== 'public' && (
        <Section title={t('sharing.public.title')}>
          <PublicPageCard file={pub.file} name={list.name} />
          <Card testID="share-public-ready">
            <Strong>{t('sharing.public.file')}</Strong>
            <LinkActions link={pub.file} message={shareMessage(t('sharing.public.sentence', { name: list.name }), pub.file)} testID="share-public-file" />
            <Button
              kind="secondary"
              label={t('sharing.public.check')}
              disabled={checking}
              onPress={() => {
                const file = pub.file;
                setChecking(true);
                setCheck(null);
                void checkPublicFile(file, list.id, { web: Platform.OS === 'web' })
                  .then((result) => setCheck({ file, result }))
                  .finally(() => setChecking(false));
              }}
              testID="share-public-check"
            />
            {checking && <Muted testID="share-public-checking">{t('sharing.public.checking')}</Muted>}
            {check && check.file === pub.file && !checking && <CheckResult check={check.result} />}
            <Strong>{t('sharing.public.other')}</Strong>
            <Button kind="secondary" label={t('sharing.public.umap')} onPress={() => void Linking.openURL(umapUrl(pub.file, { lang: locale }))} testID="share-umap" />
            <Text selectable style={{ color: c.textMuted, fontSize: 12 }} maxFontSizeMultiplier={1.6} testID="share-umap-url" numberOfLines={2}>
              {umapUrl(pub.file, { lang: locale })}
            </Text>
            <Muted>{t('sharing.public.umapHelp')}</Muted>
            <Muted testID="share-umap-manual">{t('sharing.public.umapManual')}</Muted>
          </Card>
          <Card testID="share-public-follow">
            <Strong>{t('sharing.public.appLink')}</Strong>
            <LinkActions link={buildListLink(pub.fragment)} message={shareMessage(t('sharing.public.sentence', { name: list.name }), buildListLink(pub.fragment))} testID="share-public-link" />
          </Card>
        </Section>
      )}

      {(link || (list.visibility === 'public' && pub)) && (
        <Section title={t('sharing.details.title')}>
          <ToggleRow
            label={t('sharing.details.tagNames')}
            help={t('sharing.details.tagNamesHelp')}
            value={ctl!.publicTagNames()}
            disabled={!connected || busy !== null}
            onChange={(on) => void run('public', () => ctl!.setPublicTagNames(on))}
            testID="share-tag-names"
          />
          {list.visibility === 'public' && pub && (
            <ToggleRow
              label={t('sharing.details.showName')}
              help={t('sharing.details.showNameHelp')}
              value={ctl!.publicAuthorShown(list.id)}
              disabled={!connected || busy !== null}
              onChange={(on) => void run('public', () => ctl!.setPublicAuthorShown(list.id, on))}
              testID="share-show-name"
            />
          )}
        </Section>
      )}

      <Section title={t('sharing.friends.title')}>
        <Muted>{t('sharing.friends.lead')}</Muted>
        {friends.length === 0 ? (
          <>
            <Muted testID="share-no-friends">{t('sharing.friends.none')}</Muted>
            <Button kind="secondary" label={t('sharing.friends.invite')} onPress={() => router.push('/invite')} testID="share-invite" />
          </>
        ) : (
          friends.map((f) => (
            <ToggleRow
              key={f.owner}
              label={f.name || t('card.aFriend')}
              help={f.share === true ? t('sharing.friends.seesAll') : undefined}
              value={viewers.has(f.owner)}
              disabled={!connected}
              onChange={(on) => void ctl?.setListAccess(list.id, f.owner, on)}
              testID={`share-friend-${f.owner}`}
            />
          ))
        )}
      </Section>
    </StorageScreen>
  );
}

/**
 * "Public page" (the first way to show a public list): the web app's read-only page of the public
 * file, `https://<app>/v#<file>` (app/v.tsx), with its QR code, share / copy and "Open the page".
 */
function PublicPageCard({ file, name }: { file: string; name: string }) {
  const { t } = useI18n();
  const page = buildViewerLink(file, linkOrigin());
  return (
    <Card testID="share-public-page">
      <Strong>{t('sharing.public.page')}</Strong>
      <Muted>{t('sharing.public.pageLead')}</Muted>
      {linkOriginIsPlaceholder() && (
        <Banner tone="warning" testID="share-public-page-placeholder">
          {t('linkOrigin.placeholderWarning')}
        </Banner>
      )}
      <QrCode value={page} testID="share-public-page-qr" label={t('sharing.public.pageQrLabel')} />
      <LinkActions link={page} message={shareMessage(t('sharing.public.pageSentence', { name }), page)} testID="share-public-page" />
      <Button
        kind="secondary"
        label={t('sharing.public.pageOpen')}
        onPress={() => {
          if (Platform.OS === 'web') globalThis.open?.(page, '_blank', 'noopener');
          else void Linking.openURL(page);
        }}
        testID="share-public-page-open"
      />
      <Muted>{t('sharing.public.pageCors')}</Muted>
    </Card>
  );
}

/** What "Check the file" found: can strangers, uMap's server and other websites read the public file? */
function CheckResult({ check }: { check: PublicFileCheck }) {
  const c = useUiColors();
  const { t } = useI18n();
  const f = check.file;
  const web = Platform.OS === 'web';
  const lines: { key: string; text: string }[] = [];
  const ok = f.kind === 'ok' && check.umap;
  if (f.kind === 'ok') {
    lines.push({ key: 'ok', text: t('sharing.public.checkOk', { count: f.places }) });
    lines.push(check.umap ? { key: 'umap-ok', text: t('sharing.public.checkUmapOk') } : { key: 'umap-no', text: t('sharing.public.checkUmapNo') });
    if (check.anyOrigin === true) lines.push({ key: 'cors-yes', text: t('sharing.public.checkCorsYes') });
    else if (check.anyOrigin === false) lines.push({ key: 'cors-no', text: t('sharing.public.checkCorsNo') });
    else lines.push({ key: 'cors-unknown', text: t('sharing.public.checkCorsUnknown') });
    if (check.umap) lines.push({ key: 'umap-import', text: t('sharing.public.checkUmapImport') });
  } else if (f.kind === 'auth') lines.push({ key: 'auth', text: t('sharing.public.checkAuth', { status: f.status }) });
  else if (f.kind === 'missing') lines.push({ key: 'missing', text: t('sharing.public.checkMissing') });
  else if (f.kind === 'notGeojson') lines.push({ key: 'not-geojson', text: t('sharing.public.checkNotGeojson') });
  else if (f.kind === 'http') lines.push({ key: 'http', text: t('sharing.public.checkHttp', { status: f.status }) });
  else lines.push({ key: 'unreachable', text: t(web ? 'sharing.public.checkUnreachableWeb' : 'sharing.public.checkUnreachable') });
  const needsGuide = !ok || check.anyOrigin !== true;
  return (
    <View style={{ gap: 6 }} testID="share-public-check-result">
      <Banner tone={ok ? 'info' : 'warning'} testID={`share-public-check-${f.kind}`}>
        {lines[0]!.text}
      </Banner>
      {lines.slice(1).map((l) => (
        <Muted key={l.key} testID={`share-public-check-${l.key}`}>
          {l.text}
        </Muted>
      ))}
      {needsGuide && (
        <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(PUBLIC_LISTS_GUIDE_URL)} testID="share-public-check-guide">
          <Text style={{ color: c.accent, fontSize: 14, textDecorationLine: 'underline' }} maxFontSizeMultiplier={2}>
            {t('sharing.public.checkGuide')}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

export default function ShareListRoute() {
  return (
    <DataGate>
      <ShareListScreen />
    </DataGate>
  );
}
