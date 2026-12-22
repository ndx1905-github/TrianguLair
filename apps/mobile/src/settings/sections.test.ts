import { describe, expect, it } from 'vitest';

import { en } from '../i18n/en';
import { fr } from '../i18n/fr';
import { SECTION_ICONS, SETTINGS_SECTIONS, isSettingsSection } from './sections';

describe('settings sections', () => {
  it('are seven, each titled and described in both languages', () => {
    expect(SETTINGS_SECTIONS).toHaveLength(7);
    for (const id of SETTINGS_SECTIONS) {
      expect(SECTION_ICONS[id]).toBeTruthy();
      for (const dict of [en, fr]) {
        expect(dict[`settings.section.${id}`]).toBeTruthy();
        expect(dict[`settings.section.${id}Help`]).toBeTruthy();
      }
    }
  });

  it('gives tags their own section, out of Advanced', () => {
    expect(SETTINGS_SECTIONS).toContain('tags');
    expect(SETTINGS_SECTIONS.indexOf('tags')).toBeLessThan(SETTINGS_SECTIONS.indexOf('advanced'));
  });

  it('recognizes section ids only', () => {
    expect(isSettingsSection('storage')).toBe(true);
    expect(isSettingsSection('nope')).toBe(false);
    expect(isSettingsSection(undefined)).toBe(false);
  });

  it('names the recovery kit one way in French', () => {
    const texts = Object.values(fr).flatMap((m) => (typeof m === 'string' ? [m] : Object.values(m)));
    expect(texts.filter((x) => /kit de secours/i.test(x))).toEqual([]);
  });
});
