/**
 * "Sam wants to be your friend — Accept / Refuse" (spec "Adding a friend", answers from afar): on the
 * map and in What's new, until I answer. It cannot be dismissed without answering; it survives
 * reloads and is the same on all my devices, because it is read from my vault (the invitation's
 * answers, and my refusals: contacts/service.ts `friendRequests`). Answering on one device clears
 * the others at their next sync. Several requests: the oldest first, with how many follow.
 */
import { useState } from 'react';
import { ActivityIndicator, View, type StyleProp, type ViewStyle } from 'react-native';

import { Banner, Button } from '../components/ui';
import { useI18n } from '../i18n';
import { useContacts } from './ContactsProvider';
import { linkProblemOf, type LinkProblem } from './problems';
import type { FriendRequest } from './service';
import { ProblemBanner } from './ui';

export function FriendRequestRow({ r, more = 0, testID = 'friend-request' }: { r: FriendRequest; more?: number; testID?: string }) {
  const { t } = useI18n();
  const svc = useContacts();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<LinkProblem | null>(null);
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await fn();
    } catch (e) {
      setProblem(linkProblemOf(e));
    } finally {
      setBusy(false);
    }
  };
  if (!svc) return null;
  return (
    <View style={{ gap: 6 }} testID={testID}>
      <Banner tone="info" testID={`${testID}-text`}>
        {r.name ? t('freq.wants', { name: r.name }) : t('freq.wantsSomeone')}
        {more > 0 ? ` ${t('freq.more', { count: more })}` : ''}
      </Banner>
      {problem && <ProblemBanner problem={problem} testID={`${testID}-problem`} />}
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        {busy ? (
          <ActivityIndicator />
        ) : (
          <>
            <Button label={t('freq.accept')} onPress={() => void act(() => svc.acceptRequest(r.invitationId, r.owner))} testID={`${testID}-accept`} />
            <Button kind="secondary" label={t('freq.refuse')} onPress={() => void act(() => svc.refuseRequest(r.invitationId, r.owner))} testID={`${testID}-refuse`} />
          </>
        )}
      </View>
    </View>
  );
}

/** The banner at the top of the map: the oldest pending request (null when there is none). */
export function FriendRequestBanner({ style }: { style?: StyleProp<ViewStyle> }) {
  const svc = useContacts();
  const all = svc?.friendRequests() ?? [];
  if (!all.length) return null;
  return (
    <View style={style}>
      <FriendRequestRow r={all[0]!} more={all.length - 1} testID="friend-request" />
    </View>
  );
}
