/**
 * « Me prévenir de ses nouveautés » on a friend's page, and the default for all friends in
 * Settings › What's new (notify/friendNotify.ts). Off by default. Offered only for a friend I share
 * with (« Disponible quand vous partagez avec cet ami ») and with a Nextcloud storage
 * (« Disponible avec un stockage Nextcloud »). A change is applied at the next sync pass, started
 * right away.
 */
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { onAccountSettingsChanged } from '../data/accountSettings';
import { getSetting, setSetting } from '../data/deviceSettings';
import { ToggleRow } from '../firstLaunch/ToggleRow';
import { useI18n } from '../i18n';
import { Muted } from '../storage/components';
import { useStorage } from '../storage/StorageProvider';
import { useSync } from '../sync/SyncProvider';
import { NOTIFY_FRIENDS_SETTING, choicesJson, notifyBlock, parseChoices, storageTakesPings, wanted, type NotifyChoices } from './friendNotify';

function useChoices(): [NotifyChoices, (next: NotifyChoices) => void] {
  const read = () => parseChoices(getSetting(NOTIFY_FRIENDS_SETTING));
  const [c, setC] = useState(read);
  useEffect(() => onAccountSettingsChanged(() => setC(read())), []);
  const sync = useSync();
  return [
    c,
    (next) => {
      setSetting(NOTIFY_FRIENDS_SETTING, choicesJson(next));
      setC(next);
      void sync.refresh().catch(() => undefined);
    },
  ];
}

export function FriendNotifySwitch({ owner, shared }: { owner: string; shared: boolean }) {
  const { t } = useI18n();
  const cfg = useStorage().state.current;
  const [choices, setChoices] = useChoices();
  const block = notifyBlock(cfg, { share: shared });
  return (
    <View style={{ gap: 4 }}>
      <ToggleRow
        label={t('notify.friend')}
        help={block === 'notShared' ? t('notify.friendNotShared') : block === 'needsNextcloud' ? t('notify.friendNeedsNextcloud') : t('notify.friendHelp')}
        value={!block && wanted(choices, owner)}
        onChange={(on) => setChoices({ ...choices, on: { ...choices.on, [owner]: on } })}
        disabled={!!block}
        testID="contact-notify"
      />
    </View>
  );
}

export function FriendsNotifyDefault() {
  const { t } = useI18n();
  const cfg = useStorage().state.current;
  const [choices, setChoices] = useChoices();
  if (!storageTakesPings(cfg)) return <Muted testID="notify-friends-unavailable">{t('notify.friendsNeedsNextcloud')}</Muted>;
  return (
    <ToggleRow
      label={t('notify.friendsDefault')}
      help={t('notify.friendsDefaultHelp')}
      value={choices.default}
      onChange={(on) => setChoices({ ...choices, default: on })}
      testID="notify-friends-default"
    />
  );
}
