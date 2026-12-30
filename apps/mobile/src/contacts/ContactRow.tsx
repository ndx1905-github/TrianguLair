/**
 * One friend as a row (name, verified badge, state in plain words: "Friend — you see their
 * places…"), "Last edit: Dec 24" under the name (FriendLastUpdate); a tap opens their details. On the friends screen and in Friends & lists.
 */
import { Pressable, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { useContacts } from './ContactsProvider';
import { FriendLastUpdate } from './FriendLastUpdate';
import { friendStatus } from './model';
import type { ContactView } from './service';
import { Strong, TrustBadge, shortKey } from './ui';

function summary(t: (k: string, p?: Record<string, string | number>) => string, c: ContactView, iPublish: boolean): string {
  const s = t(`friend.status.${friendStatus(c, iPublish)}`);
  // A restriction set in the friend's details ("only some lists") stays visible.
  return c.share.kind === 'lists' ? `${s} · ${t('contacts.summary.they.lists', { count: c.share.lists.length })}` : s;
}

export function ContactRow({ c }: { c: ContactView }) {
  const { t } = useI18n();
  const ui = useUiColors();
  const router = useRouter();
  // Without a storage of mine, nothing of mine reaches them yet (even with « they see my places » on).
  const iPublish = useContacts()?.canInvite() ?? true;
  const name = c.name || shortKey(c.owner);
  return (
    <Pressable
      onPress={() => router.push(`/contacts/${encodeURIComponent(c.owner)}` as Href)}
      style={({ pressed }) => [{ borderWidth: 1, borderRadius: 14, padding: 14, gap: 6, borderColor: ui.border, backgroundColor: ui.surface, opacity: pressed ? 0.85 : 1 }]}
      accessibilityRole="button"
      accessibilityLabel={name}
      testID={`contact-${c.owner.slice(8, 16)}`}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <Strong>{name}</Strong>
        <TrustBadge verified={c.verified} checkable={c.checkable} viaLink={c.viaLink} />
      </View>
      <FriendLastUpdate owner={c.owner} testID={`contact-${c.owner.slice(8, 16)}-update`} />
      <Text style={{ color: ui.textMuted, fontSize: 14 }} maxFontSizeMultiplier={2} testID={`contact-${c.owner.slice(8, 16)}-status`}>
        {summary(t, c, iPublish)}
      </Text>
    </Pressable>
  );
}
