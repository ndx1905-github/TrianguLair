import type { Messages } from './core';

/** « Ouvrir un lien » : un seul champ pour tous les liens TrianguLair (app/open.tsx, links/). */
export const linksFr: Messages = {
  'open.title': 'Ouvrir un lien',
  'open.received': 'J’ai reçu un lien',
  'open.paste': 'Collez le lien',
  'open.lead': 'Collez n’importe quel lien qu’on vous a envoyé, ou le message entier : l’app reconnaît ce que c’est et vous emmène au bon endroit.',
  'open.label': 'Lien ou message',
  'open.go': 'Ouvrir',
  'open.kindsTitle': 'Que puis-je ouvrir ici ?',
  'open.kindHelp.invitation': 'Une invitation d’un ami : voyez ses lieux, puis renvoyez votre réponse.',
  'open.kindHelp.return': 'La réponse d’un ami à votre invitation : acceptez-la, et vous êtes amis.',
  'open.kindHelp.list': 'Une liste partagée : prévisualisez-la, puis suivez-la.',
  'open.kindHelp.device': 'Un lien de votre autre appareil, pour ajouter un appareil.',
  'open.kindHelp.viewer': 'Une page publique de listes, ou l’adresse d’un fichier de listes publiques (….geojson).',
  'open.private': 'La partie secrète d’un lien (après « # ») ne quitte jamais cet appareil : elle n’est envoyée à aucun serveur.',

  'open.kind.invitation': 'une invitation',
  'open.kind.return': 'la réponse d’un ami',
  'open.kind.list': 'une liste',
  'open.kind.device': 'un lien pour ajouter un appareil',
  'open.kind.device-request': 'la réponse de votre nouvel appareil',
  'open.kind.device-offer': 'le code de votre nouvel appareil',
  'open.kind.device-reply': 'le code de votre autre appareil',
  'open.kind.viewer': 'une page publique',
  'open.kind.public-file': 'un fichier de listes publiques',
  'open.kind.community': 'une carte communautaire',

  'open.clipboard.found': 'Votre presse-papiers contient {kind}.',
  'open.clipboard.open': 'Ouvrir le lien du presse-papiers',
  'open.clipboard.ignore': 'Pas maintenant',
  'open.clipboard.paste': 'Coller depuis le presse-papiers',
  'open.clipboard.empty': 'Le presse-papiers est vide, ou ce navigateur n’a pas permis de le lire. Collez plutôt le lien dans le champ.',

  'open.notice.no-link': 'Aucun lien TrianguLair dans ce texte. Un lien TrianguLair commence par https:// et contient un « # » suivi d’un long code (par exemple https://…/i#…). Collez le message entier reçu ; si le lien a été coupé à la copie, demandez-le à nouveau.',
  'open.notice.device-here': 'Ce lien ajoute un nouvel appareil à votre compte. Ouvrez-le sur le nouvel appareil (celui où TrianguLair n’est pas encore configuré) : « J’ai déjà TrianguLair sur un autre appareil » › Lien et code de 6 mots. Cet appareil a déjà votre compte.',
  'open.notice.device-request-lost': 'C’est la réponse de votre nouvel appareil. Collez-la sur l’écran « Ajouter un appareil » qui a créé le lien, tant qu’il est ouvert. Si vous l’avez fermé, recommencez depuis Ajouter un appareil.',
  'open.notice.device-request-sent': 'La réponse de votre nouvel appareil a été transmise à l’écran « Ajouter un appareil » ouvert dans votre autre onglet ou fenêtre. Retournez-y pour terminer : vérifiez le numéro et approuvez.',
  'open.notice.device-offer-here': 'C’est le code d’un nouvel appareil. Scannez-le ou collez-le sur l’appareil qui a déjà votre compte : Réglages › Appareils › Ajouter un appareil.',
  'open.notice.device-reply': 'C’est le code affiché par votre autre appareil pendant l’ajout de celui-ci. Scannez-le ou collez-le sur l’écran du nouvel appareil « J’ai déjà TrianguLair sur un autre appareil » › QR code.',
  'open.notice.setup-first': 'C’est {kind}. Configurez d’abord TrianguLair sur cet appareil, puis rouvrez le lien.',
  'open.notice.setUp': 'Configurer TrianguLair',
  'open.notice.not-ready': 'L’app est encore en train de s’ouvrir. Réessayez dans un instant.',

  'steps.a11y': 'Étape {current} sur {count}',
};
