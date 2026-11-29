import type { Messages } from './core';

/** Recherche locale rapide : lieux autour d’un endroit, recherche de la carte, lier un lieu à OpenStreetMap (français). */
export const searchFr: Messages = {
  'add.onMapSection': 'Sur la carte',
  'add.searchingMore': 'Recherche d’autres lieux…',

  'search.openA11y': 'Rechercher dans mes lieux et les lieux par ici',
  'search.placeholder': 'Mes lieux et les lieux par ici',
  'search.close': 'Fermer la recherche',
  'search.mine': 'Mes lieux',
  'search.around': 'Par ici',
  'search.friends': 'Lieu d’amis',
  'search.minLength': 'Tapez 3 lettres ou plus pour chercher aussi par ici.',
  'search.none': 'Aucun résultat. Essayez une autre orthographe.',
  'search.offline': 'Impossible de chercher les lieux par ici (hors ligne ?).',

  'link.offer': 'Lier à {name} (OpenStreetMap)',
  'link.explain': 'Ce lieu semble être sur OpenStreetMap, à {distance} : le lier apporte ses horaires, son adresse et la détection de fermeture.',
  'link.confirm': 'Lier mon lieu à « {name} » sur OpenStreetMap ? Mes tags, commentaire, statut, note et photos restent ; sa position devient celle d’OpenStreetMap.',
  'link.do': 'Lier',
  'link.done': 'Lié à « {name} » (OpenStreetMap).',
};
