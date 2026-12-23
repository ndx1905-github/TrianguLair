/**
 * "Invite someone on my server" (the Nextcloud app, logged in; src/hosted/api.ts): an invitation
 * link and its QR code for someone without storage (single use, 7 days), my open invitations, and
 * the guests I host: their label, the space they use (their files are end-to-end encrypted: I see
 * sizes only), their last activity, their quota, and "Delete their space". Administrators also see
 * the account requests of visitors of this server's public pages (hosted/AccountRequests.tsx).
 */
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { Banner, Button } from '../components/ui';
import { Card, LinkActions, QrCode, Strong } from '../contacts/ui';
import { useI18n } from '../i18n';
import { createInvite, deleteInvite, hostingOverview, MB, revokeGuest, setGuestQuota, type CreatedInvite, type HostedGuest, type HostingOverview } from '../hosted/api';
import { useNextcloud } from '../nextcloud/state';
import { AccountRequests } from '../hosted/AccountRequests';
import { Field, formatBytes, Muted, Section, StorageScreen } from '../storage/components';

function GuestRow({ g, api, token, maxQuota, onChange }: { g: HostedGuest; api: string; token: string; maxQuota: number; onChange: () => void }) {
  const { t, locale } = useI18n();
  const [quota, setQuota] = useState(String(Math.round(g.quota / MB)));
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const date = (s: number) => new Date(s * 1000).toLocaleDateString(locale);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(false);
    try {
      await fn();
      onChange();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };
  const mb = Number.parseInt(quota, 10);
  return (
    <Card testID={`hosting-guest-${g.id}`}>
      <Strong>{g.label || t('hosting.guest.noLabel')}</Strong>
      <Muted>{t('hosting.guest.used', { used: formatBytes(g.used, locale), quota: formatBytes(g.quota, locale) })}</Muted>
      <Muted>{g.lastActive ? t('hosting.guest.lastActive', { date: date(g.lastActive) }) : t('hosting.guest.since', { date: date(g.createdAt) })}</Muted>
      <Field label={t('hosting.guest.quota')} value={quota} onChange={setQuota} keyboard="number" help={t('hosting.guest.quotaHelp', { max: Math.round(maxQuota / MB) })} testID={`hosting-quota-${g.id}`} />
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Button kind="secondary" label={t('hosting.guest.saveQuota')} disabled={busy || !(mb > 0)} onPress={() => void run(() => setGuestQuota(api, token, g.id, mb * MB))} testID={`hosting-quota-save-${g.id}`} />
        {!confirm && <Button kind="secondary" label={t('hosting.guest.revoke')} disabled={busy} onPress={() => setConfirm(true)} testID={`hosting-revoke-${g.id}`} />}
      </View>
      {confirm && (
        <View style={{ gap: 8 }}>
          <Banner tone="warning">{t('hosting.guest.revokeConfirm')}</Banner>
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <Button label={t('hosting.guest.revokeYes')} disabled={busy} onPress={() => void run(() => revokeGuest(api, token, g.id))} testID={`hosting-revoke-yes-${g.id}`} />
            <Button kind="secondary" label={t('common.cancel')} onPress={() => setConfirm(false)} />
          </View>
        </View>
      )}
      {error && <Banner tone="warning">{t('hosting.error')}</Banner>}
    </Card>
  );
}

export default function Hosting() {
  const { t, locale } = useI18n();
  const nc = useNextcloud();
  const api = nc.urls?.api ?? null;
  const token = nc.config?.user?.requestToken ?? '';
  const [overview, setOverview] = useState<HostingOverview | null>(null);
  const [error, setError] = useState(false);
  const [label, setLabel] = useState('');
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!api || !token) return;
    hostingOverview(api, token).then(
      (o) => {
        setOverview(o);
        setError(false);
      },
      () => setError(true),
    );
  }, [api, token]);
  useEffect(load, [load]);

  const invite = async () => {
    if (!api) return;
    setBusy(true);
    try {
      setCreated(await createInvite(api, token, label.trim(), 7));
      setLabel('');
      load();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  const date = (s: number) => new Date(s * 1000).toLocaleDateString(locale);
  if (!api || !nc.config?.user) {
    return (
      <StorageScreen title={t('hosting.title')} testID="hosting-screen">
        <Banner tone="warning">{t('hosting.notLoggedIn')}</Banner>
      </StorageScreen>
    );
  }
  return (
    <StorageScreen title={t('hosting.title')} testID="hosting-screen">
      <Muted>{t('hosting.lead')}</Muted>
      {overview && !overview.enabled && <Banner tone="warning" testID="hosting-disabled">{t('hosting.disabled')}</Banner>}
      {error && <Banner tone="warning" testID="hosting-error">{t('hosting.error')}</Banner>}
      {overview?.enabled && (
        <Section title={t('hosting.invite.title')}>
          <Field label={t('hosting.invite.label')} value={label} onChange={setLabel} help={t('hosting.invite.labelHelp')} testID="hosting-label" />
          <View style={{ alignSelf: 'flex-start' }}>
            <Button label={t('hosting.invite.create')} onPress={() => void invite()} disabled={busy} testID="hosting-create" />
          </View>
          {created && (
            <Card testID="hosting-invite">
              <Muted>{t('hosting.invite.ready', { date: date(created.expiresAt) })}</Muted>
              <QrCode value={created.url} label={t('hosting.invite.qrLabel')} testID="hosting-invite-qr" />
              <LinkActions link={created.url} message={t('hosting.invite.message', { link: created.url })} testID="hosting-invite" />
              <Muted>{t('hosting.invite.once')}</Muted>
            </Card>
          )}
          <Muted>{t('hosting.invite.notFriends')}</Muted>
        </Section>
      )}
      {overview?.enabled && <AccountRequests api={api} token={token} enabled={overview.enabled} onChange={load} />}
      {overview && overview.invites.length > 0 && (
        <Section title={t('hosting.invites.title')}>
          {overview.invites.map((i) => (
            <View key={i.id} style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }} testID={`hosting-open-${i.id}`}>
              <Muted>{t('hosting.invites.item', { label: i.label || t('hosting.guest.noLabel'), date: date(i.expiresAt) })}</Muted>
              <Button kind="secondary" label={t('hosting.invites.cancel')} onPress={() => void deleteInvite(api, token, i.id).then(load, () => setError(true))} />
            </View>
          ))}
        </Section>
      )}
      {overview && (
        <Section title={t('hosting.guests.title')}>
          {overview.guests.length === 0 ? <Muted>{t('hosting.guests.none')}</Muted> : overview.guests.map((g) => <GuestRow key={g.id} g={g} api={api} token={token} maxQuota={overview.maxQuota} onChange={load} />)}
          <Muted>{t('hosting.guests.e2e')}</Muted>
        </Section>
      )}
    </StorageScreen>
  );
}
