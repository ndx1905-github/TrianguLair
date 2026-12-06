import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { MAX_CUSTOM_NAME, cleanCustomName } from '@triangulair/data';

import { useUiColors } from '../hooks/useUiColors';
import { useI18n } from '../i18n';
import { Button, SectionTitle } from './ui';

interface Props {
  /** The place's own name (OpenStreetMap's, or my manual point's). */
  placeName: string;
  /** My name for an OpenStreetMap place (null: none). */
  customName: string | null;
  /** Linked to OpenStreetMap: my name is an override, OSM's stays. Else the point itself is renamed. */
  osm: boolean;
  /** A new name (null for an OSM place: back to its OSM name). Called when the field is left. */
  onCommit: (name: string | null) => void;
}

/**
 * The name of my place, in the card's manage mode. A place linked to OpenStreetMap keeps its OSM
 * name and shows mine instead everywhere I see it (map, list, search, lists, export) and to my
 * friends; "Use the OpenStreetMap name" removes mine. My own point is renamed itself.
 */
export function NameField({ placeName, customName, osm, onCommit }: Props) {
  const c = useUiColors();
  const { t } = useI18n();
  const shown = customName ?? placeName;
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);

  const commit = () => {
    const name = cleanCustomName(text);
    if (osm) {
      const next = !name || name === placeName ? null : name;
      if (next !== customName) onCommit(next);
      if (!name) setText(placeName);
    } else if (name && name !== placeName) {
      onCommit(name);
    } else if (!name) {
      setText(placeName);
    }
  };

  return (
    <View style={{ marginTop: 14 }} testID="name-field">
      <SectionTitle>{t('name.title')}</SectionTitle>
      <TextInput
        value={text}
        onChangeText={setText}
        onBlur={commit}
        onSubmitEditing={commit}
        returnKeyType="done"
        maxLength={MAX_CUSTOM_NAME}
        placeholder={placeName}
        placeholderTextColor={c.textMuted}
        style={[styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.surfaceAlt }]}
        accessibilityLabel={t('name.a11y')}
        maxFontSizeMultiplier={2}
        testID="name-input"
      />
      {osm && (
        <Text style={[styles.help, { color: c.textMuted }]} maxFontSizeMultiplier={2} testID="name-osm">
          {customName ? t('name.osmName', { name: placeName }) : t('name.osmHelp')}
        </Text>
      )}
      {osm && customName && (
        <View style={{ marginTop: 6, alignItems: 'flex-start' }}>
          <Button
            kind="secondary"
            label={t('name.useOsm')}
            onPress={() => {
              setText(placeName);
              onCommit(null);
            }}
            testID="name-reset"
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, minHeight: 44 },
  help: { fontSize: 13, marginTop: 6 },
});
