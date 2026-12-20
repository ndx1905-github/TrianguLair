/**
 * One invitation I sent that is still open, in plain words ("Invitation sent — waiting",
 * "Several people answered — choose"), with "See the answers" when there are some and a cancel
 * button. Shown on "Add a friend" and in the friends list.
 */
import { useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import { Button } from '../components/ui';
import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useContacts } from './ContactsProvider';
import { daysLeft, needsAttention } from './model';
import type { InvitationView } from './service';
import { Card, Strong } from './ui';

export function PendingInvitationRow({ i }: { i: InvitationView }) {
  const { t, locale } = useI18n();
  const c = useUiColors();
  const router = useRouter();
  const svc = useContacts();
  const [busy, setBusy] = useState(false);
  const days = daysLeft(i.expires, Date.now());
  const status =
    i.phase === 'waiting'
      ? t('friend.pending.waiting', { days, count: days })
      : i.phase === 'answered' || i.phase === 'several'
        ? t(`friend.pending.${i.phase}`)
        : t(`inviting.phase.${i.phase}`, { days, count: i.responders });
  const cancel = async () => {
    if (!svc) return;
    setBusy(true);
    try {
      await svc.cancelInvitation(i.id);
    } catch {
      // Withdrawn locally; published at the next sync.
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card testID={`invitation-${i.id}`}>
      <Strong>
        {i.name ||
          t('inviting.unnamed', {
            date: new Date(i.created).toLocaleDateString(locale, {
              month: 'long',
              day: 'numeric',
            }),
          })}
      </Strong>
      <Text
        style={{
          color: needsAttention(i.phase) ? c.warning : c.textMuted,
          fontSize: 14,
          fontWeight: needsAttention(i.phase) ? '700' : '400',
        }}
        maxFontSizeMultiplier={2}
        testID={`invitation-${i.id}-phase`}
      >
        {status}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {i.responders > 0 && <Button label={t('friend.seeAnswers')} onPress={() => router.push(`/invite/answers?id=${encodeURIComponent(i.id)}` as Href)} testID={`invitation-${i.id}-answers`} />}
        {i.phase === 'cancelled' || i.phase === 'expired' ? null : (
          <Button kind="secondary" label={t('inviting.cancel')} onPress={() => void cancel()} disabled={busy} testID={`invitation-${i.id}-cancel`} />
        )}
      </View>
    </Card>
  );
}
