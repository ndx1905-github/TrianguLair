import type { Messages } from './core';

/** « Partager mon Ollama avec mes amis » (translation/ownerServer.ts, translation/OwnerServerShare.tsx). */
export const ownerServerFr: Messages = {
  'translation.ownerServer.via': 'Traduit par le serveur de {name}',
  'translation.ownerServer.translating': 'Demande au serveur de {name}…',
  'translation.ownerServer.unauthorized': 'Le serveur de {name} n’accepte plus cette clé : la nouvelle arrive avec sa prochaine mise à jour.',
  'translation.ownerServer.off': '{name} ne partage plus son serveur de traduction.',
  'translation.ownerServer.tooLong': 'Ce commentaire est trop long pour le serveur de {name}.',
  'translation.ownerServer.limit': 'Le serveur de {name} a assez traduit pour aujourd’hui.',
  'translation.ownerServer.unavailable': 'Le serveur de {name} ne peut pas traduire pour l’instant.',
  'translation.ownerServer.timeout': 'Le serveur de {name} a mis trop de temps à répondre.',
  'translation.ownerServer.unreachable': 'Le serveur de {name} est injoignable.',
  'translation.ownerServer.http': 'Le serveur de {name} a répondu par une erreur.',
  'translation.ownerServer.empty': 'Le serveur de {name} a donné une réponse vide.',
  'translation.share.title': 'Partager mon Ollama avec mes amis pour traduire mes commentaires',
  'translation.share.help': 'Les applications de mes amis traduisent les commentaires que j’écris avec le serveur Ollama de mon Nextcloud, qui l’appelle pour eux (Ollama reste privé). Son adresse, son modèle et ses limites se règlent dans Nextcloud › Paramètres › TrianguLair.',
  'translation.share.notReady': 'Indiquez d’abord l’adresse et le modèle d’Ollama, et activez le partage, dans Nextcloud › Paramètres › TrianguLair.',
  'translation.share.on': 'Partager avec mes amis',
  'translation.share.active': 'Partagé : mes amis reçoivent la clé avec ma prochaine mise à jour.',
  'translation.share.revokedOnServer': 'La clé a été révoquée sur mon Nextcloud : créez-en une nouvelle.',
  'translation.share.newKey': 'Créer une nouvelle clé',
  'translation.share.newKeyHint': 'L’ancienne clé cesse aussitôt de fonctionner.',
  'translation.share.failed': 'Mon Nextcloud n’a pas répondu. Réessayez.',
};
