import type { Messages } from './core';

/** English strings of the first launch after the UX audit: storage at account creation, the Nextcloud welcome, import later, device names. */
export const onboardingEn: Messages = {
  'onboarding.storage.title': 'Where to keep your places?',
  'onboarding.storage.lead': 'In your Nextcloud, encrypted: your places follow you on all your devices, and your friends can read the ones you share. Nobody else, not even the server, can read them.',
  'onboarding.storage.ncTitle': 'Nextcloud',
  'onboarding.storage.ncAddress': 'Your Nextcloud address',
  'onboarding.storage.connect': 'Connect',
  'onboarding.storage.waiting': 'Allow access on the Nextcloud page that just opened, then come back here.',
  'onboarding.storage.step.start': 'Contacting your Nextcloud…',
  'onboarding.storage.step.link': 'Creating the TrianguLair folder and its read-only link for your friends…',
  'onboarding.storage.step.test': 'Checking that everything works…',
  'onboarding.storage.step.certify': 'Signing the address with your key…',
  'onboarding.storage.connected': 'Connected to {host}',
  'onboarding.storage.connectedHelp': 'Your places are kept encrypted in Files › TrianguLair. Your friends read this encrypted folder through a read-only link.',
  'onboarding.storage.problem.test': 'Your Nextcloud is connected, but the check found a problem:',
  'onboarding.storage.useFolder': 'Use this folder',
  'onboarding.storage.later': 'Later (on this device only)',
  'onboarding.storage.other': 'Other storage (advanced)',
  'onboarding.storage.otherTitle': 'Other storage (advanced)',
  'onboarding.storage.ncManual': 'Nextcloud, set up by hand',

  'onboarding.nc.title': 'Welcome, {name}',
  'onboarding.nc.titleNoName': 'Welcome',
  'onboarding.nc.lead': 'Keep the places you love and share them with the friends you choose. Nothing else to set up.',
  'onboarding.nc.storage': 'Your places are kept encrypted in Files › TrianguLair.',
  'onboarding.nc.keysAdmin': 'You will be able to open TrianguLair from any browser logged in to your Nextcloud (you can change this in Settings).',
  'onboarding.nc.keysUser': 'Open TrianguLair from any browser logged in to my Nextcloud',

  'onboarding.import.from': 'Import from Mapstr, Google…',
  'emptyOffer.loading': 'Loading your places…',
  'emptyOffer.later': 'Later',
  'emptyOffer.laterNote': 'You can import later in Settings › Import.',

  'device.default.browserOn': '{browser} on {os}',
};
