/**
 * The settings home (UX audit, F): seven sections on one screen, each opening its page at
 * /settings/<id>. Every former setting is still there, moved into one of them. Pure, unit-tested.
 */
export const SETTINGS_SECTIONS = ['account', 'storage', 'sharing', 'display', 'tags', 'translation', 'advanced'] as const;
export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number];

export const SECTION_ICONS: Record<SettingsSectionId, string> = {
  account: '☺',
  storage: '☁',
  sharing: '⇄',
  display: '◐',
  tags: '#',
  translation: '⟷',
  advanced: '⚙',
};

export function isSettingsSection(v: unknown): v is SettingsSectionId {
  return typeof v === 'string' && (SETTINGS_SECTIONS as readonly string[]).includes(v);
}
