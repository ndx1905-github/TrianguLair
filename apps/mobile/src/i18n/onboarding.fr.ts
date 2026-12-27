import type { Messages } from './core';

/** Textes français du premier lancement après l'audit UX : stockage à la création du compte, accueil Nextcloud, import plus tard, noms d'appareil. */
export const onboardingFr: Messages = {
  'onboarding.storage.title': 'Où garder vos lieux ?',
  'onboarding.storage.lead': 'Dans votre Nextcloud, chiffrés : vos lieux vous suivent sur tous vos appareils, et vos amis lisent ceux que vous partagez. Personne d’autre, pas même le serveur, ne peut les lire.',
  'onboarding.storage.ncTitle': 'Nextcloud',
  'onboarding.storage.ncAddress': 'Adresse de votre Nextcloud',
  'onboarding.storage.connect': 'Se connecter',
  'onboarding.storage.waiting': 'Autorisez l’accès dans la page Nextcloud qui vient de s’ouvrir, puis revenez ici.',
  'onboarding.storage.step.start': 'Connexion à votre Nextcloud…',
  'onboarding.storage.step.link': 'Création du dossier TrianguLair et de son lien en lecture seule pour vos amis…',
  'onboarding.storage.step.test': 'Vérification que tout fonctionne…',
  'onboarding.storage.step.certify': 'Signature de l’adresse avec votre clé…',
  'onboarding.storage.connected': 'Connecté à {host}',
  'onboarding.storage.connectedHelp': 'Vos lieux sont gardés chiffrés dans Fichiers › TrianguLair. Vos amis lisent ce dossier chiffré par un lien en lecture seule.',
  'onboarding.storage.problem.test': 'Votre Nextcloud est connecté, mais la vérification a trouvé un problème :',
  'onboarding.storage.useFolder': 'Utiliser ce dossier',
  'onboarding.storage.later': 'Plus tard (sur cet appareil seulement)',
  'onboarding.storage.other': 'Autre stockage (avancé)',
  'onboarding.storage.otherTitle': 'Autre stockage (avancé)',
  'onboarding.storage.ncManual': 'Nextcloud, réglé à la main',

  'onboarding.nc.title': 'Bienvenue, {name}',
  'onboarding.nc.titleNoName': 'Bienvenue',
  'onboarding.nc.lead': 'Gardez les lieux que vous aimez et partagez-les avec les amis de votre choix. Rien d’autre à régler.',
  'onboarding.nc.storage': 'Vos lieux sont gardés chiffrés dans Fichiers › TrianguLair.',
  'onboarding.nc.keysAdmin': 'Vous pourrez ouvrir TrianguLair depuis tout navigateur connecté à votre Nextcloud (modifiable dans les Réglages).',
  'onboarding.nc.keysUser': 'Ouvrir TrianguLair depuis tout navigateur connecté à mon Nextcloud',

  'onboarding.import.from': 'Importer depuis Mapstr, Google…',
  'emptyOffer.loading': 'Chargement de vos lieux…',
  'emptyOffer.later': 'Plus tard',
  'emptyOffer.laterNote': 'Vous pourrez importer plus tard dans Réglages › Importer.',

  'device.default.browserOn': '{browser} sur {os}',
};
