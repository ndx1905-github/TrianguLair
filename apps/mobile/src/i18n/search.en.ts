import type { Messages } from './core';

/** Fast local search: places around a spot, the map's search, linking a place to OpenStreetMap (English). */
export const searchEn: Messages = {
  'add.onMapSection': 'On the map',
  'add.searchingMore': 'Searching more…',

  'search.openA11y': 'Search my places and the places around here',
  'search.placeholder': 'Search my places and around here',
  'search.close': 'Close the search',
  'search.mine': 'My places',
  'search.around': 'Around here',
  'search.friends': 'Friends’ place',
  'search.minLength': 'Type 3 letters or more to search around here too.',
  'search.none': 'Nothing found. Try another spelling.',
  'search.offline': 'The places around here could not be searched (offline?).',

  'link.offer': 'Link to {name} (OpenStreetMap)',
  'link.explain': 'This place seems to be on OpenStreetMap, {distance} away: linking it brings its opening hours, address and closure checks.',
  'link.confirm': 'Link my place to “{name}” on OpenStreetMap? My tags, comment, status, rating and photos stay; its position becomes the OpenStreetMap one.',
  'link.do': 'Link',
  'link.done': 'Linked to “{name}” (OpenStreetMap).',
};
