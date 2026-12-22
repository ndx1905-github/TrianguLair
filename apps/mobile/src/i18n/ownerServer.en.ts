import type { Messages } from './core';

/** "Share my Ollama with my friends" (translation/ownerServer.ts, translation/OwnerServerShare.tsx). */
export const ownerServerEn: Messages = {
  'translation.ownerServer.via': 'Translated by {name}’s server',
  'translation.ownerServer.translating': 'Asking {name}’s server…',
  'translation.ownerServer.unauthorized': '{name}’s server no longer accepts this key: it comes with their next update.',
  'translation.ownerServer.off': '{name} no longer shares their translation server.',
  'translation.ownerServer.tooLong': 'This comment is too long for {name}’s server.',
  'translation.ownerServer.limit': '{name}’s server has translated enough for today.',
  'translation.ownerServer.unavailable': '{name}’s server cannot translate right now.',
  'translation.ownerServer.timeout': '{name}’s server took too long to answer.',
  'translation.ownerServer.unreachable': '{name}’s server cannot be reached.',
  'translation.ownerServer.http': '{name}’s server answered with an error.',
  'translation.ownerServer.empty': '{name}’s server gave an empty answer.',
  'translation.share.title': 'Share my Ollama with my friends to translate my comments',
  'translation.share.help': 'My friends’ apps translate the comments I write with the Ollama server of my Nextcloud, which calls it for them (Ollama stays private). Set its address, model and limits in Nextcloud › Settings › TrianguLair.',
  'translation.share.notReady': 'First set the Ollama address and model, and turn sharing on, in Nextcloud › Settings › TrianguLair.',
  'translation.share.on': 'Share with my friends',
  'translation.share.active': 'Shared: my friends get the key with my next update.',
  'translation.share.revokedOnServer': 'The key was revoked on my Nextcloud: make a new one.',
  'translation.share.newKey': 'Make a new key',
  'translation.share.newKeyHint': 'The old key stops working at once.',
  'translation.share.failed': 'My Nextcloud did not answer. Try again.',
};
