/**
 * "Account requests (N)" on the hosting screen, for administrators (hosted/requests.ts): visitors of
 * public pages served by this Nextcloud ask for a space, under a pseudonym, sealed to this device's
 * requests key. "Accept" makes a single-use hosted invitation (in my files, as "Invite someone")
 * sealed to the visitor, whose page continues into it by itself; "Refuse". The key is registered
 * the first time an administrator opens this screen with hosting allowed (its secret stays in this
 * device's secret store); requests sealed to another device's key show as such ("Receive them here"
 * registers a new key: those can then only be refused).
 *
 * A request made on the public page of a community map names that map (inside the sealed request).
 * When I am its creator or a moderator, the card has "Also accept as contributor of the map {name}",
 * checked by default: accepting then also gives an admission ticket (@triangulair/sync service.ts
 * `issueTicket`), sealed into the answer; the new account's join request comes back with it and is
 * admitted without a second question.
 */
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { Banner, Button } from '../components/ui';
import { Card, Strong } from '../contacts/ui';
import { ToggleRow } from '../firstLaunch/ToggleRow';
import { useMaybeSync } from '../sync/SyncProvider';
import { useI18n } from '../i18n';
import { useIdentity } from '../identity/IdentityProvider';
import { Muted, Section } from '../storage/components';
import { acceptAccountRequest, listAccountRequests, refuseAccountRequest, registerRequestsKey, type OpenedRequest, type RequestsView } from './requests';

const SECRET = 'hosting-requests-key' as const;

export function AccountRequests({ api, token, enabled, onChange }: { api: string; token: string; enabled: boolean; onChange: () => void }) {
  const { t, locale } = useI18n();
  const { secrets } = useIdentity();
  const [view, setView] = useState<RequestsView | null>(null);
  const [error, setError] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Requests whose "also as contributor" was unchecked.
  const [notAlso, setNotAlso] = useState<ReadonlySet<string>>(new Set());
  const ctl = useMaybeSync()?.controller() ?? null;
  /** The map a request came from, when I am its creator or a moderator (its name), else null. */
  const mapOf = (r: OpenedRequest): { id: string; name: string } | null => {
    const id = r.request?.map;
    const svc = ctl?.communityService();
    const l = id ? svc?.local(id) : null;
    if (!id || !svc || !l) return null;
    try {
      const s = svc.view(id);
      const role = svc.roleIn(s, l);
      return role === 'creator' || role === 'moderator' ? { id, name: s.name || l.name } : null;
    } catch {
      return null;
    }
  };

  const load = useCallback(async () => {
    if (!enabled) return;
    try {
      let secret = (await secrets?.get(SECRET).catch(() => null)) ?? null;
      let v = await listAccountRequests(api, token, secret);
      if (v && !v.registered && secrets) {
        // First time with hosting allowed: requests are sealed to this device from now on.
        secret = await registerRequestsKey(api, token);
        await secrets.set(SECRET, secret);
        v = await listAccountRequests(api, token, secret);
      }
      setView(v);
      setError(false);
    } catch {
      setError(true);
    }
  }, [api, token, enabled, secrets]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!enabled || !view) return error ? <Banner tone="warning">{t('hosting.error')}</Banner> : null;

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await fn();
      setNotice(done);
      onChange();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
      void load();
    }
  };
  const receiveHere = () =>
    run(async () => {
      const secret = await registerRequestsKey(api, token);
      await secrets?.set(SECRET, secret);
    }, t('hosting.requests.here'));
  const date = (s: number) => new Date(s * 1000).toLocaleDateString(locale);

  return (
    <Section title={t('hosting.requests.title', { count: view.requests.length })}>
      <View testID="hosting-requests">
        <Muted>{t('hosting.requests.lead')}</Muted>
        {!view.mine && (
          <Card testID="hosting-requests-elsewhere">
            <Muted>{t('hosting.requests.elsewhere')}</Muted>
            <Button kind="secondary" label={t('hosting.requests.receiveHere')} disabled={busy} onPress={() => void receiveHere()} testID="hosting-requests-here" />
          </Card>
        )}
        {error && <Banner tone="warning">{t('hosting.error')}</Banner>}
        {notice && <Banner testID="hosting-requests-notice">{notice}</Banner>}
        {view.requests.length === 0 ? (
          <Muted testID="hosting-requests-none">{t('hosting.requests.none')}</Muted>
        ) : (
          view.requests.map((r: OpenedRequest) => {
            const map = mapOf(r);
            const also = !!map && !notAlso.has(r.id);
            const accept = async () => {
              const req = r as OpenedRequest & { request: NonNullable<OpenedRequest['request']> };
              const ticket = also && map ? ctl!.communityEdit((svc) => svc.issueTicket(map.id, req.request.pseudo)) : undefined;
              await acceptAccountRequest(api, token, req, undefined, ticket);
            };
            return (
            <Card key={r.id} testID={`hosting-request-${r.request?.pseudo ?? r.id}`}>
              <Strong>{r.request ? r.request.pseudo : t('hosting.requests.sealedElsewhere')}</Strong>
              <Muted>{t('hosting.requests.sent', { date: date(r.createdAt) })}</Muted>
              {r.request?.message ? <Muted testID="hosting-request-message">{r.request.message}</Muted> : null}
              {map && (
                <ToggleRow
                  label={t('hosting.requests.alsoMap', { name: map.name })}
                  value={also}
                  onChange={(v) => setNotAlso((cur) => {
                    const next = new Set(cur);
                    if (v) next.delete(r.id);
                    else next.add(r.id);
                    return next;
                  })}
                  testID="hosting-request-also-map"
                />
              )}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {r.request && (
                  <Button
                    label={t('hosting.requests.accept')}
                    disabled={busy}
                    onPress={() => void run(accept, t('hosting.requests.accepted', { name: r.request!.pseudo }))}
                    testID="hosting-request-accept"
                  />
                )}
                <Button kind="secondary" label={t('hosting.requests.refuse')} disabled={busy} onPress={() => void run(() => refuseAccountRequest(api, token, r.id), t('hosting.requests.refused'))} testID="hosting-request-refuse" />
              </View>
            </Card>
            );
          })
        )}
        <Button kind="secondary" label={t('hosting.requests.refresh')} disabled={busy} onPress={() => void load()} testID="hosting-requests-refresh" />
      </View>
    </Section>
  );
}
