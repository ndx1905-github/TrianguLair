/**
 * The map is the only view of my places: no "Map / List" toggle anywhere, /list only redirects to
 * the map, and the former list's tools stay reachable (Settings › Advanced, Friends & lists › My
 * lists). The map's Filters panel only filters what is displayed.
 */
import { describe, expect, it } from 'vitest';

declare global {
  interface ImportMeta {
    glob(pattern: string | string[], options: { query: '?raw'; import: 'default'; eager: true }): Record<string, string>;
  }
}

const SOURCES = import.meta.glob(['../**/*.tsx', '../**/*.ts', '!../**/*.test.ts', '!../**/*.test.tsx'], { query: '?raw', import: 'default', eager: true });
const src = (path: string) => SOURCES[path] ?? '';

describe('map only', () => {
  it('has no list toggle and no list view', () => {
    const offenders = Object.entries(SOURCES)
      .filter(([, code]) => /\bview-(toggle|list|map)\b|\bViewToggle\b|\bPlaceListView\b|\bmapView\b|\bsetMapView\b/.test(code))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
    expect(Object.keys(SOURCES).filter((p) => /places\/PlaceList|nav\/ViewToggle/.test(p))).toEqual([]);
  });

  it('keeps /list as a redirect to the map', () => {
    expect(src('../app/list.tsx')).toMatch(/<Redirect href="\/" \/>/);
  });

  it('keeps the former list tools reachable', () => {
    // The Filters panel only filters: no list, bulk edit or tag management from it.
    expect(src('../places/ShownPlacesActions.tsx')).toBe('');
    expect(src('../components/FilterBar.tsx')).not.toMatch(/router\.push|useRouter|panelActions|onManageTags|fb\.manageTags/);
    expect(src('../app/index.tsx')).not.toMatch(/onManageTags|panelActions/);
    // Bulk edit: Settings › Advanced › "Edit several places", with its own filter.
    expect(src('../app/selection.tsx')).toMatch(/<FilterBar\b[\s\S]*<BulkBar /);
    expect(src('../settings/SettingsSections.tsx')).toMatch(/router\.push\('\/selection'\)[\s\S]*settings-bulk-edit/);
    // A list or community map from filtered places: the list editor's own filter.
    expect(src('../lists/ListEditor.tsx')).toMatch(/<PickWithFilters /);
    expect(src('../lists/PickWithFilters.tsx')).toMatch(/<FilterBar\b/);
    // Settings › Advanced: import and export, spreadsheet, and the import offer with no places.
    const settings = src('../settings/SettingsSections.tsx');
    expect(settings).toMatch(/settings-import/);
    expect(settings).toMatch(/settings-sheet/);
    expect(settings).toMatch(/<EmptyPlacesOffer \/>/);
  });
});
