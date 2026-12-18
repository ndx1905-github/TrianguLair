import type { Messages } from './core';

/** "Open a link": one field for every kind of TrianguLair link (app/open.tsx, links/). */
export const linksEn: Messages = {
  'open.title': 'Open a link',
  'open.received': 'I received a link',
  'open.paste': 'Paste the link',
  'open.lead': 'Paste any link someone sent you, or the whole message: the app recognizes what it is and takes you to the right place.',
  'open.label': 'Link or message',
  'open.go': 'Open',
  'open.kindsTitle': 'What can I open here?',
  'open.kindHelp.invitation': 'An invitation from a friend: see their places, then send your answer back.',
  'open.kindHelp.return': 'A friend’s answer to your invitation: accept it, and you’re friends.',
  'open.kindHelp.list': 'A list someone shared: preview it, then follow it.',
  'open.kindHelp.device': 'A link from your other device, to add a device.',
  'open.kindHelp.viewer': 'A public page of lists, or the address of a public lists file (….geojson).',
  'open.private': 'The secret part of a link (after “#”) never leaves this device: it is not sent to any server.',

  'open.kind.invitation': 'an invitation',
  'open.kind.return': 'a friend’s answer',
  'open.kind.list': 'a list',
  'open.kind.device': 'a link to add a device',
  'open.kind.device-request': 'your new device’s answer',
  'open.kind.device-offer': 'your new device’s code',
  'open.kind.device-reply': 'your other device’s code',
  'open.kind.viewer': 'a public page',
  'open.kind.public-file': 'a public lists file',
  'open.kind.community': 'a community map',

  'open.clipboard.found': 'Your clipboard holds {kind}.',
  'open.clipboard.open': 'Open the link from the clipboard',
  'open.clipboard.ignore': 'Not now',
  'open.clipboard.paste': 'Paste from the clipboard',
  'open.clipboard.empty': 'The clipboard is empty, or this browser did not allow reading it. Paste the link in the field instead.',

  'open.notice.no-link': 'No TrianguLair link found in this text. A TrianguLair link starts with https:// and has a “#” followed by a long code (for example https://…/i#…). Paste the whole message you received; if the link was cut when copied, ask for it again.',
  'open.notice.device-here': 'This link adds a new device to your account. Open it on the new device (the one without TrianguLair set up yet): “I already have TrianguLair on another device” › Link and 6-word code. This device already has your account.',
  'open.notice.device-request-lost': 'This is the answer from your new device. Paste it on the “Add a device” screen that made the link, while it is still open. If you closed it, start again from Add a device.',
  'open.notice.device-request-sent': 'Your new device’s answer was handed to the “Add a device” screen open in your other tab or window. Go back there to finish: check the number and approve.',
  'open.notice.device-offer-here': 'This is the code of a new device. Scan or paste it on the device that already has your account: Settings › Devices › Add a device.',
  'open.notice.device-reply': 'This is the code shown by your other device while adding this one. Scan or paste it on the new device’s screen “I already have TrianguLair on another device” › QR code.',
  'open.notice.setup-first': 'This is {kind}. Set up TrianguLair on this device first, then open the link again.',
  'open.notice.setUp': 'Set up TrianguLair',
  'open.notice.not-ready': 'The app is still opening. Try again in a moment.',

  'steps.a11y': 'Step {current} of {count}',
};
