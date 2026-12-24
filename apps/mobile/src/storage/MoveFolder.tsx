/**
 * Settings › Storage › « Déplacer ou renommer le dossier » (a Nextcloud folder written with an app
 * password): a WebDAV MOVE of my TrianguLair folder in my Nextcloud files (nothing copied, its public
 * link and drops follow it, the certified read address stays valid), then the settings take its
 * new address. My other devices find it again by its file id (storage/nextcloudFolder.ts).
 */
import { useState } from 'react';
import { View } from 'react-native';

import { Banner, Button } from '../components/ui';
import { useI18n } from '../i18n';
import { Field, Muted, Section } from './components';
import { folderPathOf, moveNextcloudFolder, MoveError } from './nextcloudFolder';
import { useStorage } from './StorageProvider';

export function MoveFolderSection() {
  const { t } = useI18n();
  const storage = useStorage();
  const cur = storage.state.current;
  const path = cur?.kind === 'webdav' && cur.flavor === 'nextcloud' && !cur.nextcloud?.session ? folderPathOf(cur) : null;
  const [value, setValue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  if (!path) return null;
  const typed = value ?? path;
  const move = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const next = await moveNextcloudFolder(cur, typed);
      await storage.updateCurrent(next);
      setValue(null);
      setMsg({ text: t('storage.moveFolder.done', { folder: folderPathOf(next) ?? typed }), ok: true });
    } catch (e) {
      const p = e instanceof MoveError ? e.problem : 'failed';
      setMsg({ text: t(`storage.moveFolder.${p}`, { status: e instanceof MoveError ? (e.status ?? '') : '' }), ok: false });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title={t('storage.moveFolder.title')}>
      <View style={{ gap: 8 }} testID="storage-move-folder">
        <Muted>{t('storage.moveFolder.help')}</Muted>
        <Field label={t('storage.moveFolder.field')} value={typed} onChange={setValue} testID="storage-move-folder-path" />
        <View style={{ alignSelf: 'flex-start' }}>
          <Button label={t('storage.moveFolder.button')} onPress={() => void move()} disabled={busy || typed.trim() === path} testID="storage-move-folder-go" />
        </View>
        {msg &&
          (msg.ok ? (
            <Banner testID="storage-move-folder-done">{msg.text}</Banner>
          ) : (
            <Banner tone="warning" testID="storage-move-folder-error">
              {msg.text}
            </Banner>
          ))}
      </View>
    </Section>
  );
}
