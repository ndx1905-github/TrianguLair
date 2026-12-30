# TrianguLair — specification of the local-first, encrypted places app

> Source of truth for the project. Any change goes through a pull request on this file (see [CONTRIBUTING](../CONTRIBUTING.md)). Breakdown into tasks: [TASKS.md](TASKS.md).

Version of October 13, 2026.

## Summary

Project name: **TrianguLair**, a triple pun on "triangulaire" (French for "triangular"), triangulation (a good address is found by cross-checking the recommendations of several friends), and *lair*, a den or hideout (a private, encrypted corner). The capital L makes the pun visible and the spelling obvious. Technical identifiers are lowercase: `triangulair` (repository, domain, app identifier).

Yes, it is feasible, and with no server to maintain: a "my favorite places" local-first app whose content is stored encrypted on a storage chosen by the user (WebDAV, S3, SFTP or plain web hosting), and which uses only open standards (OpenStreetMap, GeoJSON, standard storage protocols, standard encryption).

The principle: each person has a single key. My app writes all my content, encrypted, to my storage. I send a friend an invitation link that points to this content; they send me back a return link with their key; I decide what their key can open. Their app reads my storage directly and decrypts only what I have authorized. The storage itself sees only unreadable data.

The price of this choice: no instant notifications (friends' additions appear at the next sync), no account directory, and a key that must not be lost. In exchange: no server to operate, no centralized moderation, and privacy that does not depend on the host.

Decisions made so far: Android and iOS apps in React Native, local-first, storage of your choice (WebDAV, S3, SFTP, HTTPS), per-person encrypted sharing with an invitation link and a return link; pins colored by tag with a white icon outlined in gray, color bands for places with several tags; collapsible filter bar that fades places outside the filter; practical filters drawn from OpenStreetMap; zones (polygons drawn by points) in addition to places; monthly check for closed places.

## Goals and non-goals

Goals:

- **No mandatory server**: the app works on its own; to share, an existing storage is enough: WebDAV (Nextcloud, NAS), S3, SFTP or web hosting.
- **End-to-end encrypted**: the storage never sees the content; each person has a single key, and the owner decides what it opens.
- **Interoperable**: open formats (GeoJSON), standard storage protocols (WebDAV, S3, SFTP, HTTPS), standard encryption, full plaintext export at any time.
- **No dependence on Google**: base maps, search and place data come from OpenStreetMap.
- **Parity with everyday place-saving apps**: save a place, tag it, find it on a map or in a list, share, see your friends' places.
- **Android and iOS clients**: a single React Native (TypeScript) codebase, published on the Play Store, App Store and F-Droid, for phones, foldables, tablets and iPad, and available on Apple Silicon Mac; connectable to any compatible storage.
- **No lock-in**: you can change storage whenever you want, the app copies everything over; plaintext GeoJSON export.
- **Free license**: MPL-2.0, compatible with the stores (see Legal and publication).

Non-goals (at least for v1):

- GPS navigation, detailed routing.
- Rated public reviews like Google/TripAdvisor.
- Sponsored content, influencer guides, monetization.
- Fully offline world map (only the cache of viewed zones).

## Architecture: local-first, storage of your choice, encrypted sharing

The app keeps all its data on the phone, copies it encrypted to a storage chosen by the user, and shares with each friend via their unique key. There is no project-owned server.

### Principle

- **Local-first**: the places database lives on the phone (SQLite); the app works without a network, except for the uncached base map and search.
- **Storage of your choice**: the app copies the content to a storage chosen by the owner (WebDAV, S3, SFTP or HTTPS, details below). The owner has read and write access to it, from all their devices. Without storage, the app works locally only, with no sharing.
- **Everything is encrypted before leaving the phone**: the storage, its host or anyone who accesses it sees only unreadable blocks.
- **One person, one key**: each user has a key pair created on their phone. The public key serves as identity; the private key never leaves the device, except in an encrypted backup. Technically, a master key derived from the recovery phrase certifies a sharing key, which can be replaced in case of theft without changing identity (see Loss and theft).
- **The owner decides**: for each place, zone, comment or list, the app wraps the content key for the public key of each authorized friend. Groups ("friends", "family") are only local shortcuts for ticking several people at once; nobody else sees them.
- **Friends read at the source**: a friend's app reads the owner's storage directly, read-only, and decrypts only what is opened to them. Nothing is sent or copied to a third party.

### Storage protocols

The owner writes with the protocol of their choice; their friends always read through a simple HTTPS address, included in the invitation link. Since everything is encrypted, this read address can safely be public. The read address is certified by the master key (it is part of the sharing certificate, see Loss and theft): friends read only at that certified address, never at an address that a link or a device chooses on its own. Connecting a storage for the first time and changing it therefore need the master key: the primary device, or the 12 words (the app asks for them during the storage wizard, which comes with the recovery kit step).

| Protocol | Write by the owner | Read by friends | Examples |
| --- | --- | --- | --- |
| WebDAV | Yes | Read-only share link, or public folder | Nextcloud, NAS, hosting providers |
| S3-compatible | Yes, with an access key limited to the bucket | Public HTTPS address of the bucket or of a CDN | Scaleway, OVH, Backblaze B2, AWS, MinIO, Garage |
| SFTP | Yes, with an SSH key | HTTPS address of a web server that serves the same folder | Personal server, shared hosting |
| HTTPS only | No: publishing by another means (export from the app, Git, sync tool) | Yes | Static pages (Codeberg Pages, GitHub Pages), personal site |
| Hosted by a friend's Nextcloud | Yes, with a token of its own (no account) | Read-only public address of the space | Someone without storage, invited by a Nextcloud user who has the TrianguLair app |

In the app, one adapter per protocol exposes the same operations (list, read, write, delete, get a file's version); the rest of the app does not know which protocol is used. To tell whether a file has changed, the app uses the ETag or the modification date depending on the protocol.

A **hosted** storage (docs/nextcloud-app.md, "Hosted guests") is for someone who has no storage: a Nextcloud user with the TrianguLair app invites them (single-use link), and their storage is a space in that user's files with its own token and quota. Their files stay end-to-end encrypted; such a storage takes no photos (they stay on the device that took them, not shared). Being hosted does not make the guest and the owner friends. On the host's Nextcloud everything is in one visible folder, `TrianguLair/Mes lieux/` (the owner's data, the only folder under the owner's public link) and `TrianguLair/Invités/<pseudo> (<id>)/` (one folder per guest), found by file id; the parent is never shared (docs/nextcloud-app.md, "Folder layout"). **Hosted friend invitations**: a friend invitation made by an app whose storage is such a Nextcloud (an account there while hosting is allowed, or a hosted guest with « invitations avec stockage » credits left, 3 by default, set by the host per guest) carries, with the switch « Héberger mon invité sur mon Nextcloud » (on by default, remembered), a single-use hosted invitation sealed to the invitation key in the inviter's storage, and makes the link **pre-accepted** (see "Pre-accepted links" under Adding a friend): a friend without storage who opens it types their first name on one screen and lands on the map with the inviter's places, their space made and connected, friends both ways with nothing to confirm on either side, the recovery kit asked later; a friend with a storage gives the token back (and answers as before, a friend request). Each redeemed one consumes a credit of the guest who made it, on the server, atomically; at 0 the switch gives way to « Votre invité devra choisir son propre stockage ». The host sees who invited whom and sets credits, quota, suspension per guest (docs/nextcloud-app.md, "Hosted friend invitations"). Friends I already have: « Offrir un espace sur mon Nextcloud » (per friend) and « À tous mes amis sans stockage » publish such an invitation (30 days) sealed to that friend's sharing key next to my index; a friend without storage gets it applied by itself (What's new « {name} vous héberge sur son Nextcloud », recovery kit reminder), a friend with a storage gets « À traiter » with Accepter (the usual verified move) or Ignorer; unused offers expire and give the credit back. The guest can move to another storage at any time (the usual move). The server never keeps a guest's keys (no "Keys kept in Nextcloud" without an account): a guest who joined with "Invite someone on my server" is asked for the recovery kit right after accepting, "Later" only after confirming, and a reminder that cannot be dismissed stays on the map until the kit is saved; a guest who joined in one step (a pre-accepted link) is asked gently first (Settings, What's new « Enregistrez votre phrase de récupération », with one line on why: « si ce navigateur est effacé »), and on the map too once they have a place of their own or after 3 days. **Account requests** (0.9.0-beta.50): on a public page served by such a Nextcloud, "Get TrianguLair" offers two choices, "Install and keep my data where I want" (the usual first launch) and "Ask for an account on this server" ("The administrator hosts your files but cannot read your places: they are end-to-end encrypted."). The visitor types a pseudonym (required) and an optional message; the page makes an ephemeral X25519 key, seals the request with it to the requests key an administrator's app registered (the first time an administrator opens "Invite someone on my server" with hosting allowed; its secret stays on that device), and polls with a secret the server gave once. Administrators see "Account requests (N)": "Accept" creates an ordinary single-use invitation in their files and seals its token to the visitor's ephemeral key; the page opens it by itself and continues into the invitation (identity, then the recovery kit, mandatory). "Refuse" deletes the request's content. Offered only while hosting is allowed and a key is registered. **From a community map** (0.9.0-beta.54): a request made on a community map's public page names the map inside the sealed request; an administrator who is that map's creator or a moderator sees "Also accept as contributor of the map {name}" (French « Accepter aussi comme contributeur de la carte {name} »), checked by default, and accepting then also admits the new account to the map (one approval: an admission ticket sealed into the answer, see "Keeping them with an account" under Community maps). The request form and the invitation screen say "Your data is not readable by the administrator: it is end-to-end encrypted. You can host TrianguLair yourself at any time and move your data there" (« Vos données ne sont pas lisibles par l’administrateur : elles sont chiffrées de bout en bout. Vous pourrez à tout moment héberger vous-même TrianguLair et y déplacer vos données »), with "How to do it" (« Comment faire ») to docs/self-host-web.md: the move is the usual Settings › Storage › Change storage.

HTTPS-only mode suits someone who publishes rarely (a travel list, a guide); the other three allow automatic synchronization and use on several devices.

### Invitation link and return link

1. I send a friend an invitation link, through any messaging app or as a QR code. It is short (about 150 characters) and contains only what cannot be fetched: my public key, the read address of my content, a temporary invitation secret (valid for 7 days) that lets the invitee immediately see what I share with my friends, while waiting for me to accept their return link (its access is removed upon acceptance or expiry), and the expiry. Everything else (my sharing certificate, signed by the master key, which certifies the read address, and the list of devices declared lost) is read from my signed index at that address. Before the link is shared, my device publishes an index that lists the invitation (a hash of it, see Data model): this listing, signed by a device that the master key has not revoked, is what proves the link comes from me. The device that creates an invitation also signs its record in the recovery vault, with its own device certificate, so that my other devices list only invitations really created by one of my devices that is not declared lost; an invitation lasts at most 7 days. Inviting a friend or answering an invitation never requires the 12 words. Inviting requires a storage: without one, there is no index to vouch for the link, so the app offers the storage wizard first.
2. Their app opens the link, reads my index only at the address certified by my master key, checks that it is mine and that it lists the invitation, then saves my key and shows my content; it then generates a return link containing their public key and sharing certificate (with the certified address of their own content if they also share).
3. They send me this link; I open it and choose what they can see (by default: everything I share with "friends").
4. My app adds the wraps for their key; they see my content at their next sync. If we both share, the exchange works in both directions.

Protecting the invitation (decided after the crypto review, T-002):

- **One answer per invitation**: an invitation accepts a single return link. The only answer to a valid link, or one scanned face to face, is accepted automatically (see Adding a friend); if several answers arrive (the link was forwarded or intercepted), none is accepted automatically: the app shows them all with a warning and I choose. The app keeps the invitation (in the recovery vault, so every device sees it) until 7 days after its expiry, even after accepting an answer: if another person answers later, it warns that the first answer may have come from an impostor and offers to revoke it.
- **Late answers**: an answer created before the invitation expired is still accepted for 7 days after expiry (the friend opened the link on day 6, I open the app on day 8). During that grace period a second answer still triggers the "first answer may be an impostor" warning. After it, answers are no longer opened. The creation date of an answer is claimed by whoever made it, so anyone who kept the link could date an answer before expiry: an answer opened after expiry is flagged and never accepted automatically, even when it is the only one; the app asks me ("Léa answered after the invitation expired") and suggests comparing the safety code.
- **Re-encryption on acceptance or expiry**: when the invitation is accepted or expires, the content it opened is re-encrypted with new pack keys (not merely re-wrapped), so someone who kept a copy of the link can no longer read anything new.
- **Optional verification**: each contact shows a safety code computed from both identities (12 groups of 5 digits, or a QR code to scan). Comparing it is not mandatory: each person can mark a contact as "verified" once they have really compared the code, by phone or face to face; until then the contact shows an "unverified" badge, on the request, in the contact card and wherever the friend appears. Marking is a personal declaration, never sent to anyone. If a verified contact's identity changes, the mark is removed and the badge comes back.
- **Short link**: the invitation is encoded in a compact binary form of 50 bytes plus the read address: about 150 characters with the `https://example.org/i#` prefix and a typical address, at most 200 characters for an address of up to 80 characters, so that its QR code stays small (version 10 or lower). The number of devices declared lost does not change its size. The return link, which goes through messaging, keeps the full form (about 530 characters plus the address of the responder's content, and 43 per device they declared lost), because most invitees answer before having a storage.
- **How the link is bound to me**: the link itself is not signed. My signed index lists a hash of each open invitation, covering every field of the link (my key, the invitation key, the rotation, the expiry and the read address); the invitee's app accepts the link only if the index found at the address certified by my master key is signed for the key named in the link and lists the invitation. A forged link (another key, another address, a changed expiry) is therefore refused, not redirected. The list is padded with dummy entries that all my devices derive in the same way from a secret they share (the vault data key), and that come and go at their own pace (each within 1 to 7 days) like real invitations, so that the public index shows only a rough bucket (4, 8, 16… entries), present even when no invitation is open. What remains visible to someone who polls my index: when it is republished (inviting requires a publication), when the bucket changes, and occasionally that an entry which comes back was a dummy. The listing is kept until expiry, also after acceptance (so that a late second answer can still arrive), and dropped at expiry. A device lists only invitations whose vault record is signed by one of my devices not declared lost, lasts at most 7 days and was created under my current sharing certificate; a record that breaks these rules (for example one planted by a stolen phone) is skipped and reported, and never prevents publishing the index. A genuine record that cannot be listed yet (the device that created it has a clock a few minutes ahead, or already holds a newer certificate than the publishing device) is kept and listed later; only a record that is invalid, made by a device declared lost, or expired (after the grace period) is ever removed from the vault.
- **Any key change cancels open invitations**: an invitation is listed only under the sharing certificate it was created with. Every change of that certificate (a declaration of loss, a storage move, a new sharing key) therefore cancels the invitations open at that time, whatever copy of the vault a device merges later: an invitation that comes back from an older copy is never listed again. The app tells me which links were cancelled and who had not answered yet, so I can send them new ones ("Your pending invitations were cancelled; send new ones"). Inviting again takes a few seconds; a storage move or a key change is rare.
- **Freshness**: the link carries the rotation of my sharing certificate at the time of the invitation. The invitee's app reads my index only at the certified address (or at a newer certified address, if the old storage holds a signed redirect), refuses an index older than that rotation, refuses the link if the index has a later rotation (the invitation was cancelled by a key change) and refuses it if the index does not list it. A device declared lost can therefore no longer pass as me to a new contact: it cannot publish an index that friends accept, the address cannot be redirected elsewhere since it is certified by the master key, and the index published at the declaration no longer lists any invitation that was open at the time. For a return link, on my side, my app reads the responder's index at their certified address, refuses an index older than the certificate in the answer, and refuses the answer if its device is revoked there. If the person is already a contact, a link never resets what the app already knows about them.
- **Direct recipient**: content opened to an invitation is wrapped directly for the invitation key, never through a recipient group, so that re-encryption really cuts off the link. Every key reachable from that content (a photo key, a link-only list key) is renewed too.

When meeting face to face, an exchange of QR codes replaces the two links: the keys are exchanged directly, without an invitation key, and the contact is marked as verified automatically.

### Adding a friend

One entry, "Add a friend", replaces the separate ways (invite by link, face to face, "I received a link", accepting answers, choosing what they see). It shows, big, my QR code and, right under it, "Send the link" (share sheet, copy): the QR code is the link, the same invitation, made when the screen opens (reused while it is neither sent nor answered). One sentence says what happens: "You will see their places, they will see yours, with their photos. Your private places and “Only me” photos are never shared." Small at the bottom: "They show you their code? Scan" (their invitation when they opened the screen first, or their answer).

- **The friend has nothing to choose**: scanning the code with the phone's camera or tapping the link opens "Sam invites you to see their places", the same sentence and ONE button, "Accept". Sharing is mutual and on by default (everything shared with friends, never private places; no opt-out at this step). Then the last step, so that I add them: their answer as a QR code to show me when we are side by side (I tap "Scan"), or "Send my answer" by message (I just open it). Without TrianguLair yet, the link opens the web app on one screen: "Sam invites you", the first name and "Accept", which creates the identity and answers right away (the invitation waits in the secret store meanwhile; on a phone the app lock step still follows, since it may be on by default).
- **Name hints**: an invitation or a return link may end with `~<first name>` (percent-encoded, at most 24 characters) after the fragment, so the screens can say "Sam invites you" and "Sam accepted" without typing a name. It is outside the base64url fragment: the crypto formats are unchanged and versions without it stop at `~`. It is a label chosen by the sender, trusted for nothing else (like a name typed by hand).
- **No validation step face to face; a friend request from afar**: an answer scanned face to face is accepted at once and both sides are marked verified (each read the other's key from a screen in front of them). An answer from afar (dropped in my storage, or a return link opened) is a **friend request**: "Sam wants to be your friend — Accept / Refuse", a banner at the top of the map and an entry in What's new, which cannot be dismissed without answering, survives reloads and is the same on all my devices (it is read from my vault: the invitation's answers, the name hint and my refusals, `freq`); answering on one device clears the others at their next sync. This replaces the automatic acceptance of a single answer to a valid link of earlier versions. Several answers to one link, an expired link, or an answer after one was accepted still show their warnings and the safety code (invite/answers).
- **The answer arrives by itself** (no link to send back): when my storage can make a drop (Nextcloud upload-only share of `inbox/<invitation id>/`, or an S3 POST policy for that prefix, as for personal links), creating an invitation also publishes `invites/<invitation id>.bin`: that drop, sealed (`crypto_box_seal`) to the invitation's X25519 public key, so that only a holder of the link can open it. The friend's app, after "Accept", seals the return-link bytes and their name hint to the same key (at most 8,192 bytes) and uploads them to the drop. My app reads the inbox of each open invitation with a drop at each sync, opens each file with the invitation key, handles it exactly like an opened return link (the crypto checks are unchanged) and deletes it; junk, oversized or unreadable files are deleted. The drop is removed when the request is accepted or the invitation cancelled, and expires with the invitation. Without a drop (another storage, the web app on another origin than its Nextcloud, an older app), the friend sends the return link as before ("If Anna does not see it, send your answer as a link").
- **A friend without storage gets one** (0.9.0-beta.68): a friend I accepted while they had no storage is kept with their sharing certificate only (no read address: "cannot be checked", nothing to read). When they get a storage later (a space I offered, their first storage, a move), I learn their new address by myself: for each such contact my app makes a drop on my storage (as above) and publishes next to my index `addr/<name>.bin`, that drop sealed to their sharing key (the name derived from our X25519 key agreement, as for `offers/`; my drops are kept in my account preferences, `friend-address.drops`, so all my devices read them). Their app, once it has a read address, looks for that file at my certified address (at its first pass after a start or a change of its certificate, then every 15 minutes) and uploads its current sharing certificate (master-signed: the same proof as a storage move) sealed to my sharing key, once per drop and certificate, again until an upload is taken. My app accepts it only if it is signed by the identity I accepted, not older than the certificate I hold and certifies an address, and only after reading and verifying their index at that address (signed for that identity, read where the certificate says); then it becomes their anchor, they are followed and checkable (comparing the safety code stays available), and the drop, its inbox and the request go. A note that does not verify is deleted; one whose address does not answer yet is read again later. For a space I offered (« Offrir un espace sur mon Nextcloud »), my Nextcloud also tells my app that the offer was redeemed and the space's read address (`POST …/api/v1/hosting/friend/status`, the offer's token: `open`, `redeemed` with `readUrl`, or `unknown`), adopted the same way (their index verified there), so it works with a friend's older app or a storage without drops (Nextcloud 28); the friend's page then says « Accepté : {name} utilise l'espace offert sur votre Nextcloud ». Answering an invitation without storage records "they see my places" on, so my places reach them with my first publication (« Les vôtres lui seront visibles quand vous aurez connecté un stockage »); an answer made by an earlier app (which recorded it off) gets it turned on once, when that friend's request for my address is found.
- **Pre-accepted links** (one-step hosted invitations, see below): an invitation that carries a space on my server is accepted in advance; whoever redeems it becomes my friend without a friend request.
- **Secondary things move away**: the safety code is under "Verify (optional)" in the friend's details; limiting what a friend sees to some lists is an advanced option there; "Paste a link received" stays as a fallback in Friends and on "Add a friend" (links open the app directly); adding one of my own devices stays under Devices ("Add my phone or another device"), never mixed with friends.
- **Status in plain words**: each friend shows "Friend — you see their places, they see yours" (or "You see their places — they don't see yours", "They see your places — you don't see theirs", "… they share nothing yet (no storage)"), and invitations sent show "Invitation sent — waiting", "Answer received", "Several people answered — choose who to add".
- **Compatibility**: the invitation link, the return link, the vault records and the checks above are unchanged, so friends on older versions still answer new links (and older inviters accept new answers by hand, as before); new versions accept answers from older ones automatically under the same rules. The checks and the safety code are the ones above, only explained.

### Pre-accepted links

"I send a link and that is all": a friend invitation made with « Héberger mon invité sur mon Nextcloud » (a Nextcloud account allowed to host, or a hosted guest within their credits) is **pre-accepted**. By creating it, I approve whoever redeems it; single use, and it expires like any invitation (7 days).

- **What the link reaches**: the link is the usual one (frozen format, about 150 characters): my key, my certified read address and the invitation secret. Next to my index, `invites/<id>.host.bin`, sealed to the invitation key, holds the single-use hosted invitation (server and token), `pre`, and the first name I may type for my friend on "Add a friend" (« Son prénom (facultatif) », prefilled on their screen). My vault records the invitation as pre-accepted (`ipre`: its space and that name), so all my devices accept the answer. The screen says « Lien à usage unique : la première personne qui l’ouvre devient votre amie ».
- **My friend's side, one screen**: « Sam vous invite », their first name or pseudonym (prefilled when I typed one) and « Continuer ». Their identity is made silently, their space is redeemed and connected, my places show on the map at once. They follow me and share back (everything they share with friends). Their answer (the usual return-link bytes, device-signed) is published in **their own new space**, `answers/<invitation id>.bin`, sealed to the invitation key, with a **proof of the link secret**: a keyed BLAKE2b of the exact answer bytes, under a key derived from the invitation's secret key (`TrianguLair-preaccept-key-v1`, `TrianguLair-preaccept-v1`). It is also dropped in my inbox as usual (an app of mine that cannot ask my server gets a friend request). Their app removes the file once answers to that invitation are no longer read (expiry plus 7 days). No kit step then (see Recovery kit).
- **My side, nothing to do**: at each sync my app asks my server who took each pre-accepted link's space (`…/hosting/friend/status` for an account, `…/hosted/<id>/invite/status` for a hosted guest: `redeemed` with the new space's read address), reads `answers/<id>.bin` there, and accepts it by itself only when all hold: the proof verifies; the answer's certified read address is that very space; the invitation is listed under my current certificate (not cancelled by a key change or a declaration of loss, made by a device not declared lost); it is the only answer, the first accepted, not opened after expiry (the usual rules). Otherwise it is a friend request as before. Then: their places are read, What's new says « {name} a rejoint grâce à votre lien » (no friend request, nothing in « À traiter »), my drop goes and the host file is rewritten with `used`. The hosting screen lists the new guest with their credits.
- **Verified by the link**: on both sides the contact shows « Vérifié par le lien » (vault `vlink`): my friend read my key from the link and checked it against my index at my certified address; the link's secret proved that the answer comes from whoever opened it, and the space binds it to the single use. It is as strong as the channel the link went through, weaker than comparing the safety code, which stays on the friend's page (« Vérifier (facultatif) › Comparer le code de sécurité »); comparing it makes the badge a plain « Vérifié ».
- **Used or expired**: a link whose space was taken says « Ce lien a déjà été utilisé : il ne marche qu’une fois. Demandez-en un nouveau à {name}. » (from the host file's `used`, or my server's `usedInvite` for the token), before anything is made on that device, with « C’était vous ? » pointing to adding a device. An expired link says it expired. A second person who still answers (by hand) is never accepted: the usual « first answer may be an impostor » warning.
- **Not pre-accepted**: invitations without a space keep the flow above (friend request, « Accepter »): without my server's single-use token there is nothing that binds the answer to one redemption, and a link forwarded or read by someone else would make them my friend silently. A friend who already has a storage gives the space back and answers as before.
- **Phones: install first where storage is not shared** (`src/install/`): iOS gives a web app added to the Home Screen its own storage, apart from Safari's (and every iOS browser is Safari's engine), so whatever a Safari tab made (keys, a space, a friendship) would not be in the installed app. On an iPhone or iPad in a browser tab, an invitation does nothing but show « Installez d’abord TrianguLair sur votre écran d’accueil » with three numbered steps (Partager › Sur l’écran d’accueil › Ajouter): no identity, no space, nothing connected in Safari (the link is only checked, read-only). The invitation is carried into the installed app with nothing to type: the tab seals the link with a random key K and leaves the sealed bytes with the Nextcloud that serves the app (`POST …/api/v1/handoff`: an opaque id, one hour, single use, only its SHA-256 stored), then points both places iOS may take the Home Screen app's start address from at `<web>/i?h=<id>&k=<K>`: the page's own address (`history.replaceState`: iOS saves the current page's address when the manifest gives none or is not used) and the manifest (`<link rel="manifest">` → `…/invite.webmanifest?h=…&k=…`, whose `start_url` is that address: recent iOS takes the manifest's `start_url`). The installed app, opened there, takes the sealed bytes once (`…/handoff/take`), opens them with K, and the one-step flow runs there (first name, then the map). Fallbacks: « Copier mon invitation » on the install screen, and the installed app's first screen « Coller mon invitation » (read only on that tap; iOS shows its Paste button); « Je ne peux pas installer », small at the bottom, goes on in Safari after a one-line warning. K travels in the start address, so the server that serves the app could read the invitation during that hour (a dump of its database alone cannot); for a hosted invitation it is the inviter's own Nextcloud. Any first launch in such a tab shows the same screen, with « Continuer dans Safari ». Someone who already set TrianguLair up in Safari keeps a reminder on the map (« Pour ne rien perdre, installez l’app ») with « Transférer vers l’app installée », the usual adding of a device (the codes pasted both ways, the digits checked on both screens: a hosted space has no drop, and skipping the digits would let any app that reads the clipboard take the keys); the installed app's first screen has « Vous avez commencé dans Safari ? » for it. **Android**: Chrome, Edge and Samsung Internet install the web app in the same browser profile, so it shares the tab's storage: installing is only offered (« Installer », the browser's own prompt when it gives one, else its menu steps), and the flow goes on in the tab; the installed app opens already connected. Firefox for Android is treated like iOS (install first), not having been verified to share storage on every version. Desktop browsers: nothing changes.
- **Compatibility**: the link, the return link and the crypto checks are unchanged. Older apps ignore the extra fields of the host file and never read `answers/`; an older friend app answers as before (friend request); an older device of mine drops the vault's `ipre` when it rewrites the vault (its friend requests then need « Accepter »).

### Opening any link

Every link the app hands out is `https://<app address>/<kind>#<fragment>`: `i` invitation, `r` return link, `l` list link, `d` adding a device (the link to the new device, or its request back), `v` public page; the device QR codes are `TLDA1:` / `TLDA2:` (new device), `TLDB1:` / `TLDC1:` (old device) texts, and a public lists file has a plain `https://…/….geojson` address. One "Open a link" field (reached from the first launch, Friends, Devices and Lists) accepts any of them, or a whole message holding one, recognizes its kind and opens the matching screen; every field that asks for a specific link does the same, so a link pasted in the wrong place is opened, not refused. The route says the kind, except that an invitation and a return link are recognized by their first bytes, so one opened under another route still goes where it belongs. Only text without any TrianguLair link gets an error, explaining what such a link looks like. A link that cannot be used on this device says why and where it goes (the device link belongs on the new device; a list or an answer needs the app set up first). Opening a link changes none of its checks: an invitation is verified on its screen, a list link still waits for a tap before anything is downloaded, adding a device still needs the 6-word code and the digits confirmed on both screens; links travel in memory only, and the fragment is never sent to any server. The clipboard is read only where the platform allows it without asking (the web app with the permission already granted), to offer "Open the link from the clipboard"; elsewhere only on a tap of "Paste from the clipboard". Links the app copied itself are not offered back. On an iPhone's installed web app (which never receives links), "Copied a TrianguLair link? — Not now / Paste and open" shows only where a link is expected: the first-launch and "I already have a device" screens, and while an invitation or a pairing I started waits for an answer; never on the plain map ("I have a link" in Friends & lists is always there).

### Asymmetric relationships

Each direction of the relationship is independent:

- **Following someone**: my app reads their storage and displays what they have opened to me. They are the one who decides, since they need my key.
- **Being followed**: I have opened content to someone, with their key.
- One does not imply the other. The return link is therefore a request ("Paul would like to see your places") that the recipient accepts, partially accepts or ignores.
- Following a public list or one received by link asks nothing of anyone, neither key nor consent.
- Each contact shows two switches: "I see their places" and "they see my places", and a "verified" / "unverified" badge (see Invitation link and return link). The word "friends" in the app refers to the people I follow; the filters and the What's new view apply to them.

### Encrypted sharing

- Each item (place, zone, comment, photo) is encrypted with a random key.
- Items that have exactly the same recipients share a pack key, wrapped once for each recipient: the content stays light even with many friends.
- Wraps do not carry the recipient's name: a friend's app tries its key, and nobody can read my contact list on the storage.
- Everything is signed with my key: my friends' apps verify that the content comes from me and has not been modified by the storage.
- Removing someone: their wraps disappear and the affected pack keys are renewed; their app can no longer decrypt this content and erases it from its cache at the next sync; only copies deliberately made (screenshot, export) or a purposely modified app escape this.
- "Link-only" list: a key specific to the list, placed after the # in the URL, a part that is never sent to the server; the link opens in the app.
- "Public" list: published in plaintext (GeoJSON) on the storage, readable by all: on the web app's public page, and in uMap.

### Organization on the storage

- A small signed index, encrypted packs (by batch of places or by geographic zone) and photos as separate files, also encrypted.
- Only modified packs are rewritten; friends ask "has it changed?" (ETag header) and download only what is needed. The storage's ETag is only a cache hint: integrity always comes from the content hash recorded in the signed index.
- Pack files are named after the hash of their content and never modified: a new version of a pack is a new file. The pack's logical identifier is stored inside the encrypted content, so the files themselves do not reveal which pack they are a version of; comparing two successive indexes still shows which file replaced which when a single pack changed, which the app blurs by grouping replacements.
- The index is the file `index.json` at the read address (during a major format transition, newer majors are published next to it as `index.v<N>.json`, see Format versions). It is public: it reveals the number of devices declared lost, the number of publications (and so when I invite, since an invitation needs a publication), the number of packs and a rough bucket of the number of open invitations (padded), never their content, recipients or invitees.
- Friends' content is kept in cache in the app (decrypted in the local database, itself protected by the phone's encryption) for instant display. It is refreshed on opening, regularly as long as the app stays open, and on demand (pull to refresh) , and ends just after the app is closed; no periodic task. By comparing the old and new versions, the app knows exactly what has changed: this is what feeds the What's new view.
- Several devices of the same user write to the same storage; an automatic merge technique (CRDT, Yjs library) avoids conflicts.
- The storage still sees file sizes and update dates; the app adds padding to limit what can be inferred from them.

### No duplicates, lightweight storages

In the app, a place exists only once, regardless of how many friends have saved it:

- Places are identified by their OpenStreetMap identifier: if three friends have the same restaurant, the app keeps a single place card and three records (one per person, with their comment, tags, status). On the map, a single pin; in the card, "3 friends".
- For a manually placed point (place absent from OSM), the app offers to merge when two points are within about thirty meters of each other with a similar name; the user confirms.
- Identical zones (same OSM neighborhood) are recognized the same way; drawn zones remain distinct.
- "Add to my places" from a friend's place creates only my own record, which points to the same place card. It copies what the friend shared, as mine: their comment quoted and signed ("“…” — Alex", one paragraph per friend) and visible only to me until I change it, their tags (mapped to mine by name and path, the missing ones created in their colour and icon, under a parent of mine of the same name), their rating and price level, and their shared photos as "Only me" copies; their status stays theirs.

Each storage contains only its owner's content:

- Nothing is copied to others: my friends read my storage, I read theirs.
- Packs contain only personal data (OSM identifier, name, coordinates, tags, comment, status, price), never the OSM record (opening hours, free photos, practical info), which each app fetches and caches itself. Order of magnitude: a few hundred bytes per place, so under 1 MB for 1,000 places.
- A pack key is wrapped per group of identical recipients, not per place: adding friends barely increases the content size.
- Optional personal photos, recompressed on upload (about 1,600 px wide, WebP or AVIF format) with a separate thumbnail; friends download the full photo only when opening it. Format caps: 2,048 px a side and 1.5 MiB for a photo, 512 px and 128 KiB for a thumbnail; the app never refuses a photo for its size (it lowers the quality, then the size, until it fits), and readers refuse larger files.
- Drawn zones are simplified before saving.
- The app occasionally merges small update packs and deletes files that have become unnecessary; with Nextcloud, it recommends limiting the version history on its folder.

On the phone side, the friends' cache has an adjustable maximum size: their data stays in cache, their photos are evicted first when the limit is reached.

### Format versions

Goal: friends who do not have the same app version continue to read each other, with no server to coordinate.

- **Two version levels** in the index and every signed or encrypted JSON structure: `version` is the major version (incompatible changes: a reader refuses a major it does not know), `minor` (absent means 0) marks compatible additions. Binary structures (invitation link, return link, sealed keys, transfer) carry only a major version.
- **Ignore the unknown**: an app silently ignores the fields and item types it does not know when the document declares a higher minor version than its own. The signature (or the encryption) covers the whole document, unknown fields included. Without a higher minor, an unknown field is an error. When it rewrites a document (the case of two devices of the same user with different versions):
  - **content documents** (places and lists in the Yjs document, the recovery vault: its records, their unknown fields and its free-form app part) keep the unknown fields and records as is, with the higher minor version;
  - **documents derived from the owner's current state** (the signed index above all) are written again from that state: an older device drops the fields it does not know and writes its own minor version. It never copies them, because it cannot tell whether they are still true (an open-invitation list copied blindly would outlive expiry, or a declaration of loss). The next newer device to publish puts them back.

  A future field that an older device must neither drop nor copy needs a new major version.
- **Except what affects security**: a field whose meaning matters for security is listed in the document's `crit` list; an app that does not understand a listed field refuses the whole document ("Update the app to see Léa's places"), like JWS/JWE. Such a field must not be dropped by an older device; if it cannot be, the change is a new major version.
- **Everyone announces what they can read**: the index publishes the list of versions that its owner's app understands. When writing, the app chooses for each pack the most recent version that all its recipients can read. No server needed: the information is already in the indexes everyone reads.
- **Gentle transition**: during a major version, the app writes in both the old and new format as long as a friend has not updated, within a limit of one year. The index of the new major is published under its own name next to the old one (`index.v<N>.json` beside `index.json`); an app reads the highest major it understands.
- **Clear message** when content remains unreadable: "Update the app to see Léa's places".
- **Identified algorithms** in each pack (encryption, wrap, signature): they can be changed later, for example to quantum-resistant encryption, without breaking old content.
- **Guaranteed reading** of old formats for at least two years after their replacement.
- **Public specification** of the format, versioned, with test vectors, and automated cross-reading tests between the latest app versions.

### What we accept to lose

| Without a server | Consequence | Mitigation |
| --- | --- | --- |
| No instant notifications | Friends' additions appear at the next sync | Sync on opening and on demand |
| No directory | You cannot find anyone by username | Invitation links, QR codes |
| Private key on the phone | Losing the key means losing access | Recovery phrase and encrypted backup on the storage |
| A storage is needed to share | A storage is required (WebDAV, S3, SFTP) | Nextcloud and S3 are offered by many hosting providers; local-only possible without sharing |
| Reading through a share link | The friend must be able to read the folder | Read-only share link, or public folder: harmless since everything is encrypted |

## Interoperable standards and formats

All building blocks use an existing standard; the only project-specific format is the organization of the encrypted packs, documented and open.

| Need | Chosen standard | Note |
| --- | --- | --- |
| Storage | WebDAV (RFC 4918), S3 API, SFTP, HTTPS for reading | One adapter per protocol; friends always read over HTTPS |
| Content encryption | XChaCha20-Poly1305 (libsodium) | Proven library, available in TypeScript |
| Key wrapping | X25519 (libsodium sealed boxes), structure inspired by JWE (RFC 7516) | One public key per person |
| Signature | Ed25519 | Content authenticity |
| Multi-device synchronization | CRDT (Yjs) | Automatic merging of modifications; pure JavaScript, so it runs in React Native's engine (Hermes) |
| Sharing links | URL with key in the fragment (#) | The fragment is never sent to the server |
| Place data | OpenStreetMap (ODbL license) | Name, category, hours, cuisine, diets, terrace, reservation, entry price, website, phone; free photos of the place via Wikimedia Commons (only files its OSM tags tie to it); boundaries of areas by name (city, region, country) for lists filtered by zone |
| Place identifiers | OpenStreetMap (node/123, way/456) | Name and coordinates copied locally |
| Base maps | Vector tiles (MVT), PMTiles, MapLibre style | A single file, hostable statically |
| Address search | Nominatim / Photon API | Public or self-hosted services |
| Export / import | GeoJSON (main), GPX, KML, CSV | Openable in uMap, QGIS, Google My Maps, Organic Maps |
| Import from Google | Google Takeout "Saved places" (GeoJSON) | To migrate your favorites |
| Import from Mapstr | Mapstr export: a ZIP with `mapstr.csv` and `mapstr.geojson` | Checked on a real export (T-009); columns in "Importing your places" |

A known limitation: OpenStreetMap identifiers are not perfectly stable (an object can be deleted or recreated). Each saved place therefore also keeps its coordinates and name as a local copy, the OSM ID being only an enrichment link.

## Features

The MVP covers solo use and sharing between friends via WebDAV storage and per-person encryption.

### MVP (v1)

- [ ] Identity creation (key pair on the phone, recovery phrase), profile (name, avatar); optional connection to a WebDAV storage
- [ ] Full-screen map with your places and zones, clustered when zoomed out
- [ ] The map is the only view of my places (no separate list; `/list` opens the map): the map's search lists the places that match (mine and friends', by name, tags and comment), and **the places the filters show are the selection**: the Filters panel ends with "Create a list with these N places…" (the list editor, as a list or a community map) and "Edit these N places…" (delete, add to a list, tag, status, OpenStreetMap, spreadsheet; friends' places skipped). Import, export and the spreadsheet are in Settings › Advanced; with no place yet, the map and Settings › Advanced offer to import or to try the example places (never to someone who came in through an invitation, a friend's link or a hosted space, who already sees their friend's places; and always with « Plus tard », which puts the offer away for good: « Vous pourrez importer plus tard dans Réglages › Importer »)
- [ ] **Add a place**: the add screen immediately displays the known places around the visible area (or my position), sorted by increasing distance; then search by name (Photon/Nominatim), long press on the map (a single tap never adds: it is kept for the map's own gestures), or current position
  - [ ] Each suggested place indicates whether it is already in my places or saved by friends
- [ ] **Add a zone**: a polygon drawn by points — details below
- [ ] Place card automatically enriched: practical info, free photos and opening hours when they exist (details below)
- [ ] Personal tags with color and icon, sub-tags possible ("Restaurant › Neapolitan pizza")
- [ ] **Filter bar** on the map: categories, sub-filters of the category (types of cuisine, museum, shop), practical criteria from OSM (open now, happy hour, terrace, diet, reservation, free entry, entry price), status, visibility, price level, text search; collapsible into a one-line summary, state remembered
- [ ] Filtered display: with a filter on, the map shows only the matching places (the place whose card is open stays, above all); the filter bar still counts them ("13 of 1130 places")
- [ ] Comment with its own visibility: private, friends or public (friends by default; "public" makes it visible in public lists); status "to try / tried / favorite", price level (€ to €€€€; shown in the detailed form only; star ratings were removed in 0.9.0-beta.49: none are stored, shown, asked or published, earlier ones are removed from my document once, and packs, feeds and files of earlier versions that carry one are read with it ignored), personal photos
- [ ] **Comment languages**: the language of my comment is detected on the device when I save it (the browser's on-device Language Detector when it has one, else a small local word list for the main European languages; never over the network) and I can correct it in manage mode. I can add **versions of my comment in other languages** ("Add a version in another language", English by default for a French comment; at most 6 languages of 5,000 characters each), written by me or suggested by "Suggest a translation" (the browser's on-device Translator first, else my own Ollama server if I set one in Settings › Translation; hidden otherwise), reviewed and saved by me (or made by the background translation I can turn on, below). Versions follow the comment's visibility (private, friends, public: also in public and link-only lists). Readers (friends, the public page) see the version in their language when there is one ("Version by the author in …", "Show original"), else the original, marked with its language (`lang`) so their browser or system can translate it; when their browser translates on the device (Translator API) a "Translate" action translates it there ("Translated on this device", "Show original")
  - **Automatic translation for the reader** (Settings › Translation › « Translate comments automatically (French ↔ English) », on by default; it acts only when a translation source works): a comment in another language than the reader's app language, with no version of the author in it, is translated on the reader's side by the one active source (below). It shows « Translated automatically from Spanish · Show original » (« Traduit automatiquement de l’espagnol · Voir l’original »; the original's language from its author's tag, the device's detection or the source's; without a language when none is known); the original is one tap away, and authors see their own original. While on screen: one comment at a time; the result is kept in the reader's own document (root type `autoTr`, `r\n<comment hash>\n<language>` → `{t, s: detected source language, at}`: synced to the reader's devices, so each comment is translated once for all of them, never published by itself) and in the device's cache. Privacy: a comment is sent only to the reader's own source, or (the Nextcloud app) to the comment author's own server for that author's comments only (`apps/mobile/src/translation/providers.ts`, `scope`).
  - **Proposing a translation to the author**: on a friend's comment shown translated (automatically or by "Translate"), "Propose this translation to the author" lets the reader correct it and send it. Transport: the proposal is kept in the reader's own document (root type `trSuggestions`, unknown to older apps, which keep it) and published in the reader's storage as a lists pack sealed to that friend only (lists minor 2, `triangulair.translation_suggestions`: `place`, `lang`, `src` = hash of the original comment, `text`, `at` day; an older reader reads the pack leniently and ignores it; proposals older than 90 days are no longer published). The author's app (it reads that friend's storage when it sees their places) shows "Proposed translations (N)" in What's new and on the place card: accept (it becomes the author's version in that language, synced and shared like the others), edit then accept, or refuse (remembered for all my devices: a mark in my document, see "Settings that follow the account"). A proposal whose original changed since (`src` no longer matches) is discarded; the reader's app withdraws its proposals once accepted, stale or gone.
  - **Translation: one source** (`providers.ts` `pickActiveSource`): my translations use exactly one source, shown as such in Settings › Translation (« Translation: <source> — works », « Test »): my Nextcloud (its Assistant, else the Ollama server set in it) unless it is known not to translate; else, without a Nextcloud of mine, the Ollama server my browser calls when I saved one; else the browser's built-in translator. The other methods appear only under « Use another method », offered when the active source does not work (or none is set); choosing one there makes it the source on this device, « Reset » goes back to the automatic choice. Settings of unused methods stay stored and are shown nowhere. No silent chain of sources in the app (the Nextcloud app may still fall back from its Assistant to the Ollama set in it, internally). Nextcloud › Settings › TrianguLair follows the same rule: the Assistant when it works (no Ollama fields), else the Ollama server, whose fields appear when it is not set or not working.
  - **Automatic translation of the whole stock, French ↔ English** (the same setting; `apps/mobile/src/translation/stock.ts`, `background.ts`, `agent.tsx`): a persistent background queue, while the app is open and visible, translates in small batches (10, 1.5 s apart, then 20 s): (1) my tags and sub-tags named in one language only: the missing French or English name (as a label: one line, no final punctuation, the source's capitalisation), kept as a label marked « filled automatically » (`la:<lang>` on the tag = hash of the label it comes from; the tag editor shows « Translated automatically »; my correction removes the mark; never over a name I set; translated again when its source label changes; tags the built-in dictionary already names in both languages are skipped); (2) my comments (places, zones) and my reviews in community maps: into the other language, kept beside the original as my version marked automatic (`tra:<lang>` = hash of the comment, `comment_tr_auto` in friends' packs; community: `tr`/`tra` on the review, community feed minor 4), translated again after an edit; (3) comments by others I read (friends, community contributors, accepted suggestions without an account), in the other language than my app's and without a version of their author in mine: into my app language, kept in `autoTr`. **Any other language**: every comment and tag name ends up in French and in English. A French original gets an English version, an English one a French version, and an original in another language (Spanish, Dutch, German, Italian, Japanese…) stays as it is and gets both (mine: two versions marked automatic; others': both, my app language first, kept in `autoTr` and sent with the comment under its own access). Its language code is kept with the original: found on the device when it can (common words, script), else by the translation source (my Nextcloud: `POST …/translate/mine` with `detect` and no `source`: Task Processing's `detect_language`, or Ollama answering strict JSON `{"lang", "text"}` → `lang`; my browser's Ollama: the same JSON prompt; the browser's built-in translator: the browser's Language Detector first, else skipped), then written as `commentLang` of my save (`comment_lang` in packs) or `lang` of my community review, and as `s` of an `autoTr` entry. Both versions count against the quota (two translations). No format change: packs already carry `comment_lang`, `comment_tr` and `comment_tr_auto`, community reviews `lang`, `tr` and `tra`. Comments skipped by the earlier detector (another language) are found again: the stock is planned from the comments themselves each time. Order: tags first, then comments of places on screen, then the most viewed (this session), then the newest. **Language detection** (`detect.ts` `detectFrEn`, `classifyLanguage`): local only, common words and character statistics (accents, elisions, English contractions and endings); fewer than 2 words or 8 letters: unknown unless a sign only one language has; mixed (both languages clearly present, or one sentence in each): unknown, skipped. Another language is « other » when it is clear: the common words of German, Spanish, Italian, Portuguese or Dutch clearly ahead (at least 2 words), or a non-Latin script (Cyrillic, Greek, Arabic, Hebrew, Devanagari, Thai, Hangul, kana, Han: its code from the script, Cyrillic only with a letter that tells Russian or Ukrainian, else detected by the source); otherwise unknown, skipped. A tag name not surely French or English (another language, or too short to tell) is translated into both, as labels. A language the author set wins. **Quota**: with my Nextcloud as the source, the queue stops at 80 % of my daily limit (1,000 by default: 800 a day for the queue, the rest for reading) and goes on the next UTC day; a 429 stops it for the day too. **Errors** (Ollama down…): it backs off, 2 min doubled up to 30 min. **Bad items never stall it**: an item that fails waits (10 min, doubled, at most 12 h) while the next ones go on, and after 3 failures that count (or at once when it is longer than my server takes, or of a language nothing could name) it is given up, « non traduisible », and left out. A failure counts against an item when it is known to be the item's (its length, its language, a translation saved that keeps nothing), else only once the source is known to work (a translation succeeded since, or its own short test answers): a source that is down marks nothing. The records are in my document (`autoTr` `f\n<hash>\n<lang>` → `{n, r: reason, at, nx: next try, g: 1 when given up}`, kept 60 days), so all my devices wait the same and show the same counter. **Two devices**: before translating, a device writes a claim in my document (`autoTr` `c\n<hash>\n<lang>` → `{d: device, x: expiry}`, 10 min); the other devices skip claimed items until the expiry (best effort: it depends on how soon my document syncs); everything done is read from my data, so the queue resumes after a restart or on another device. Settings › Translation shows « 312 / 1,140 comments translated » (« 691 / 694 comments translated, 3 impossible (too long, error) » with « See » the list and each reason, « Try again ») with Pause / Resume (this device). Expired claims and the oldest translations beyond 5,500 are pruned. Comments are never changed: translations are added beside them.
  - **Same access rule for translations**: once translated, a comment's translation is readable by exactly those who can read the comment, never more, never fewer. My comments: the versions travel in the same feature as the comment, under its visibility (« Only me »: neither leaves my devices; « Friends »: friends' packs only; « Public »: public lists too). A friend's comment translated by me: my copy stays in my own document (my devices only), and the translation is sent to its author only, as an automatic proposal (`translation_suggestions` record with `auto: true`, sealed to that friend and me); their app attaches it on its own, without asking, as an automatic version beside their comment while the comment still has that hash and no version in that language (they can remove it), then publishes it with their comment under its visibility; older apps show it as an ordinary proposal. A community review: the translation is a `tr` operation of that map (community feed minor 4: `p`, `of` the review's author, `g` for an accepted suggestion, `src` = hash of the comment, `lang`, `text`), published in my feed for the map (sealed to the map key: the map's readers exactly) when I am a contributor; readers attach it to that review only while its comment has that hash and never over a version of its author; otherwise my copy stays mine. Suggestions without an account are translated only once accepted (as community content). A public page's comment: my copy only.
  - **My Ollama server**: requests are streamed (`stream: true`, newline-delimited JSON, shown as it comes), with `think: false` (`"low"` for gpt-oss; retried once without `think` when the server refuses it), `<think>…</think>` blocks removed, `keep_alive: "10m"`, aborted after 30 s without data or 90 s in all; the time taken is shown, with a hint to try a lighter model after 15 s; "Test" also says when `/api/show` lists the "thinking" capability. Safari (and every iPhone browser) blocks `http://localhost` and `http://127.0.0.1` from an https page: the app says so and points to Chrome or Firefox, or to a local https proxy (docs/self-host-web.md).
- [ ] **Sharing a place**: shared with friends by default; the Sharing section of the card lets you make it private, or add it to one or more sharing lists; a private place never appears for others, nor in the "friends" counters, nor in any list
- [ ] Follow and share, independently in each direction: invitation link, request by return link, QR code face to face, or simple subscription to a public or link-only list
- [ ] **Friends' places**: "Also at my friends'" filter and "Whose places" (mine, one friend, several or everyone, remembered); a small dot in the friend's colour on their pins; "3 friends" mention in the list, the card and the add screen, which opens who saved it and when (their comments are with everyone's at the top of the card, within the limit of what each has made visible; only real people other than me count, never a community map itself nor my own contributions to one); What's new view that lists what has changed at friends' since the last visit
- [ ] **Lists**: subsets to share, defined by a saved filter, which updates itself, or by a manual selection (details below)
- [ ] **Visibility of sharing lists**: set in the list itself: public (visible to all) or accessible only with the link; a list never displays a private place
- [ ] **Closed places**: automatic monthly check and flagging (details below)
- [ ] Sharing a place, a zone or a list by web link (viewable without an account for a public or link-only list)
- [ ] One "Directions" action that opens the system's default navigation app
- [ ] Import from Google Maps, Mapstr, Pin Drop and others (Takeout, CSV, KML, GeoJSON); full GeoJSON export
- [ ] Android and iOS apps (React Native) + "View on uMap" link for public lists

### Creating a sharing list

A list combines criteria; any new place that meets them enters it automatically.

- **Categories and tags**: one or more (Restaurant, Bar, "brunch"…), with the usual sub-filters and statuses (tried, favorite…).
- **Zones, by name**: search for a city, a region or a country; boundaries come from OpenStreetMap (administrative boundaries), several zones possible ("Lyon" + "Portugal").
- **Zones, by outlining**: zoom out and outline part of the map by points, with the same tool as for drawing a zone.
- **Exceptions**: remove or add a place by hand, without breaking the filter.
- **Preview**: map of the chosen zones, retained places in color and others faded, and number of places before confirming.
- **Sharing**: link-only or public, as for any list.

Technical: a zone by name is saved as an OSM identifier (administrative boundary relation) plus a simplified shape, to stay light even for a country; an outlined zone is a simplified polygon. The list filter is stored as JSON (tags, categories, statuses, zones, exceptions).

### Following a list without following the person

A public list or one received by link can be followed without an account, without a request and without a personal key: the link is enough.

Opening a list link:

- **App installed**: preview (map and list of places, author's name, update date), then three actions: "Follow this list", "Add places to my places" (one by one or all), "Ask to follow the author" (sends a request by return link).
- **App not installed**: a public list is displayed on the web app's public page (or in uMap); a link-only list redirects to the store page.

Once followed:

- The list appears in a "Followed lists" panel, each with a switch to display it on the map.
- Its places are displayed with the same style as friends' places, and respond to the same filters; a "Source" filter lets you choose my places, my friends, or a given list.
- Additions and changes to the list appear in What's new.
- Places already present in my places or my friends' are not duplicated: same place card, with the mention of the list.

Author side:

- They do not know who follows their list: reading is done directly on their storage, without registration.
- To cut off access to a "link-only" list, they generate a new link; the old one stops working and subscribers see "This link no longer works".

Technical: the list carries its author's public key and signature, which makes it possible to verify that it has not been modified, and to automatically attach it to the author if they are followed later. For each followed list, the app keeps its address, the link key, the author's key and the last version read. Limitation: the host of the author's storage sees the IP address of those who read the list, as with any web page.

### Personal links and suggestions

A link-only list can also be shared with **one link per person** who only views it, without an account ("Léa's link"), and each such person can suggest places and comments through it.

Owner side, in the list's sharing:

- **"New link for…"** with a name ("Léa's link") makes a personal link `https://<web app>/v#p.<fragment>`; it is published before it is shown (link, QR code, share / copy). Up to 50 per list.
- The owner sees the list of personal links: name, date made, where its suggestions arrive (directly on the storage, or as a link the person sends), the date of the last suggestion. When a link was last opened cannot be known: reading is anonymous, as for any list link.
- **"Revoke"** one link: the list is encrypted again for the links that remain, which keep working without any action; the revoked link only keeps what its holder already downloaded, then shows "This link no longer works". Its drop is removed and its pending suggestions are deleted.
- The single link of a link-only list ("Create the link", "New link") stays as it was, next to the personal links: older links keep working.

Technical (`packages/sync/src/personal-links.ts`, `inbox.ts`; no change to the crypto formats):

- Each personal link has its own random X25519 key pair; its secret key is in the link after the `#` (never sent to a server). The list's packs (definition and places, public comments only, as for a link-only list) are sealed to me, to the list's single-link key when it has one, and to the public key of every live personal link: the pack's content key (its batch key) is wrapped once per link, as direct recipients (never a group). Revoking a link removes it from the recipients; the next publication seals new packs (new content keys) for the remaining links and deletes the old files. The personal links (list, name, link key, inbox key, date, drop) are kept in my vault, so all my devices seal to them and read their inboxes; a revoked one keeps only its date and "revoked" (no key) so that a merge never brings it back.
- The link bytes (version 1): my master public key, the link's secret key, the link's inbox public key, my certified read address and the link's drop (none, a Nextcloud drop address, or an S3 POST policy's fields). The page reads my index at that address (verified against the master key, as for any list link) and opens the packs with the link's key, in the browser, with no identity, storage or database.

Suggestions (viewer side, on the page): **"Suggest a place or a comment"**: a place (name, address or where, a map link, why) or a comment on one of the list's places, with an optional first name (self-declared). A suggestion is at most 4 KB of JSON, padded to 256 bytes and sealed (libsodium sealed box) to the link's inbox key, whose secret only my devices hold: the sender cannot read it back, nor anyone else's. Where it goes:

- **Nextcloud**: the owner's app makes a "file drop" (upload only, `permissions=4`) public share of the link's inbox folder `<TrianguLair folder>/inbox/<link id>/` through the OCS Share API and puts its address in the link; the page uploads with `PUT <server>/public.php/dav/files/<drop token>/<file>.tls`, with `X-Requested-With: XMLHttpRequest` (Nextcloud refuses public uploads without it when outgoing federated sharing is off) and, where the administrator enforces link passwords, Basic auth with the random password the owner's app gave the share (in the drop, `password`); an enforced expiry is asked within the maximum and renewed by the owner's app. The TrianguLair Nextcloud app allows that request (and its preflight) from other origins only on such drops, for a suggestion-named file of at most 8 KB, up to 50 files per inbox (docs/nextcloud-app.md, "CORS for friends"). Revoking the link deletes the share. The OCS API answers the app only on a phone (app password) or on the page inside Nextcloud; the web app on another address cannot make a drop (no CORS on OCS) and falls back.
- **S3**: a presigned POST policy valid one year, limited to the link's inbox prefix (`<prefix>inbox/<link id>/`) and to 8 KB per file; the bucket's CORS must allow `POST` from the web app's address. A policy cannot be withdrawn: after a revocation, uploads to that prefix are possible until it expires, but they are no longer read.
- **Otherwise** (generic WebDAV, SFTP, hosted storage, HTTPS only), or when the upload fails: **"Send my suggestion"**: the page gives a suggestion link `https://<web app>/s#<sealed suggestion>` that the person sends me (message, email). Opening it on one of my devices (or pasting it in Suggestions) stores it in the link's inbox on my storage, so that all my devices see it. A link sealed for a revoked link or another person's list is refused.

My app reads the inbox of every live personal link at each sync (at most 50 files per inbox per pass; files not sealed to the inbox key, too big or malformed are deleted). The list shows **"Suggestions (N) — via Léa's link"**; per suggestion: **"Add to my list"** (a place opens the usual add screen with its words searched, its "already in my places" marks, and puts the saved place in the list; a comment is added to my comment on the place, after I edit it) or **"Refuse"**. Either way the suggestion's file is deleted. Nothing enters the list without my action.

Accepted limitations: the host of my storage sees how many suggestion files arrive and when (their content is sealed), and friends who read my folder can list them; an S3 policy cannot enforce a count (only the size); suggestion links received on a phone are pasted in Suggestions (the `/s` route opens on the web app).

### Viewing without the app

- **Public list, public page** (first choice): the web app has a read-only page, `https://<web app>/v#<file>`, where the fragment is the address of the public GeoJSON file (base64url; after the `#`, so it never reaches the web app's server). The page needs no identity, storage or local database and creates nothing in the visitor's browser; it reads the file with a plain anonymous GET (no credentials, no referrer, never cached by the service worker), validates it defensively (bounded sizes, cleaned strings, invalid features skipped), and shows its lists (switcher), the author's pins on the app's base map, a compact card (name, tags when published, public comment, address and hours when present, Directions) and "Get TrianguLair" (the web app's own address). The OpenStreetMap / ODbL credit is shown; `noindex`; no tracking. The visitor's browser reads the file, so the storage must allow the web app's address or `*` on the public path (CORS); the page explains the error otherwise (no file, password, login page, CORS). The share screen offers it first, with its QR code.
- **Public list, uMap** (second choice): already published as plaintext GeoJSON on the author's storage; the app offers a "View on uMap" link, which opens the list on a uMap web map (public instance of OpenStreetMap France or another instance). uMap reads remote data, going through its server if needed, which avoids CORS issues, and updates when the file changes. The author's colors are included in the GeoJSON in a form that uMap can read, at least in part.
- **Privacy of public lists** (0.9.0-beta.49): **one file per public list**, `public/<name>.geojson`, whose name is 43 characters of BLAKE2b over the author's owner key and the list id (128 random bits), so it cannot be found from the read address alone. Each list's file holds that list only (its definition and its publishable places), never another list nor a list of the author's lists, and **no name of the author**: the page, the page title, the file and uMap show the list's own title only. "Show my first name" (French « Afficher mon prénom »), per list and off by default, adds the profile name to that list's file only (kept in the vault's publish preferences, so the same on all my devices; an older device that rewrites them drops it, which hides the name). A list's page link, its uMap link and its "Follow" link all lead to that list only. The file names the author's identity key (a public key, not a name), which in-app followers check against the signed index.
- **The index-listed file is a manifest**: `public/lists.geojson` (the frozen signed index has a single `public` entry) is `{"triangulair":{"kind":"public-lists","version":2,"owner":…,"files":[…],"lists":[…]},"features":[…]}`: `files` are the hashes of the per-list files, sorted and padded to a power of two (at least 4) with dummy hashes derived from the vault data key (so every device writes the same, and they do not tell how many lists there are). An app following a public list by its link reads the manifest (verified against the index), then the list's own file, accepted only if its hash is in `files`. **Compatibility**: "Follow" links of earlier versions name their list and keep working (that list only). Page and uMap links of earlier versions point at `lists.geojson` and name no list: while the author has exactly one public list, the manifest also carries that list (without the name), so they keep working; with several, it carries none and the page says "This link is from an earlier version… ask for the list's new link". Files of lists no longer public are deleted at the next publication (from the storage's listing where it has one). Accepted limitations: whoever saved the earlier all-lists file knows the ids of the lists in it, so they can find those lists' new files; an older app version on another of my devices still writes the earlier all-lists file (with the name) when it publishes, until a newer device publishes again; app versions before 0.9.0-beta.49 cannot follow public lists of a newer author (they ask to update).
- **Layout of public pages** (0.9.0-beta.50): on large screens the header (title, details, lists, a compact "Map / List" control, the page's buttons) and the footer are centred and at most 960 px wide; the map stays full width below. The storage's address (host or domain) is never shown on a public page, not even when the file cannot be read. "Get TrianguLair" says "The private app to keep and share your favourite places."
- **Comments on public pages**: tapping a place shows the list owner's comment for it when that comment is marked "Public"; a "Friends" or "Only me" comment is never in a public file, so never on the page (the same in the app for a followed public list).
- **"Link-only" list**: encrypted, therefore unreadable by uMap; the link opens the app if it is installed, otherwise the store page.
- Accepted limitations: uMap's own rendering (not our pins or our filters); the uMap server sees the data, which is not a problem for a public list. Since uMap 3.8.0 the `dataUrl` link can fail (uMap calls its proxy without a cache time); the share screen explains the manual import (remote data, proxy on).

In v2, if encrypted sharing outside the app is missing: a custom static web page that decrypts in the browser (key in the URL fragment), with map, list, place cards and calls to install the app; hosted on the author's storage when it can serve web pages, or on static hosting run by the project (CORS reading to be verified, especially for Nextcloud).

### Editing and deleting

Editing:

- Everything is edited from the card (tags, comment, status, price, photos, sharing, geometry of a zone); the change goes out at the next sync.
- **My name for a place**: in Edit, the name field. A place linked to OpenStreetMap keeps its OSM name; mine (`customName` of my save) is shown instead wherever I see the place (card, pins, list, search, my lists, export) and is the name my friends and my lists receive for my save; "Use the OpenStreetMap name" removes it. My own point (not linked to OSM) is renamed itself.
- **Cuisine as sub-tags**: when OpenStreetMap gives a place's `cuisine` (a `;` list such as `italian;pizza`), Edit offers to add it as sub-tags of my tag for its category (the tag mapped to its OSM category, else my "Restaurant" tag for an eating place): names in my language from a table of the common values ("Italian" / "Italienne"), else the value made readable; an existing sub-tag of that name (in either language) is reused, one already on the place is left out; nothing is added without my tap. The bulk tool below offers "Add cuisines to N restaurants" the same way, listing them first.
- At friends', only meaningful changes appear in What's new (new comment, switch to "tried" or "favorite", new photo), not minor touch-ups (color of a tag, fixing a typo).
- Two devices editing the same place are merged automatically (CRDT); if one deletes while the other edits, the deletion wins, and the place remains recoverable from the trash.

Deleting:

| Action | On my side | On my friends' side |
| --- | --- | --- |
| Delete a place, a zone or a comment | Trash for 30 days, synchronized across my devices and restorable | Disappears from their cache at the next sync |
| Remove a friend's access to a place or a list | Nothing changes | Disappears from their cache at their next sync |
| Delete a list | The places remain, only the list disappears | The link displays "This list no longer exists" |
| Remove a friend | Their places disappear from my cache, they lose all their access | They no longer see my updates |
| Delete all my content | Local erasure and of all files on the storage | Their apps erase my content from their cache |

Mechanics:

- A deletion leaves a signed marker (identifier and date) in a pack; friends' apps erase the corresponding item from their cache.
- Safety net: the index lists all existing items; an app that returns after a long absence erases from its cache everything that no longer appears in it, even if the markers have been purged in the meantime (they are kept for six months).
- Deleting all your content: the app erases the files from the storage, but leaves for a few months a signed "content deleted" marker so that friends' apps empty their cache, then removes it. The recovery kit then becomes useless, which the app indicates.
- If I have added to my places a place seen at a friend's, my record is independent: it remains if the friend deletes theirs.
- Discreet reminder when removing access: the content disappears from the friend's app at their next sync, but a deliberately made copy (screenshot) cannot be taken back.

### Importing your places

Import is primarily meant to bring over users from Mapstr, Pin Drop or Google Maps without re-entering anything; it is therefore part of the MVP.

| Source | Format | Status |
| --- | --- | --- |
| Google Maps | Google Takeout (GeoJSON, CSV) | Known format |
| Mapstr | ZIP export: `mapstr.csv` (`date,name,address,icon,userComment,rating,tags,photos`: US dates, `#`-separated tags, photo URLs, no coordinates) and `mapstr.geojson` (points with `name`, `address`, `icon`, `userComment`, `tags` as `{name, color}`) | Known format (checked on a real export, T-009); the CSV or the GeoJSON alone is accepted too. Whether the export needs the paid plan is not known |
| Pin Drop | One JSON file: `data` mixing `tag` (`id`, `name`, `color`, `icon`), `pin` (`name`, `lat`, `lng`, `description`, `tag_ids`, `date_dropped`, `favourite`, `wishList`, `isSecret`, `address`, `media`/`heroImage` photos on Pin Drop's server) and `message` items | Known format (checked on a real export, T-009). Secret pins are imported private; photos are downloaded only if asked in the preview |
| Other apps, spreadsheets | Generic CSV, with a column-mapping wizard (name, coordinates or address, note, tags) | — |
| This app | GeoJSON | Known format |

Processing:

- Each imported place is matched to an OpenStreetMap place by its name and position, or by its address. Confident matches are automatic; doubtful ones are presented for validation, on the map; with no match, the place becomes a manually placed point.
- The source's tags become my tags, with their colors if the export contains them; notes become comments; known statuses (tried, to try) are carried over.
- The source's rating becomes my rating (1 to 5 stars). Mapstr does not document its scale, so it is decided per file: ratings up to 5 are stars (decimals rounded); a file with ratings above 5 but none above 10 rates out of 10, and each rating is halved and rounded; `0` means "not rated"; anything else is left out and counted in the preview. A place already in my places gets the rating only if it has none, even when I do not merge the file into it, and undoing the import removes it again; re-importing the same file changes nothing.
- No duplicates: re-importing a file or importing from two sources never creates a place twice. Rows of one file for the same place are folded; a place already in my places (same OSM object, or same name within about 50 m) is shown as "already in my places" and left as it is, unless I choose to add the file's tags and comments to it.
- A tag of the source that is really a status ("À essayer", "to try") becomes the status. Practical criteria (terrace, vegetarian, takeaway) come from OpenStreetMap, so such tags stay tags.
- Places that may no longer exist according to OpenStreetMap (the matched object carries a closed signal of "Closed place detection", or the source gives a category and OSM has no place of that name nearby) are counted in the preview; I keep them, flagged "maybe closed", or leave them out. Nothing is dropped silently.
- Final summary: number of places imported, linked to OSM, to check, ignored; import can be undone in one gesture for a few days.
- Network: matching a large file takes minutes, not hours, while staying light on the public OSM servers. Only a small area around each place is asked for, and many such areas go in one Overpass query (about 40 per query: 500 places spread over 200 towns take about 13 queries). Two queries run at a time, on two different servers; a busy or failing server (rate limit, error, no answer within 30 s) is skipped at once for the next one and set aside for a while. A query that fails on every server is tried once more at the end; its places then become manual points "to check". Places without coordinates are searched by name with Photon, two at a time. The progress shows the places matched so far ("120 of 505 places").

### Simple and detailed form

My part of a place is edited in a **simple form** by default; the **detailed form** is a setting (Settings › Place form; it follows the account, see "Settings that follow the account").

- Always shown when editing: the name, my tags, my comment, ♥ "Favourite" (one toggle), "Not tested yet" (a toggle, off by default: a place of mine is "tested" unless I say otherwise), sharing (private or shared with friends) and "Add a photo".
- Shown only when filled: my star rating, price level, comment visibility (other than the default), the lists and community maps the place is in. Empty ones take no space. "More details" on a place shows them all for that place (with the full status choice); the detailed form shows them all everywhere.
- Status model: the stored status does not change (`to_try`, `tried`, `favorite` or none), so older versions and friends read and write the same values. "Not tested yet" is `to_try`, ♥ is `favorite`, `tried` and no status are both "tested"; the two toggles exclude each other, and turning them off stores no status. No data is migrated; an imported "to try" or "want to go" is "Not tested yet".
- The card in read mode shows only what exists: my comment, photos, tags, ♥, a "Not tested yet" badge, my rating and price when set, plus the OpenStreetMap information. A hotel's official classification (`stars=*`) is shown as information, apart from my rating.
- On the map, a place of mine not tested yet has a small dashed badge on its pin; the filter panel has "Not tested yet" among my statuses.

### Spreadsheet export and re-import

My places can be edited in bulk in a spreadsheet application and brought back (Settings › Advanced › Spreadsheet, or "Spreadsheet" in "Edit these N places…", the places the filters show).

- Export: all my places, those the current filter shows, or the selection; optionally only those without a comment. As .xlsx or CSV (UTF-8), one row per place, columns `id` (the stable place id), `name`, `custom_name`, `category`, `tags` (paths "Parent › Child" separated by "; "), `comment`, `comment_lang` (its BCP-47 code: `fr`, `en`, `en-GB`…), one `comment (xx)` column per language of a version of the comment among the exported places and per app language (empty, to fill), `favorite`, `not_tested`, in the detailed form also `rating`, `price`, `status`; then `address`, `latitude`, `longitude`, `osm_url`, `existence`, `created_at`, `updated_at`. Saved through the share sheet (phones) or downloaded (web).
- Re-import: the file is read by its header (columns in any order, missing or extra columns, a few French names accepted); rows are matched to my places by `id`. The preview lists, per place, only the fields that changed (name, comment, tags, favourite, not tested, status, rating, price, and the position of my own points: an OpenStreetMap place keeps its OpenStreetMap position), each row ticked, with select all / none. Only the ticked rows are applied, in one change of my document. A missing column changes nothing; an empty cell in a present column clears the value.
- Languages: `comment_lang` (also "comment language", "langue du commentaire", "lang") sets the comment's language; each `comment (xx)` column (also "commentaire (xx)", "comment_xx") sets, replaces or clears my version in that language, within the limits of the versions (at most 6, 5,000 characters each). When the comment changed in the file but a version did not, that version is marked "possibly outdated" (shown in the preview; the mark is cleared when the version is written again; older apps keep it as an unknown key). Invalid language codes (in a header or a cell) are ignored and listed as warnings in the preview.
- No place is ever deleted. Rows whose id is not one of my places, with a name and a position, can be created as new places (off by default); others are ignored and counted.
- Tags in cells are matched to my tags by their path, then by a label that only one tag has; missing ones are created under the given parent (created too when missing).
- The whole import can be undone in one gesture for a few days (fields and tags as they were; places and tags it created go to the trash).
- The .xlsx is written and read by a small built-in Office Open XML reader and writer on top of fflate (MIT), within the import's size limits; no spreadsheet library is bundled.

### Closed place detection

A background task rechecks every saved place once a month, and also when its place card is opened if the last check is more than a month old. It marks the place "maybe closed" at the first signal; the user confirms, and nothing is deleted automatically.

Signals detected:

| Source | Signal | Reliability |
| --- | --- | --- |
| OpenStreetMap | Object deleted from the database: only when the OSM API answers 410 Gone for it (or shows it `visible: false`). An element an Overpass answer leaves out is asked to the OSM API; an empty, partial or failed answer, an OSM API error, timeout or rate limit, or a 404 says nothing (the check is inconclusive, the place keeps its state and is asked again at the next run) | High |
| OpenStreetMap | Moved or redrawn: deleted (410), and an object with the same name and kind of place stands within 50 m (a node merged into its building, a place redrawn under a new id). Not a closure: the card shows « Déplacé ou redessiné sur OpenStreetMap » with « Relier au nouveau » (one tap, Undo; never linked by itself) | — |
| OpenStreetMap | Tag switched to a lifecycle prefix: `disused:shop`, `was:amenity`, `abandoned:` | High |
| OpenStreetMap | Name or category changed at the same location (new business) | Medium |
| OpenStreetMap | Opening hours removed | Low |
| OpenStreetMap | Temporarily closed: opening hours `off`/`closed` (low), an `opening_date` still ahead, construction tags (`construction:amenity=*`, `amenity=construction`, `building=construction`), or a `disused:` main tag with a note or description about works or a reopening (medium); shown as "Temporarily closed — reopening planned on <opening_date>". `was:`, `abandoned:`, `demolished:`, `razed:`, a vacant shop, a past `end_date` or a deleted object stay "closed or gone" | Low / medium |
| OpenStreetMap | At import: no OSM place of that name near the position the source gives, although it gives a category | Low |
| Users | You or a friend report "closed" | Medium, high from 2 reports |
| Friends | A friend's "closed" report, read from their shared content | Medium |

What happens next:

1. The place gets a "maybe closed" badge on the map and in the list, with the reason and the date of the signal.
2. When the app is opened, a grouped notice (at most once a month) lists the places concerned.
3. The card asks one question with two answers, « Il est fermé » / « Il est ouvert », and a discreet « Plus tard » (folds the question, nothing stored), above one small line « Vérifier : OpenStreetMap – Google Maps »; nothing else is repeated below it. For a temporary closure the question is « Est-il toujours fermé ? », and « Il est fermé » answers it without changing anything (as "Got it" did). "Moved" (with the new address) stays possible. Every answer is stored with a fingerprint of the OSM tags the signals come from (main, lifecycle and construction tags, name, hours, `opening_date`, `end_date`; not `check_date` or notes): the same flag is never raised again until those tags change. "I saw it open" answers it too.
4. A closed place stays in the history with its comments, hidden by default through the status filter; it is removed from public lists.
5. If the information comes from a user and not from OSM, the app offers to correct it in OpenStreetMap, which benefits everyone.

Technical side: the app itself queries the Overpass API, in small batches of identifiers when the app is opened, at most once a month per place; a very light load for OSM services. "Not found in OpenStreetMap" flags raised before 0.9.0-beta.66 (from an element missing in an Overpass answer, never confirmed) are checked again at once: they go, with their What's new and "To handle" entries, as soon as OpenStreetMap answers the element is there; a closure I confirmed stays.

### Existence of a place

Each place of mine may have an existence status, on its card and in the "To check on site" filter. **A place not linked to OpenStreetMap has none by default** (no status line, no "I saw it open", no checks, no "Add to OpenStreetMap" on the card: a home or a friend's flat is not a public place); it gets one only when the OpenStreetMap review I ran found nothing for it, or when I answered "Not on OpenStreetMap" for a public place. Closure signs count only for a linked place.

**Personal place vs not on OpenStreetMap** (two save fields, synced): `osmAbsentAt`, not found on / not on OpenStreetMap (the automatic matching and the weekly re-check never propose it again); `personal`, true only when I chose "Personal place (not a public place)" (the card's "⋯ More", manage mode; `osmAbsentAt` is set with it), false when I said it is a public place, absent when not decided. Everything that means "a private place" follows `personal`: no Google Maps link (the discreet one and the existence line's), no OpenStreetMap linking or re-check, no existence line or "I saw it open", no "Add to OpenStreetMap". The review's and the picker's "Not on OpenStreetMap" set only `osmAbsentAt` (and `personal` false, unless I chose "Personal place"): the place stays public. Before 0.9.0-beta.64 that answer also made the place personal, so a save with `osmAbsentAt` and no `personal` is treated as personal until I decide, never reclassified by itself: Settings › Advanced › My places › « Lieux personnels (N) » lists my places treated as personal (name, tags, town; the undecided ones first, under « Marqués lors d'une revue OpenStreetMap : vérifiez ceux qui sont des lieux publics »), each with « C'est un lieu public » (`personal` false, still not on OpenStreetMap) or « Garder personnel » (`personal` true); What's new shows « N lieux marqués personnels à vérifier » under "To handle" while undecided ones are left, until handled or ignored (once for all my devices). Friends: a place I treat as personal goes in friends' packs with `personal: true` (places minor 9; an older reader reads the pack without it, as before); a friend's app shows no Google Maps link on it when it is not one of its own places.

- **Exists**: linked to OpenStreetMap, no sign of a closure.
- **Closed or gone**: from the closed-place check above (lifecycle prefixes `disused:`, `was:`, `abandoned:`, `demolished:`, `razed:`, the object deleted, a vacant shop…), or confirmed closed.
- **Temporarily closed** (with "reopening planned on <date>" when OSM gives an `opening_date`): from the temporary signals above, also after "Got it"; never "to check on site".
- **Not found — to check**: not linked, and the review I ran found nothing for it, unless I marked it "Not on OpenStreetMap" (one-by-one review, "Link to OpenStreetMap…" picker) or "Personal place (not a public place)" (the card's "⋯ More", manage mode), or kept it as my point. That mark is stored on my save (`osmAbsentAt`), synced to my devices: the place then has no existence status at all, and the automatic matching and the weekly re-check never propose it again until "It is a public place" / "Propose again".
- **Not on OpenStreetMap** (« Pas sur OpenStreetMap »): not linked, and I answered "Not on OpenStreetMap" for a public place: the line reads « Pas sur OpenStreetMap · Ajouter à OpenStreetMap – Google Maps » (small links, the same style as « OpenStreetMap – Google Maps »; "Add to OpenStreetMap" opens its form there, on my own places only); never "to check on site", no "I saw it open".
- **Seen on site on <date>**: "I saw it open" on the card, offered only while the existence is in doubt (closed or gone, temporarily closed, not found — to check) (my save's `seenOpenAt`, shared with my friends in the places pack, `seen_open`, minor 4); it wins over a closure sign older than it.

"To check on site" lists the linked places closed or gone (not confirmed) and the unlinked places the review found nothing for (not marked personal / not on OpenStreetMap) and never seen open. "Check on Google Maps" (doubtful cases only) searches the place's name, and address when known, anchored at its saved position (`/maps/search/<name>/@lat,lon,17z`; a nameless place: its position), never around where I am. Once a week, while the app is open and online, a small batch of my places not linked (never those marked "Not on OpenStreetMap") is searched again with the bulk matching engine; those now found are proposed in the review and listed in What's new. Linked places now closed are flagged by the monthly check, also in What's new.

"Add to OpenStreetMap" (a place of mine not linked: in the card's "⋯ More" in manage mode, and in the review for a place not found): an anonymous OSM note at its position, the exact text shown before it is sent, in the usual style of mapping apps' notes: « Lieu manquant : restaurant « Paulownia », à cet emplacement. Je l'ai vu sur place. », the suggested tags one per line (its OSM category as saved, `name=`; nothing else: no address or hours, which may not come from me), the same sentence in English when the app's language is another one (« Missing place: restaurant "Paulownia" at this location, seen on site. »), then `#TrianguLair`; no comment, no friend, no personal data. Or the iD editor opened there; always with the reminder to add only what I know first hand, never anything copied from Google Maps or another proprietary map. The review and the picker also offer "Delete this place" (the usual trash, with its undo).

### Place card: info, photos, opening hours

When a place is added, the app fetches everything available from free sources and caches it; empty fields are simply hidden.

| Data | Source | Note |
| --- | --- | --- |
| Category, cuisine, address | OpenStreetMap | Determines the default icon |
| Phone, website, e-mail, social networks | OpenStreetMap | Direct action buttons (call, open the website) |
| Opening hours | OpenStreetMap (`opening_hours`) | Interpreted with the opening\_hours.js library: "Open, closes at 10 pm", public holidays, and the "open now" filter |
| Accessibility, terrace, Wi-Fi, vegetarian | OpenStreetMap | Shown as pictograms |
| User photos | You and your friends | Shown first; visible according to the place's visibility, except my photos marked "Only me" (private photos: for my devices only, even on a shared place) |
| Photos of the place | Wikimedia Commons, only files explicitly tied to the OSM object: a `wikimedia_commons=File:…` tag, or the image (P18) of the Wikidata item its `wikidata` tag names | Free photos, with the author's credit, the license, a link to the file page and how the file is tied to the place; no request for a place without such a tag |
| Description | Wikipedia via Wikidata, if the article exists | Mainly for monuments and museums |

No photos are fetched from Google or from the businesses' websites: they are protected by copyright. No street-level imagery either (Panoramax, Mapillary, KartaView, an `image=` link to one of them): it shows the street, not the place. `image=` values and Commons categories are never read, as they often point to such pictures or to unrelated files. Opening hours and info are refreshed at the same time as the monthly closure check.

### Filters based on source data

The practical filters rely on OpenStreetMap fields; each place category has its own set of filters.

| Category | Filter | OSM field | Display |
| --- | --- | --- | --- |
| All | Open now / open at a chosen time | `opening_hours` | "Open, closes at 10 pm"; public holidays handled |
| Restaurants, bars, cafés | Happy hour in progress | `happy_hours` | "Happy hour until 8 pm" |
| Restaurants, bars, cafés | Terrace | `outdoor_seating=yes` | Yes / no / unknown |
| Restaurants | Type of cuisine | `cuisine` (several values possible) | Sub-filters: burger, Italian, Chinese, Indian, regional… |
| Restaurants, shops | Diet | `diet:vegetarian`, `diet:vegan`, `diet:gluten_free`, `diet:halal`, `diet:kosher` | "Options" or "exclusively" depending on the value (yes / only) |
| Restaurants | Reservation | `reservation` | Recommended, required, possible, no |
| Museums, monuments, sites | Open now | `opening_hours` | As above |
| Museums, monuments, sites | Free / paid admission | `fee` | Free / paid / unknown |
| Museums, monuments, sites | Admission price | `charge` (e.g. "12 EUR") | Amount shown in the place card, "under €X" filter when it is filled in |
| Museums | Type of museum | `museum` (art, history, science…) | Sub-filters |
| Shops | Open now | `opening_hours` | As above |
| Shops | Type of shop | `shop` (bookshop, clothing, cheesemonger…) | Sub-filters |
| Shops | Second-hand, organic | `second_hand`, `organic` | Yes / no / unknown |

Price level for restaurants and bars: absent from OSM (a tag proposal was abandoned), so it is entered by the user from € to €€€€, with the friends' average when they have filled it in.

Common rules:

- A filter only appears if enough displayed places have the information, with their count.
- A place without the information is not silently excluded: it is counted in an "unknown info" group, and treated like places outside the filter (faded in the list, not on the map).
- The place card offers to fill in missing information, and to contribute it to OpenStreetMap if the user wishes.

### Zones

A zone can be saved instead of a point: it has the same tags, notes, photos, visibility and filters as a place, and is displayed as a filled area or a line in the color of its tag, with a badge at its center.

One way to create one: **a polygon by points**. Place the vertices one by one, tap the first point to close, then move or add points. Geometry: a polygon (user input, sharp outline).

**Edit shape** (card of a zone of mine, not from OSM, not a friend's): the same editor on the current geometry: move a point, tap an edge to add one, remove one, undo, move the whole zone; a multi-part zone one part at a time (the largest first, the others kept); a line (street, quay) as an open path of at least 2 points, or converted to an area. Saved on my save like other fields (synced); the badge position follows.

Creating a zone from an OSM neighborhood, from street segments or by painting with a finger was removed. Zones made that way before stay as they are: shown, filtered, shared, exported and listed like any other zone.

Display:

- Zone: transparent fill (about 20%) with a 2.5 px outline in the color of the main tag. Painted zone (fuzzy outline): no outline, but a gradient edge in three rings of decreasing opacity, to signal an approximate boundary.
- Street segment (zones made that way before): thick transparent line along the street, with a thin solid line at the center.
- Zone icon: a square badge with rounded corners (same size, colors, icon, border and multi-tag bands as pins), but without a tip, to signal an area and not a precise point. It is placed at the most central point inside the shape (even for an L-shaped or crescent-shaped one), and at the middle of the longest segment for a street. When zoomed out, only the badge remains.
- Outside the filter, the zone fades like pins.
- A zone's card also lists the places saved inside it (your own and those of visible friends).
- No opening hours or closure detection for a zone.

Technical: the local database (SQLite with a spatial extension) accepts a point, line or polygon, with an edge indicator (sharp / fuzzy; fuzzy only for zones painted before painting was removed). In exports as in shared packs, the zone is a GeoJSON Polygon, LineString or MultiLineString object (several segments).

### Community maps

A community map is a map many people edit together, like a wiki ("cartes communautaires"): anyone with its link can follow it, and contribute under a pseudonym; every change is signed by its author; the creator (and the moderators they name) can undo anyone's contributions. It keeps the app's principles: local-first, end-to-end encrypted, no server of the project's own, everyone writes only to their own storage.

**Creating.** "New community map" (Friends › Community maps) asks for a name and my pseudonym in the map. It needs a storage (my feed is published there). The map gets a random identifier and a **map key** (an X25519 key pair); its link `https://<app>/c#…` carries the creator's public key, the map identifier, the map key's secret and the creator's certified read address, after `#` (never sent to a server). The map's screen shows the link, its QR code and Share / Copy, like an invitation.

**Following** (read only). Opening the link shows a preview after a tap (name, number of places and contributors), then "Follow this map": no account, no request, nothing written anywhere but my own document (so all my devices follow it). Its places show exactly like friends' places: one place per map place in the "Whose places" chips and filters (the map counts as one source, named after it), the same card with every contributor's review at the top under their pseudonym ("Alice · Bouchons de Lyon"), the map's tags mapped into my tags like a friend's, full-colour pins whose dot in the map's colour is a ring (the community mark), and "Add to my places", which copies them like a friend's place. "Stop following" hides the map; places I copied stay mine.

**One way only.** A map's places can show among mine (filters, pins, cards), never mine in the map: the map's screen, its **Recent changes** (built from the map's feeds only: who added, renamed, moved, tagged or reviewed which place, newest first) and every feed hold only what was explicitly put in the map (by "In the map …", a list made as a community map, or another contributor). My feed is built from my community operations alone (never from my places, tags, lists or document updates) and sealed to the map key only. "Show only this map" hides my places, and a place that is mine and also in the map then shows what the map says, not my name, tags or comment. My own alerts in What's new ("Your place … may no longer exist") are about my places, not the map's.

**Without the app or an account** (0.9.0-beta.49). On the web, a map link opened in a browser with no identity goes to the map's **public page**, `https://<app>/v#c.<map link>` (the map key stays after the `#`): read-only, like a public list's page, it reads the map's feeds anonymously at the contributors' read addresses, opens them with the map key of the link, and shows the map's places on the base map with their contributors' comments (pseudonym and comment), and its recent changes; nothing is created in the browser. **"Contribute"** explains the three steps: install the web app (the browser's own way, explained), create an identity, and **save the recovery kit**, which is mandatory before contributing ("without your kit, your contributions will be lost if you change devices"); "Install and contribute" opens the app's first launch with the map's link kept (secret store) and opens the map's preview once the identity exists. In the app, "Contribute" on a map is disabled until the recovery kit is saved, with that explanation and "Save my recovery kit".

**Suggestions without an account** (0.9.0-beta.50, inline since the release after it). The public page is the **map only** (no "Map / List" toggle, no list, no buttons above it; "Recent changes" is a discreet link, and "Contribute with the app" with its three steps is in the footer's "Get TrianguLair"). Like the app's map, a visitor with no identity and nothing installed contributes inline: a **long press** (or a right click) on an empty spot of the map, or a tap on a named place of the base map (its name filled in), opens **"Add a place here"** (French « Ajouter un lieu ici ») at that spot; a place's card has **"Add a comment"** (« Ajouter un commentaire »). A **pseudonym is required** (self-declared, never checked; the browser remembers it for next time). A place has its name, an optional address and an optional comment.

**Waiting, for their sender only.** What this browser sent and the moderators have not processed yet is shown to this visitor only (from the browser's own copy; nothing published): a suggested place as a lighter pin with a **dashed outline**, whose card says "Awaiting approval" (« En attente de validation ») with "Edit" and "Withdraw"; a comment in its place's card, under "Zoé (no account)", with the same label and actions. Once its id is in a moderator's published `done` list, the page looks for it in the published map: an added place under the visitor's pseudonym within 150 m of the suggested position, or a comment under that pseudonym on that place, means **accepted** (the copy is forgotten; it now shows like any community content); none means **refused**: "Not accepted by the moderators: …" (« Refusée par les modérateurs ») is shown once, then the copy is forgotten. A withdrawn suggestion goes at once.

**What a contribution says** (the release after 0.9.0-beta.53). Contributors give what I give for my own places, within reason, with or without an account. **Category** (required for a new place, not for a comment): a picker of the map's categories, i.e. the tags its places carry, with their colours and icons as on the map, most used first, sub-tags as "Parent › Name", several allowed; plus « Autre » / "Other" (at most 40 characters), a new category the moderator maps to one of the map's when accepting, or keeps as a new tag. A place of the base map comes with its OpenStreetMap id and category, and the category is prefilled with the tag most of the map's places of that OSM category carry, when there is one. **Coup de cœur / À tester** ("To try"): two optional toggles, mutually exclusive, with the pins' bubbles (red heart, "?"); they are each contributor's own opinion (a `fav` on their review, one per contributor): a place's card shows the counts ("2 coups de cœur", "1 à tester") and each comment its author's bubble, like friends' favourites in the app; the pin shows the heart bubble when someone said coup de cœur, else "?" when someone said to try. In the app, a contributor's opinion shows like a friend's ♥ / not tested (their projected save's status). Under « Plus de détails » / "More details" (the public form keeps name, category and the toggles first): the comment (always public on the map), where it is, a **link** (http or https: website, Google Maps, OpenStreetMap…) and the place's **existence**: open, temporarily closed (a "×" bubble) or closed for good (not on the public page's map, as in the app); a comment may report a closure too. No photos. In the app, adding a place "In the map …" offers the map's categories (prefilled the same way) besides my tags, my ♥ / "Not tested yet" (published as coup de cœur / to try), and the link and existence under "More details"; a new place needs one of my tags or one of the map's categories. My review on the map's screen has the two toggles; editing a place there also edits its link and existence; places copied from mine carry my ♥ / "Not tested yet". In moderation ("Suggestions without an account"), each suggestion shows its category, « Autre », opinion, link and existence, "Edit then accept" edits them all, and "Accept" publishes them with the contribution (the tags with the map's colours and icons, the opinion with the visitor's review, the link and existence on the place). Format: community feeds minor 2 (`url` and `status` of `add`, the `info` operation for later changes of `url` / `status`, `fav` of `review`, which may be an opinion alone); earlier versions read them and ignore the new fields and operation. The sealed suggestion carries `x` (tags, « Autre », `fav`, `status`, OSM id and category; the link is the suggestion's own `url`), ignored by an earlier moderator app.

**Authors on public pages.** A comment shows its author's community pseudonym, or a visitor's pseudonym marked "(no account)"; never an initial (a pseudonym of one letter, such as "N."), nor a placeholder: no author line then.

**In the app**, until the creator or a moderator adds me, the places I add to a map (which only my app shows: I am pending) have the same dashed outline on the main map (not when the place is one of mine, which shows as my place), and a dashed row "Awaiting moderation" on the map's screen; once I am added they are ordinary places. The page seals the suggestion (`crypto_box_seal`, padded, at most 4 KB) to the **guest inbox key** of the creator and of each moderator who published one (at most 5 inboxes), and uploads one file to each one's drop: the drops of personal links (a Nextcloud upload-only share or an S3 POST policy of `inbox/<guest inbox id>/` on their own storage, at most 8 KB a file and 50 files an inbox; no new kind of drop). Without a drop, or when every upload fails, the page gives "Send my suggestion", a link (`/s#…`, sealed to the creator's inbox) that stores it in that inbox when its owner opens it. The creator's and moderators' apps make their guest inbox (key in their document, all their devices; key and drop published in their feed, `member.guest`, feed minor 1) when they open the map's screen. An inbox whose drop could not be made gets one later: on each opening of the map's screen and at most once per sync pass, with a growing delay after failures (1 minute up to 6 hours); a published drop is checked on opening and every 12 hours (its share still there and upload-only, an enforced expiry pushed back, an upload test that notifies nobody) and made again when gone. The map's screen says where it stands: « Boîte de dépôt prête » (with « … impose un mot de passe sur les liens publics : il est géré automatiquement » when so), or why not (public uploads off, links off, Nextcloud 28, the HTTP status, no answer), with « Réessayer »; the page's suggestion link comes with a short reason (no drop published, storage refused with its HTTP status, unreachable), never the storage's address. **Edit and withdraw while this browser remembers**: each suggestion carries a random id and a random token that only the visitor's browser keeps (localStorage, 90 days, at most 10 per map and 5 edits each); an edit or a withdrawal is a new file with the same id and token, applied by the moderators' apps only when the token matches the first message's; after the browser forgets, it cannot be changed any more. The creator's and moderators' apps read their guest inboxes in the background, at sync passes (at most every 3 minutes, and 20 seconds after the app comes back to the foreground), whether or not the map's screen was opened: each pending suggestion is an item of What's new « À traiter » (« Nouvelle suggestion de {pseudo} sur « {map} » », with the place or the comment), counted on the bell, the « Nouveautés » row and the app's icon, with « Accepter » / « Refuser » on the item and a tap opening the map's screen at that suggestion; a join request of a visitor who made an account is an item too (« {pseudo} demande à contribuer à « {map} » »). An item leaves when the suggestion is processed on any of my devices (its files leave my inbox, the `done` list is synced). The map's screen shows the creator and moderators **"Suggestions without an account (N)"** (French « Suggestions sans compte »): the pseudonym, the suggestion (marked when its author edited it), "Accept", "Edit then accept", "Refuse". Accepting writes ordinary operations to the moderator's own feed (signed by them, counted like their contributions, undoable like them), marked `g` with the visitor's pseudonym: the place's history, recent changes and the review show "Zoé (no account)"; a place already in the map (the duplicate rule) gets the comment as the visitor's review instead of a second place. Each processed suggestion's id goes into the moderator's published `done` list (the 200 newest): the other moderators' apps drop their copy, and the visitor's page shows it as processed. The creator turns the feature off or on (on by default; `admin.guests: false`); off, the page offers nothing and moderators make no inbox. The account path (identity, mandatory recovery kit, join request) stays as it is.

**Keeping them with an account** (0.9.0-beta.54). After a suggestion is sent, and on each suggestion waiting, the page offers discreetly **"Create an account to keep your contributions and make your own lists"** (« Créer un compte pour garder vos contributions et faire vos propres listes »): on a Nextcloud that takes account requests, straight to "Ask for an account on this server" with the pseudonym filled in and "Install and keep my data where I want" as the second choice; elsewhere, the app's first launch. The browser also keeps the map's link and the tokens of its approved suggestions. When an account is made **in that same browser** (the hosted invitation, or a first launch on the same origin; the profile's first name is filled in with the pseudonym), once the recovery kit is saved and a storage is there, the app takes over what the browser kept, for each map: it subscribes and contributes under the pseudonym; it **claims** every token (the suggestions a moderator accepted, or accepts later, become mine); each suggestion still waiting is withdrawn from the moderators' inboxes and becomes my own contribution (pending until I am admitted, then counted; edited or withdrawn in the app like any other; one that cannot be withdrawn because no drop answered stays as it was in the browser); my join request goes to the creator's and moderators' guest inboxes (`op: "join"`), with the admission ticket of an account request accepted "also as contributor" (admitted at once, by the next pass of that administrator's app; the ticket is used once and expires after 30 days); without a ticket, the moderators see "“{name}” made an account and asks to contribute" with "Admit as contributor" / "Ignore". Then the browser's tokens, ticket and link are forgotten. **Claims**: an accepted suggestion's operations carry `gk`, an Ed25519 public key derived from its token (`BLAKE2b("TLGC1\n" + token)` as seed), which only the visitor's browser and the inboxes' holders know; the account publishes in its own feed `member.claims` = [{`k`: gk, `s`: the signature by that key of `"TLGC1\n<map uuid>\n<its identity key>"`}] (feed minor 3, at most 200). Readers count a claim from a feed that counts (an admitted, not excluded contributor, or my own) whose signature verifies: the place's history, recent changes and the review then show the account's pseudonym (not "(no account)"), and on my devices the claimed review is mine ("(you, before your account)" in recent changes). Nobody can claim without the token, and a claim copied into another feed names another identity key, so it does not verify; a key claimed by two accounts (a shared token) counts for neither.

**The map's screen** shows only what belongs to the map: its places with their contributors' comments (a place opens its details: who added it, my review in the map, editing, its tags in the map, its history), its recent changes, "What I contribute", contributing, its link, moderation for the creator and moderators, and following. Nothing of my own places, filters or lists. On the main map, a place of the map that is one of my places (added or reviewed from it) shows only as my place, with "Also in the map …" (the map's own tags and information are there only), and its contributors' comments with the other comments at the top of the card (mine first, then friends', then the map's contributors', accepted suggestions without an account included). My own contributions to a map are never shown as another person: my reviews (my member key, the same on all my devices), the suggestions I sent without an account and claimed, and accepted suggestions whose token my browser still holds; the same text as my comment shows once, a different one as one discreet line under my comment ("In the map “M”: …"). One contributor key is one person, whatever their (even one-letter) pseudonym; another place of the map shows like a friend's place, with the map's mark on its pin and its contributors' comments with the other comments at the top of the card (mine first, then friends', then the map's), and one line "In the community map …" with "Open the map"; its tags, history and editing are on the map's screen. My own pins never carry a dot, even when friends or a map have the place too.

**Contributing.** On the map's screen, "Contribute" asks for a pseudonym, then shows my **contribution request** (`https://<app>/c#…` too: the map, my public key, my read address, and a proof that I hold the current map key), with its QR code, to send to the creator or a moderator; their app adds me as soon as they open it (open community). Until then only my own app shows my contributions. Contributors can, on any place of the map: add places (when adding a place, "Where" has "My places", checked by default, and one checkbox "In the map …" per map I contribute to, any combination, at least one: with my places too, my place is saved and my contribution added to each map checked in one go, linked to my place as a copy from a list, so its card shows "Also in the map …" once; my tags, comment and rating go with it, never an "Only me" comment, and a private place of mine goes into no map; the map's category follows from the place's OSM category in the map or from my tags of the same name, else the form asks for it. A map is listed only when the new place matches "What I contribute" to it: with "My places matching a filter", only when it matches the filter (zones, tags, categories, status, price), and then pre-checked; with "Selected by hand" or nothing chosen, always, unchecked; maps not listed are named under the choices. Community maps have no area of their own), edit its name, position, category, tags and OpenStreetMap link, and leave their review (comment and rating). **No duplicates**: adding a place that is already in the map (the same OpenStreetMap object, or within 50 m with a similar name: the import's merge rule) proposes "Add my review" instead.

**My places in a map: made like a list.** A community map is filled like a list, never from each card: the list editor (a saved filter or a manual selection, e.g. "Create a list with these N places…" from the Filters panel) offers the output "List" or "Community map"; "Community map" creates a new map (name and my pseudonym) or targets one I contribute to, and **copies** the places once. What goes: my name for each, its position or shape, category, OpenStreetMap link and my tags (by name and path), and my comment and rating as my review (never an "Only me" comment, nor any comment of a private place; private places never go, as in a list); status, price, sharing, lists and photos stay mine (no photos in community maps yet). **What I contribute**: on any map I contribute to (created by me or not), a section "What I contribute" (French « Ce que je contribue ») sets which of my places I contribute to it: "My places matching a filter" (« Mes lieux selon un filtre »: edit the filter in the list editor — tags, categories, status, price, zones — or take one of my saved filters) or "Selected by hand" (« Sélection à la main »: "Choose places to add" opens the list editor with that map as the output). This choice is mine only, never published: it is kept in my community entry of that map (`contrib` key of my document, so the same on all my devices; 0.9.0-beta.46 kept the filter on one device, which is read until I choose and then moved). With a filter, the map's screen shows how many of my places match and offers the ones not yet in the map (no link kept on my place to it, no place of the map with the same OpenStreetMap object or within 50 m with a similar name): "N of your places match and are not in the map yet", their names first, then "Add" — never added by themselves. Creating a map from the list editor only pre-fills this choice (its filter, or "by hand" for a selection). A place already in the map (the duplicate rule above) gets my review and missing tags instead of a second place, and the app says so. My document keeps the link between my place and the map's (all my devices, never published): the card of a place already in a map shows "Also in the map …" with "Update in the map" (my latest name, position, category, OpenStreetMap link — for a place I added — and tags; never my review there), "Replace my review in the map…" (with a preview of the current and new text), "Open in the map" (where I edit my review there) and "Remove from the map" (my review and my tags go; a place I added that nobody else touched goes too: my operations on it leave my feed). There is no automatic sync either way.

**Attribution and history.** Each participant publishes **their own feed**: the list of all their operations (add, set a field, add or remove a tag, review), each with its own identifier and date, plus their pseudonym. It is a pack sealed to the map key, listed in their signed index on their storage: the index signature (by a device certified by their master key) and the pack's hash in it sign every operation, and a pack is bound to its owner (nobody can republish someone else's feed under their name). Each place's card has its history: "Alice added it (12 Dec), Bob renamed it “…”, Chloé moved it", undone operations struck through and marked.

**Deleting a map** (creator only). On the map's screen, "Delete the map" (« Supprimer la carte ») asks once, with the map's name typed (as "Delete all my content" asks for a word): "Delete the map “{name}”? It will disappear for everyone. Places that people copied into their own places stay theirs." (« Supprimer la carte « {name} » ? Elle disparaîtra pour tout le monde. Les lieux que chacun a copiés dans ses propres lieux lui restent. »). The creator's feed of the map becomes a **tombstone** — `{"triangulair":{"kind":"community","version":1,"minor":2},"map","creator","member":{},"ops":[],"deleted":"<date>"}`, sealed to every map key so far — listed in the creator's signed index like the manifest it replaces, so it is signed by the creator's identity. My document keeps the map's entry cut down to its identity (creator, map, address, keys, name, `deleted`), so all my devices hide the map and keep publishing the tombstone; my operations, decisions and links to my places go, and my guest inbox (its pending suggestions under `inbox/<id>/` and its drop: the Nextcloud upload-only share; an S3 POST policy expires by itself) is removed from my storage, retried at each sync until done. Community maps have no other files: the public page reads the feeds. **Followers, contributors and moderators**: at their next read, a tombstone in the creator's own feed, under an index verified for the creator's key at the map's address, removes the map from their app (its places and reviews leave the cache; places they copied into their own places stay), What's new shows "The map “{name}” was deleted by its creator" (« La carte « {name} » a été supprimée par son créateur »), and their app deletes their own feed of the map (my next publication no longer lists it) and their guest inbox from their storage. `deleted` counts in the creator's feed only: in anyone else's feed it is ignored, and an index signed by someone else is refused as for any read. A missing index, a storage that does not answer, or a creator's index without the map's feed is never a deletion (the usual "could not be read" or "this link no longer works"). The **public page** of a deleted map says "This map has been deleted." (« Cette carte a été supprimée. ») and nothing else: no map, no suggestions without an account. Opening the link of a deleted map in the app says the same.

**The manifest.** The creator's feed carries the map's administration: its name, every map key so far (the last one current), the moderators, the contributors admitted (each with their read address), exclusions and undo rules. Moderators' feeds carry admissions, exclusions and undo rules of their own (never against the creator or another moderator); they count only while the creator lists them, and the creator re-admits the contributors of a moderator they remove.

**Reading and merging.** A reader reads the creator's feed at the address of the link, then the moderators' and the admitted contributors' feeds at the addresses of the manifest (each accepted only under an index signed for that contributor's key at that address, never older than the last one read), and merges them deterministically: a place exists from its first counted `add`; each field is last writer wins over the counted operations ordered by (date, author key, operation identifier); tags last writer wins per tag name; each contributor's latest review counts. Operations dated more than 24 hours ahead are ignored until then. Every reader holding the same feeds sees the same map.

**Moderation** (creator and moderators, on the map's screen):

- **Undo their contributions**, optionally **since a date** ("cut a branch"): an undo rule; that contributor's operations dated from then stop counting, so places go back to their state before those changes and places they added are hidden (with what others wrote on them).
- **Exclude**: every operation of that contributor stops counting, and their feed is no longer read; their requests can no longer add them.
- **Nothing is deleted**: operations stay in the feeds and in the history; "Restore" lifts an undo rule, "Let back in" lifts an exclusion, and the contributions count again.
- **New invitation link** (creator): a new map key. From the next publication every feed is sealed to it; admitted contributors receive it through the creator's feed, which is also sealed to each contributor's own per-map key; the old link no longer opens the map, and a request made with it is refused (its proof is checked against the current key). People who only follow the map need the new link (they are anonymous: nothing tells them apart from newcomers holding the old link).

Limits of this first version, shown in the app where they matter:

- No real time: contributions and moderation reach others at their next sync (or "Refresh" on the map's screen).
- Joining needs the creator or a moderator to open my request (there is no server to receive it).
- A contributor's own operations are dated by their device; an undo "since a date" misses operations they backdated (undoing all their contributions, or excluding them, does not).
- Contributors' personal photos are not part of the map yet (the place's OpenStreetMap and Wikimedia Commons photos show as on any place).
- At most 5,000 operations per contributor per map, and the creator's feed is sealed to the 255 most recently admitted contributors' keys (the others keep the map key they have, until a new link).
- An older version of the app on another of my devices does not know community feeds: it leaves them out of my index when it publishes, until a newer device of mine publishes again.

### v2 — advanced sharing

- [x] Collaborative lists with several authors (each writes to their own storage, the app merges): community maps, above
- [ ] Other storage options: Remote Storage, automatic publishing via Git
- [ ] Migration from one storage to another in one gesture
- [ ] History of granted accesses and automatic key renewal
- [ ] Home-made web page to browse without the app, including link-encrypted lists

### v3 and beyond — comfort

- [ ] Offline maps: download a region as PMTiles
- [ ] Suggested places: places from your friends near you
- [ ] "Nearest places" widget
- [ ] Reactions ("likes") on friends' places
- [ ] Sharing from Google Maps to the app (Android intent, iOS share extension)
- [ ] Easier contribution to OpenStreetMap (report wrong opening hours)

## Features of existing place-saving apps: what we port

Of the 25 features identified in existing place-saving apps, 13 are carried over from v1, 1 in v2, 5 later, and 6 are dropped because they rely on commercial partnerships, monetization or proprietary AI, or add nothing to the intended use. The Decision column can be edited.

| Feature | Decision | In our app |
| --- | --- | --- |
| Save a place: search, around me, point on the map | Yes, v1 | With the list of nearby places sorted by distance |
| Custom, colored tags, filter by tag | Yes, v1 | Extended to combinable filters |
| Personal comments on a place | Yes, v1 | Visibility chosen for each comment: private, friends or public |
| Personal photos | Yes, v1 | Metadata removed on upload; the photo's position kept only when it was taken at the place |
| Practical card: address, opening hours, phone, website, photos | Yes, v1 | Via OpenStreetMap; fewer photos |
| See friends' addresses and comments | Yes, v1 | "Also at my friends'" filter, choice of which friends are displayed, details and comments in the place card |
| Private or public map, selective sharing | Yes, v1 | Finer-grained: visibility per place and per list |
| Sharing by link, even with friends without the app | Yes, v1 | Public lists viewable in uMap; link-only lists in the app |
| Directions via Google Maps, Citymapper, Uber | Yes, v1 | Opens the system's default navigation app (on Android, the user's default or the chooser; on iOS and macOS Safari, Apple Maps through its unified Maps URL `maps.apple.com/directions?destination=lat,lon`) |
| Import from Google Maps, Foursquare | Yes, v1 | Google Takeout in v1, other formats afterwards |
| Web version | Yes, v1 | Public lists via uMap in v1; home-made page in v2 |
| Follow friends | Yes, v1 | By invitation link and return link, or QR code |
| Plan a trip | Yes, v1 | Covered by lists filtered by zone |
| Official maps from magazines and influencers | Yes, v2 | Any user can publish a public list, viewable on the web; no partnerships |
| Scan an address from a photo (OCR) | Later | Useful but secondary |
| Collaborative map with several people | Later | Collaborative lists |
| Proximity alerts | No | Dropped: useless for the intended use, and they would require background activity |
| "Nearest places" widget | Later | Android and iOS |
| Offline use | Later | Places always available offline from v1 (local-first); offline maps by region later |
| Import from Instagram and TikTok | Later | Via the phone's share menu to the app |
| AI-powered personalized suggestions | No | Replaced by "my friends' places around me" |
| One-click table booking | No | Relies on commercial partnerships |
| Paid maps to buy | No | Outside the free model |
| Place limit on a free tier, paid subscription | No | Unlimited; the only limit is the space on your storage |
| Paid offer for restaurants, hotels, brands | No | Out of scope |

What the project adds: storage at home, end-to-end encryption, full export as GeoJSON, combinable filters based on OpenStreetMap (open now, terrace, diet, admission price…), lists defined by a filter that update themselves, zones (polygons drawn by points), closed place detection.


## Interface

The interface adopts the visual conventions that make place-saving apps readable: pins colored by tag with one icon per category, a clear filter bar, and a place card that rises from the bottom of the screen. The icons and design remain original: we draw on the principles, not on another app's files or visual identity.

**« Centrer sur moi »** reads one position when pressed (no tracking), kept nowhere; the first press comes with one line saying so (« TrianguLair utilise votre position seulement pour centrer la carte, une fois »). When the position is not allowed or location is off, a card stays (until « Réessayer » or « Fermer ») with the steps of this platform only (`src/install/platform.ts` `locationHelp`): an iPhone's Safari (Réglages › Confidentialité et sécurité › Service de localisation › Sites web de Safari › « Lorsque l’app est active »; Safari « aA » › Réglages du site web › Position › Autoriser), the Home Screen app (the same, and how to reset a refusal: remove and add the app again), an Android browser (Paramètres › Localisation; Chrome › ⋮ › Paramètres › Paramètres des sites › Position, or the lock icon › Autorisations › Position), the Android installed app (appui long sur l’icône › Infos sur l’appli › Autorisations › Position), a desktop browser (the site information icon › Position), the phone apps.

Pins on the map:

- **Shape**: round badge with a tip, solid color = color of the place's main tag, white icon outlined in dark gray at the center; 2.5 px white border plus a 1 px dark outline, to stay visible on every background (city, park, water, dark mode).
- **Icon**: the one chosen for the main tag; a sub-tag (Café › Brunch, Restaurant › Pizza) gives its own icon and colour, and failing them its parent's (and so on up); failing that, the one for the OSM category (restaurant, café, bar, museum, shop…). The list's colour pills follow the same rule.
- **Size**: about 34 px by default, 40 px for the selected place, 24 px when zoomed out; icon at about 60% of the diameter (21 px at normal size), with a thickened stroke for legibility; touch target of at least 44 px in all cases.
- **Friends' places, whose map**: each friend has a colour, taken from the tag palette and chosen from their identifier (the same on every device), which I can change on their page. A pin saved by friends shown carries a small dot in each one's colour (about 8 to 10 px, white outline) at the top right of its head, my places included when friends have them too: up to 3 dots, then "+n". The dots keep their size in pixels on smaller pins (outside the filter) and do not change the clusters; the pin's spoken label says whose maps it is on. A friend's pin is drawn like mine, in full colour with the tag colours and icon (not faded): the dots tell it apart. The count of friends is not written on the pin: the details (who, when, comments) are in the place card. An "Also at my friends'" filter highlights places my friends have too.
- **Statuses**: small neutral bubbles on the head (white with a dark ring, inverted in the dark theme), **at most two**: the first at the top right, the second at the top left. Priority: "×" (temporarily closed: the place stays on the map) and "⚠" (**Read before going**: a filled triangle with the "!" cut out, a slightly larger bubble), then a lighter "×" (dashed ring: maybe closed, not confirmed), then my status (heart: favourite; "?": not tested yet). A place **closed for good** is not on the map by default: its data is kept, the Filters' "Show closed places" (French « Afficher les lieux fermés ») and the search bring it back, and What's new lists it when detected.
- **Read before going** (French « À lire avant d'y aller »): an option of my place, a switch "⚠ Read first" (« ⚠ À lire », with "Read before going" under it) in the add form and the place editor, simple form too, between ♥ "Favourite" and "Not tested yet" in the same group. The comment then comes first on the card, highlighted and never folded, and the pin gets the "⚠" bubble. Stored on my save (`warning`, synced; absent: no) and shared with friends like my other place fields (places pack minor 8, `warning: true`, friends' packs only: an older reader reads the pack without it); friends see the bubble and the highlighted comment too. Never set by itself: the one-time migration of 0.9.0-beta.46 (places tagged "Lire commentaire" / "Read comment" flagged, the tag removed and trashed) is undone once, on one device, synced: the tag comes back from the trash, is set again on exactly the places that had it (and is their main tag again where it was), and the flag is cleared where the migration set it (a flag set again by hand since stays). The places are found from my document's history (the migration's transaction: the device's writes just before its deletion of the tag), and a marker on the tag (per migration) keeps it from running twice; the device that does it says "The tag "…" was restored".
- **Clustering**: when zoomed out, a bubble with the number of places, in the color of the majority tag. With a filter on, only the matching places are on the map, so a bubble counts only matching places.

Colors and categories:

- Vivid palette of 24 predefined colors spread around the color wheel: red #EF4444, rose #BE123C, wine #881337, pink #EC4899, fuchsia #C026D3, purple #7E22CE, violet #8B5CF6, indigo #6366F1, navy #1E40AF, blue #3B82F6, sky #0284C7, cyan #0891B2, turquoise #0D9488, emerald #047857, green #16A34A, lime #65A30D, olive #3F6212, yellow #FACC15, amber #D97706, orange #EA580C, earth #A16207, brown #78350F, slate #475569, ink #1E293B. The icon is always white, outlined in dark gray (#1F2937) of about 1 px on all colors, which keeps it legible even on yellow and gives a consistent look. This outline is drawn in the icon files themselves, not added by an effect. Any free color is therefore possible, including very light ones.
- Library of about 150 freely licensed icons, grouped by category (eat, drink, go out, culture, nature, shopping, services, travel): Maki and Temaki base (CC0), completed as needed.
- Each new tag gets a suggested color and icon based on its name ("sushi" → sushi icon), which can be changed. Its color is the palette color least used among my tags, preferring its kind's hues (food warm, drinks violet and purple, culture blue, nature green, shopping pink, services grey…) and away from the colors of the tags it shares places with; a sub-tag gets a shade of its parent's color, away from its siblings.
- "Suggest colors" in tag management proposes these default colors for all my tags (and an icon for those without one), with a preview: tags often on the same places (counted on my saves) get clearly different colors (perceptual distance CIEDE2000, also as seen with a red/green deficiency), even within a family (Restaurant red, Bar violet). Each tag can be left out; applying is one change, undone in one step.
- A place can have several tags: the pin's head is cut into equal horizontal bands, one per tag (3 bands maximum; beyond that, a small "+N" next to the pin). The main tag's color fills the bottom band and the tip below it, the largest area of the pin, and the main tag gives the icon; the other tags' colors are stacked above it, the last one at the top. When zoomed out (24 px), the pin goes back to the main tag's color only. When a filter is active, the pin takes the color and icon of the filtered tag, or of the place's main tag when that is one of its sub-tags (filtering on "Café" shows "Café › Brunch" places with Brunch's look). Active filters: matching pins stay in color, the others turn gray, at about 35% opacity and smaller (28 px), to keep context without hindering reading; with no filter, all are in color. In the place card, all tags are displayed as pills; reordering them changes the main tag.

Others' tags: on my map, my vocabulary and my colors always apply; the tags of the people I follow attach to it as follows:

- **Through the common category**: each of my tags can be linked to OSM categories ("Restaurant" ↔ restaurant, fast-food); a friend's place in that category takes my color and my icon, whatever the name of its tag. With none of my tags linked to the category, my tag of the same concept (the dictionary's OSM values: `amenity=cafe` → my "Café", a top-level one first) is used, instead of nothing or a new tag.
- **By name**: automatic matching of equivalent tags (capitalization, accents, plurals, common synonyms such as "resto" and "restaurant"), then by concept: any of the tag's labels (theirs or mine, in any language: their "Ice cream" is my "Glaces") or the built-in dictionary. An unmapped tag reads in my language when its labels or the dictionary have it.
- **By manual mapping**: "Léa's 'Bouffe' = my 'Resto'", remembered and reused for all her places.
- **With no match**: the tag keeps the color and icon chosen by its author, as long as I don't change them for myself; it appears among the tags of the filter panel, in its author's color and without their name (the same tag of several friends is one chip, counting their places; whose place it is shows on the card), where I can filter on it. A sub-tag only appears inside its parent: the path its author's tree gives ("Restaurant › Thaï"), else the one other friends give, else "Restaurant" for a known cuisine; when that parent is one of my tags, the place is found under mine too. In tag management, I can recolor it for myself, link it to one of my tags, or adopt it in one tap. If its color is identical to that of one of my tags, the app flags it in this panel to avoid confusion.
- **Filters**: filtering on one of my tags includes friends' places that have a matching tag or the right category.
- **Followed lists**: option to display a list with its author's colors, when its formatting is part of the content (guide, travel recommendations).
- **Adding to my places** from a friend's place: tags pre-filled thanks to the mappings.

Main screens:

- **Map** full screen, search bar and filter bar at the top, "+" button to add. Gestures: a long press on the map (mouse: press and hold, or right click) lists the places around that spot to add one, or creates a point there; a single tap only closes the open card or folds the filter bar (or, on one of my pins, a place of the base map or one of my zones, opens it: my pins first, then the base map's places, then my zones, except on a zone's outline), so that double-tap zoom and one-finger zoom (tap, then tap again and hold, slide up to zoom in, down to zoom out, on the web app; the phone apps keep MapLibre Native's own direction, which it offers no setting for) work. The filter bar shows the categories, then the sub-filters of the chosen category (types of cuisine present in your places, coming from OSM or from your sub-tags, with their count), then the practical criteria (also at my friends', vegetarian, open now), the number of matching places and a "Clear filters" button. The bar collapses into a single summary line (one pill per active filter, with a cross to remove it, and a "Filters (3)" button to expand again); it collapses by itself when the map is scrolled, and the chosen state is remembered. **Whose places** is the filter bar's first row: "Me" and each friend as chips (avatar or initial, in the friend's colour), to tick several; a long press shows only that person's places, and a panel holds the shortcuts ("Everyone", "Only mine", "Only my friends", "Only Léa"), a search and the number of places per friend. The choice is remembered on the device and never shows nobody: a choice that would show nobody (my places hidden while none of the people chosen has places any more) is no filter, and is forgotten. When the filters hide every place, the map and the list say so ("A filter hides every place — Clear"); when my places are hidden, one of mine stays if a friend shown has it. The visibility filter ("Private", "Shared") applies to my own places.
- **One tag, several languages**: a tag is one concept with a label per language (at least French and English), shown in the app's language. The label the user writes stays the tag's label in the language it is written in (and its stored `name`, what older versions show); the other language is filled from a built-in dictionary of common categories, cuisines and OSM values ("Glaces" → "Ice cream", "Coffee shop" → "Café"), editable in the tag editor (one field per language). Tags from before have no labels: they show their name, or the dictionary's label when the name is in the other language ("African" shows as "Africaine" in French). Labels are an optional `labels` map on the tag (one value per language, so two devices editing two languages both keep their edit), synced like the rest of the tag and sent to friends with my places (places pack minor 5, friends' packs only), so they see my tags in their language. Creating a tag whose name is the same concept as one already at that level ("Ice cream" next to "Glaces") selects the existing one.
- **Tidy my tags** (tag management): an assistant reads my tag tree and proposes, with a preview of each ("Market + Markets → Marché"): merging the same concept found twice or more (two languages, singular and plural, accents and feminine endings such as "Ethiopien" / "Éthiopienne", "Musée › Museum", "Teahouse" + "Tea room" + "Salon de thé", "Coffee" / "Coffee shop" / "Cafe" → "Café", a top-level tag and an identically named sub-tag, a sub-tag under several parents); moving a tag under its usual parent when I have it ("Brunch" → "Café › Brunch", "Bagels" → "Snack › Bagels"); renaming a name that means another concept where it is ("Snack › Grec" → "Snack › Kebab", not merged with "Restaurant › Grecque"); translating names the dictionary knows ("African" → "Africaine"). The kept tag of a merge is one under the concept's usual parent when I have it, else a top-level one, else one written in my language, else the one with the most places. Each proposal can be accepted, rejected or edited (another kept tag, another parent, another label). Applying is one change: every place of a merged tag gets the kept tag (once, even when it had both; the main tag follows), never losing an assignment; its sub-tags and friends' links move to the kept tag, which keeps its colour and icon and gains the merged tags' labels and OSM categories; the merged tags go to the trash. The last batch can be undone in full (kept on the device): what it added to each place is taken off and what it took off is put back, edits made since are kept. By hand: merge tag A into B, move a tag under a parent; renaming per language is in the tag editor.
- **Tag management**: each tag with its color, its icon, its number of places, its linked OSM categories and its mappings with friends' tags. Deleting a sub-tag gives its places its parent tag (added when missing; the main tag where the sub-tag was the main one) and moves its own sub-tags up to the parent; deleting a top-level tag takes it off its places. The confirmation says which ("Its 35 places will get the tag Bakery"); one change, synced, undone by Undo or by restoring the tag from the trash.
- **Place card** as a panel sliding up from the bottom, in two modes. **Read** (when a place opens, and the only mode for a friend's place, with "Add to my places"): name and kind ("Place · In my places", or "Place · Saved by Alex"), everyone's comments first, mine then each friend's under its author ("Alex's comment", their colour dot and rating; long ones folded), my status and rating on one line, only the tags this place has (a friend's place: theirs, in their colours and with their path; saved by several friends: each one's under their comment), the closure notice if any, today's opening and the address on one line each, Directions, photos, then "On the maps of: Ben, Léa" with their dots (a name shows only that person's places). **Edit** (manage mode) shows everything: the tag picker, status, rating, price, comment and its visibility, sharing, lists, "Report closed", the trash and all the OpenStreetMap details. In "Lists", only manual lists can be ticked; the automatic (filter) lists the place is in are named on one read-only line.
- **A friend's page**: their colour, and "See their places on the map" (shows only theirs).
- **List**: same colored pills at the start of the line, distance on the right.
- **What's new**: friends' activity since the last visit (places added, comments, lists shared with me, closures reported), grouped by day, filterable by type and by friend; unseen items are marked with a dot. Read, handled and ignored are the same on all my devices ("Settings that follow the account"): reading What's new or answering or ignoring an item on one device clears it on the others at their next sync. A "See on the map" button activates the "what's new" filter (only those places on the map). Badge on the tab; the news appears when the app is opened (with a Nextcloud storage, a friend's news can also notify me: "Notifications from friends"). A friend's places added and edited (comment, tried / favorite) are one summary per friend, « Anaïs : 4 ajouts · 2 modifications » ("Anaïs: 4 added · 2 edited"): while it is unread, later syncs merge into it (counts and time updated); once read, the next news start a new one. A tap lists its places (name, added or edited), each opening its card, with « Voir sur la carte » for those added; new photos keep their own item.

To produce in phase 0: mockups of these four screens and a board of icons and colors, to be validated before development.

## First launch

Principle: reach the map in under a minute. The key is created without asking anything, backup is offered when there is something to lose, and storage only when the user wants to share.

### Three entry points

| Entry | When | What happens |
| --- | --- | --- |
| **Get started** | New user | Standard flow below |
| **I received a link** | The app is opened from a friend's link (or the link is pasted after installation; any kind of link is recognized, see Opening any link) | "Marie invites you to see her places", the first name and "Accept" on one screen (see Adding a friend); her places shared with friends are displayed right away thanks to the temporary invitation key, without setting up any storage; the app prepares the return link to send back to her (QR code side by side, or by message) |
| **I already have my places** | New device or reinstall | Add from another device by QR code, or restore with the recovery phrase and the storage address |

### Standard flow

1. **Welcome**: one screen, the promise in one sentence ("Your places, at home, encrypted"), "Get started" button.
2. **First name and photo** (optional): what your friends will see. The key pair is created in the background meanwhile, with no dedicated screen.
3. **Location** (optional): explained before the system prompt ("to center the map, never sent").
4. **Import?**: Google Takeout, Mapstr, GeoJSON, or "Later".
5. **The map**, with a help bubble on the "+" button to add a first place.

### Later, at the right moment

- **Backup**: after about ten places or a few days, a "Protect your places" card offers to connect a storage (automatic encrypted backup), and to save one's recovery kit (12-word phrase and the storage address, saved in one tap; an optional check of 2 words comes later) in a password manager or on paper (details below). Discreet reminder as long as nothing has been done.
- **Storage**: offered the first time the user wants to share (invite a friend, create a link-only or public list). Wizard per protocol:
  - Nextcloud: connection through the browser (Nextcloud Login Flow), which creates a dedicated app password; the app creates its folder and the read-only sharing link automatically.
  - WebDAV, S3, SFTP: form adapted to each protocol (address, username, password or key), plus the HTTPS read address if it differs.
  - HTTPS only: explanation of manual publishing.
  - Full test before validation: write, read, delete a test file, and check that the read address does respond from the outside.
- **First friend**: "Invite a friend" button that generates the invitation link, publishes the index that lists it, then opens the phone's share menu (or shows the QR code).

### Recovery kit

To recover everything after a loss, two items are enough, easy to store in a password manager (KeePass, Bitwarden, Apple Keychain…):

- **The recovery phrase** (12 words): it recreates the key.
- **The storage read address** (HTTPS): it leads to the encrypted content.

Everything else is stored, encrypted, in a "recovery vault" on the storage: storage write credentials, list of friends and their keys, groups, settings. The vault data is encrypted with a random vault data key, sent to each device like the sharing key, in the same sealed package (so every device can update the friend list) and renewed when a device is declared lost; the vault itself also keeps the current sharing key and vault data key, encrypted with a key derived from the recovery phrase, which no device keeps. On restore, the app recreates the key, reads the vault and rebuilds everything. If the storage credentials have changed since, the app asks for them again.

The vault records that the security rules depend on have a fixed format (crypto package, `vault.ts`), padded to hide their size:

- **Friends' keys**: for each contact, their sharing certificate (key and certified read address) and the "verified" mark.
- **Last index seen per contact**: a compact anchor (rotation, sequence number, hash), so that a restore does not fall back to trusting whatever index is served first.
- **Open invitations**: the invitation secret, its dates (at most 7 days apart), the read address written in the link, the certificate of the device that created it and that device's signature over all of these, every answer received and the accepted one, kept until 7 days after expiry, so that any device can keep listing it in the index until expiry, warn about a late answer and re-encrypt at expiry. The signature lets every device check who created an invitation before listing it: a stolen device can write to the vault until the declaration, but it cannot write an invitation in another device's name or make one last longer.
- **Retired identities**: identities that announced a move, never trusted again.
- **App data**: storage credentials, groups, settings, free-form.

Two devices that write the vault at the same time merge their versions (newest anchor per contact, union of answers and retired identities). A merge may bring back invitation records that a declaration of loss removed (from a copy made before it); they are never listed again, since they belong to an older sharing certificate (see Invitation link and return link). When more than 16 answers to one invitation are gathered, the answers that open and verify for it are kept first, one per responder (the accepted one, then the others), so that junk written by a stolen device cannot push out the answer of a real second person. A device with an older app version keeps the fields and records added by a newer version (and the higher minor version) when it merges and saves the vault.

Every device holds the vault data key, so a stolen device can write anything into the vault until the declaration, and what it wrote is carried over when the vault is saved with the new key. A vault field that a future version gives a security meaning must therefore not be trusted on the vault data key alone: it must be signed by the device that wrote it, with its device certificate (as invitation records are), or it needs a new major version of the vault.

The kit step is quick (it is mandatory for a hosted guest who joined with "Invite someone on my server" and before contributing to a community map; a guest who joined in one step with a pre-accepted link saves it later: a reminder in Settings and in What's new « À traiter », « Enregistrez votre phrase de récupération », with « Vous n’avez pas de compte sur ce serveur : si ce navigateur est effacé, ces 12 mots sont le seul moyen de retrouver vos lieux », then a reminder on the map that cannot be dismissed once they have a place of their own or after 3 days; the kit screen also offers a passkey where the browser supports PRF): the 12 words are shown at once, large and numbered (« Make sure nobody can see your screen » above them), with two actions:

- **Save** (one primary button), the best this device offers: the browser's password manager where it has the Credential Management API (the phrase as the password), the share sheet on a phone (KeePassDX, Strongbox, Bitwarden, notes…), else the clipboard. Always one text block: title, phrase (words without their numbers), address, key fingerprint and protocol; on the web the block is copied too. Clipboard cleared automatically after one minute.
- **Print / PDF**: a page with the numbered phrase and a QR code of the address.

« Continue » is enabled once the kit was saved, copied or printed, or « I wrote it down » ticked (a line says so while it is not). The check is optional: 2 positions, the right word tapped among 4 words of the phrase, or « Check later »; until it is done, the phrase stays on the device and « Check your recovery phrase » stays in Settings and What's new. Once checked, the phrase is erased from the device.

In local-only mode, the phrase is not enough, since no copy of the places exists elsewhere: the app then offers an encrypted backup file, to drop wherever you like (cloud, USB stick), and notes this in the kit.

### Adding a device

Each device has its own device key, generated on the device and never copied. What passes from one device to the other: the current sharing key and vault data key (encrypted for the new device key), storage access and friends' keys. The master key is not transferred: it stays with the recovery phrase and, if the user chooses, on a single **primary device**. Adding a device is therefore done from the primary device, or by typing the 12 words on the new device (or, in the web app, with a passkey that unlocks them). Three ways, from the safest to the last resort, and the passkey:

1. **QR code (default)**: both devices side by side; the new one scans the old one's screen. The two devices create a shared temporary key, and the transfer is encrypted with it; nothing travels in the clear.
2. **Link + code (remote)**: the old device encrypts the transfer pack and temporarily drops it on the storage, then produces a link to send to oneself by mail or messaging, and displays a 6-word code to type on the new device. The link alone allows nothing; the code must never be sent through the same channel. The link expires after 15 minutes and works only once; the pack is then deleted from the storage. The encryption key is derived from the code by a deliberately slow function (Argon2), to discourage attempts to guess the code.
3. **Recovery phrase**: if the old device is no longer available; the storage address and credentials are also needed to get one's places back.

Each device appears in the settings (name, date added), and can be removed: the app then creates a new sharing key, which friends adopt at their next sync (see Loss and theft).

4. **Passkey (web app)**: on a new browser, "Sign in with my passkey" (French: "Se connecter avec ma clé d'accès"), then the storage read address of the kit. See Passkeys below.

**One scan, one screen ("I already have an account")**: the new device opens one screen that tries the automatic ways first (the key copy kept in Nextcloud before it, then the passkey when the browser has one), then shows its code, with "Other ways" for the recovery kit and link + code. No device name to type (an automatic one, "Safari sur Mac"). The old device's "Add a device" shows its own code. Whichever device has a camera scans the other once; the rest goes through my storage:

- **The old device's code** (`TLDC1:`, the new device scans it): a slot, a random channel key, my read address and a drop for that transfer only (`inbox/<slot>/`, Nextcloud upload-only share expiring within two days, or an S3 POST policy). The new device uploads its request (public keys and name, sealed under the channel key, as with link + code); the old device reads it and asks "Add “Safari sur Mac”? Do the digits match? 1234 5678" with Yes / No; Yes (then the master key) drops the approval at `transfer/<slot>.ok` under the channel key, and removes the drop. A second, different request in the same transfer stops it ("someone else may have seen this code"). Without a drop (another storage), the old device switches to scanning.
- **The new device's code** (`TLDA2:`, the old device scans it; a computer without a camera): the side-by-side code plus a slot chosen by the new device and a flag when the new device knows my read address by itself (the web app on my Nextcloud: the folder's public link). Then, after Yes, the package goes to `transfer/<slot>.qr` with the old device's ephemeral public key in front, and the new device fetches it: no second scan. When it does not know the address, the code stays `TLDA1:` and the old device shows its answer code as before (it holds no secret).
- **The digits**: the last 8 digits of the new device key's number, the same on both screens, replace typing 4 digits (also for link + code and "a phone without the app" on Nextcloud).
- **The recovery kit and the passkey without an address to type**: "Paste my kit" fills the 12 words and the address; on the web app of my Nextcloud the address is the folder's public link. The address field shows only when neither gives it.

#### Passkeys

A passkey can stand in for the 12 words on a new browser, end to end (`apps/mobile/src/identity/passkey.ts`):

- **Creating one** (Settings › Passkeys, web app, on a device that has my identity; master key needed: primary device or the 12 words): a discoverable WebAuthn credential for this site, with user verification and the PRF extension (CTAP2 hmac-secret). Its PRF output on a fixed salt (SHA-256 of `TrianguLair/passkey-prf/v1`) gives, through HKDF-SHA-256 with a random 32-byte salt, a wrapping key; my master identity (the primary-device bytes `TLPI`: master seed and recovery-vault key) is sealed with XChaCha20-Poly1305 (additional data: locator, owner, site) into `keys/passkey-<locator>.bin` in my storage folder, where the locator is 16 bytes of BLAKE2b of the credential id. Nothing goes into a pack, a list or the public file. The PRF output is never stored or sent anywhere.
- **Using it** on a new browser: one WebAuthn request without a list of credentials (the browser offers its passkeys, or a phone by QR code), the PRF output and credential id → the blob → the master identity → the same restore as the 12 words (phrase copy of the sharing key, vault, a device certificate of its own). Storage access: the read address of the kit (anonymous reads, like the 12 words); on the Nextcloud origin the screens may give the Nextcloud session instead. The browser becomes an ordinary device (not primary).
- **Several passkeys**: `keys/passkeys.bin` lists them for Settings on every device (credential id, owner, site, date; the name sealed with the vault data key; after a key change an old name shows as unreadable until renamed). Rename; remove (deletes the blob, and tells the browser's password manager when it supports `signalUnknownCredential`).
- **Rotation**: the blob holds the master identity, so a sharing-key change does not touch it. When the identity itself changes (declaration of loss of the primary device), passkeys made before are listed "to confirm again"; Settings replaces their blobs by a tombstone (they held the retired master key) and "Confirm again" asks that passkey once on a device with the new keys to seal the new identity. A sign-in with such a passkey says to confirm it first.
- **Bound to one site**: a passkey belongs to its relying party id, the host of the page (the Nextcloud server, a self-hosted web app, the public web app are different sites); one made on a site works only there, and Settings shows the others as "made on …". IP addresses cannot be relying parties.
- **Where it works**: browsers whose authenticators support PRF (Safari 18+, Chrome/Edge 116+, Firefox 135+, with a password manager or security key that has hmac-secret); detected with `PublicKeyCredential.getClientCapabilities()` where available, otherwise when the passkey is created (an authenticator without PRF is refused). Hidden in the phone apps.
- **Trade-offs considered**: storing the blob only behind the storage credentials (write side) would add nothing to its secrecy, which rests on the 256-bit PRF output kept in the authenticator, and would make the sign-in ask for credentials that are in the vault; so it sits next to the phrase copy, readable at the read address. A passkey per identity change rather than per sharing-key change keeps confirmations rare.

Changing storage also needs the master key (primary device or 12 words): the new read address is certified in a new sharing certificate, and the old storage keeps the newest index as a signed redirect (see Error cases). Like every change of the sharing certificate, it cancels the invitations still open (see Invitation link and return link): the app lists the people invited who had not answered, to send them new links.

### Loss and theft

Keys are organized in two levels so that a theft does not cost you your friends:

- **Master key**: recreated from the recovery phrase, it is used only for signing. This is the one friends know as "your identity". It is kept only on the primary device (optional) and is otherwise recreated from the 12 words when needed: adding or removing a device, changing the sharing key.
- **Sharing key**: the one for which friends wrap their content. It is generated at random (it is not derived from the phrase, so a new one cannot be guessed from an old device), certified by the master key, and sent to each device encrypted for that device's own key. The recovery vault on the storage keeps a copy, encrypted with a key derived from the phrase. Its certificate also carries the read address of my storage and the list of devices declared lost, so all three change together, under the master key.
- **Device key**: one per device, never copied.

Why: a stolen ordinary device holds neither the phrase nor the master key, so after the key change it can neither compute the new sharing key nor certify a key of its own. Its device certificate does not expire, but everything it signs is checked against the current master-signed state at my certified read address: my friends refuse what it publishes, a new contact who receives an invitation it made reads my index at that address, which does not list it, and an inviter who receives an answer it made reads the revocation there and refuses it. It cannot redirect them elsewhere, since the address is certified by the master key.

**Loss (phone broken or misplaced without particular risk)**: on the new device, the recovery kit is enough; everything is restored, nothing else to do.

**Theft**: from the primary device, or from any device after typing the 12 words, the "Declare a device lost" action:

1. Removes the stolen device from the list and creates a new sharing key and a new vault data key; the new sharing certificate, signed by the master key, lists the device as revoked. **Every open invitation is cancelled**, whoever created it: the stolen device could read their secrets in the vault. They are removed from the vault, which is saved with the new vault data key, and the index published with the new certificate lists none, so their links stop working. The cancellation follows from the new certificate itself, not only from the removal: my devices list only invitations created under the current certificate, so a copy of the vault from before the declaration (merged by a device that had not seen it yet, or written by the thief with the old vault data key) cannot bring them back. People I had invited who had not answered yet need a new link; the app says so ("Your pending invitations were cancelled; send new ones") and lists them. If the vault on the storage cannot be opened (the thief may have damaged it), the declaration starts from the last copy a remaining device opened.
2. Re-encrypts its own content with new batch keys, for the remaining recipients only (never the keys of the cancelled invitations): the thief no longer sees any update.
3. Publishes the key change on the storage: friends' apps verify it thanks to the master key's signature, accept it automatically and from then on wrap their content for the new key. No need to re-invite anyone; friends see "Marie changed her key" in their What's new.
4. Guides the change of storage access (revoking the Nextcloud app password, new S3 or SSH key), so that the stolen phone can no longer write: on the current storage **and on every previous storage that still holds a redirect**. An older certificate certifies the older address, and the stolen device can still sign indexes of that older rotation: anyone who can write there could leave a stale index listing invitations made before the declaration, which a new contact holding such a link would accept. For the same reason, a custom domain used as a read address should stay registered (or the provider's own address should be used): whoever re-registers an expired domain can serve an old, validly signed index of mine to a new contact who has never seen a newer one, and only the safety code protects that first contact.
5. Shows the changes made on the storage since the date of the theft, with the option to revert to the previous state (local copy from other devices, or the storage's version history).

**Remote wipe**: the declaration writes a device revocation on the storage, signed by the master key. At its next sync, the stolen phone's app reads it, verifies the signature and erases its keys and all its local content. The app checks revocations before displaying anything each time it is opened, as soon as it has network access.

**Theft of the primary device**: it holds the master key, so the key change is not enough. The "Declare the primary device lost" action, after typing the 12 words, creates a new identity (new phrase and master key), signs the move with the old master key, and publishes it. Friends' apps show "Marie changed her identity" and remove the "verified" mark until it is compared again; a later certificate signed by the old master key is refused. This is why keeping the master key on a primary device is optional: without it, only the 12 words can certify.

Limit: if the phone is cut off from the network before syncing, the revocation does not arrive; the app lock and the "lock if no sync for X days" option (with optional wipe) cover this case. What the phone had already copied before the declaration remains out of reach, hence the key change for subsequent updates.

Protections on the device:

- App lock by code or biometrics, offered at installation and enabled by default if the phone has no screen lock; automatic lock after a few minutes in the background; option to lock, or even wipe, if there has been no successful sync for a chosen number of days.
- Sharing key and storage credentials in the system's secure vault, accessible only when the phone is unlocked. The local database (including the friends' cache) is encrypted with a key stored in that same vault: deleting this key is enough to make the whole database instantly unreadable.
- The recovery phrase is never stored on the device after setup.

### First launch points of attention

- Reading a friend's places requires no storage: only sharing one's own places needs it. The invitee can therefore enjoy the app immediately.
- In local-only mode with no phrase written down, losing the phone means losing the places: the app says so clearly, without dramatizing.
- An invitation link does not always survive the app's installation; after installation, the app offers to paste the received link.

## Error cases

Principles: never lose local data, keep working in degraded mode, and explain each problem in plain words with a possible action. Transient errors resolve themselves; the user is alerted only if they last.

Each row is mapped to its code and tests in [`error-cases.md`](error-cases.md).

| Situation | App behavior | What the user sees |
| --- | --- | --- |
| No network | Everything works locally; changes wait in a queue | Small note "Offline · 3 changes pending" |
| My storage unreachable | Retries at spaced intervals; nothing is lost | Nothing at first; after 24 h, banner "Your storage hasn't responded since yesterday" |
| Credentials rejected (password changed, access revoked) | Writes stop, queue kept | "Reconnect your storage", with the Nextcloud connection relaunched where applicable |
| Quota full | Photos wait, text goes first | Space used by content type, with suggestions: reduce photo quality, purge version history |
| Interrupted write | Packs are written first, the index last: an index always points to complete packs | Nothing |
| Two of my devices write at the same time | Conditional write (ETag); on conflict, re-read, automatic merge, retry | Nothing |
| A friend's storage unreachable | Their content stays displayed from the cache | On their profile, "Updated 12 days ago"; after 3 months, offer to keep or remove their content |
| A friend changes storage | The new address is certified by their master key (a new sharing certificate, so the move needed their 12 words or primary device). Their old storage keeps their newest index for a few months: it is the signed redirect, and the app follows it only to the address certified in it. A friend who had no storage when I accepted them sends their new certificate to my address drop ("A friend without storage gets one"), checked the same way before their index is read. Otherwise, a new link from them is accepted only through its certificate, which must not be older than the one we hold, and picks up where we left off; an address that a link or a device chooses on its own is never followed | "Léa moved her content", no action |
| Tampered content (invalid signature) | Rejected, last valid version kept | "Léa's content could not be verified", with no technical detail |
| Unsupported format version | Content ignored | "Update the app to see Léa's places" |
| Invalid invitation or list link (expired, cancelled by a key change such as a declaration of loss or a storage move, forged) | — | "This link no longer works" or "This list no longer exists", with a suggestion to ask for a new link |
| Answer opened after the invitation expired (grace period) | Never accepted automatically, even when it is the only answer | "Léa answered after the invitation expired. Accept?", with a suggestion to compare the safety code |
| I change storage, or my sharing key changes (new sharing certificate) | Every invitation still open is cancelled: it was created under the previous certificate and is no longer listed; the records stay in the vault until expiry so that answers already sent can still be read, and nothing more is shared with their keys | "Your pending invitations were cancelled; send new ones", with the list of people who had not answered |
| An invitation record in the vault is invalid (unsigned, signed by a device declared lost, lasting more than 7 days) | Not listed in the index, which is still published; the record is dropped from the vault | Nothing, or "An invitation could not be verified and was removed" |
| An invitation record cannot be listed yet (created a few minutes "in the future" by a device whose clock is ahead, or under a newer certificate than this device holds) | Not listed for now, the index is still published; the record is kept and listed once the clock or the certificate catches up. Only invalid, revoked or expired records are ever removed | Nothing |
| Map tiles unavailable | Cache of viewed areas, then fallback address | Map possibly less detailed, no message as long as the cache is sufficient |
| OSM search or data unavailable | Fallback service; adding a place by long press still possible; place card enrichment retried later | "Search unavailable, place the place on the map" |
| App not opened for a long time | Sync at each opening | Nothing |
| Key missing from the phone's vault (system restore) | Blocked before any write | Request for the recovery kit |

"Sync status" screen in the settings: last successful sync of my storage and of each followed person, pending items, space used. A technical log can be exported to help with troubleshooting; it stays on the device and never contains any content or key.

## Non-functional requirements

### Performance targets

Reference: a mid-range Android phone from 4 years ago, on 4G.

| Area | Target |
| --- | --- |
| Supported volumes | 10,000 personal places, 200 people followed, 50,000 places in cache in total, 500 lists |
| App launch | Map displayed with its places in under 2 s from a cold start, 0.5 s from the background; never waiting on the network |
| Map | Smooth panning and zooming (60 frames/s) with 10,000 pins; applying a filter in under 100 ms across 50,000 places |
| Adding a place | Nearby places displayed in under 1 s; search results in under 300 ms for the local part |
| Synchronization | Checking 50 people with no changes in under 5 s; first read of a friend with 1,000 places in under 10 s |
| Encryption | 1,000 places decrypted in under 1 s |
| Size | App under 50 MB; cache capped at 500 MB by default, adjustable |
| Battery | No activity outside use of the app (except finishing a synchronization right after closing); no background location |

Resulting technical choices:

- Pins drawn by the map engine (MapLibre symbol layers, rendered by the graphics card), never as React Native interface components, which could not handle 10,000 elements.
- Pin clustering and filters computed on the device, on indexed data (SQLite and a spatial index).
- Synchronization requests run in parallel, with a version check (ETag) before any download.
- Automated performance tests on a reference dataset (10,000 places, 200 friends), on every release.

### Synchronization and background

Synchronization runs in the background, never blocking the interface, but only around use of the app: no periodic wake-ups.

- **On launch**: immediate synchronization; the map is displayed first from the cache.
- **During use**: regular refresh, and on demand (pull to refresh).
- **Right after closing** (or moving to the background): the app finishes the synchronization in progress and sends pending changes, within the short grace period the system allows (on the order of a few dozen seconds on iOS; a one-off task on Android).
- **After that, nothing**: no periodic task, no scheduled wake-up.

Benefits: no battery drain outside use, no dependence on iOS and Android's changing rules on periodic tasks, simpler code, easier F-Droid publication.

Accepted consequences: no notifications for new items without a Nextcloud storage (they appear on launch, with a badge on the tab; with one, see "Notifications from friends"); a device revocation only takes effect the next time the stolen app is opened, hence the app lock and the option to lock after no recent synchronization; closed-place checks are done in small batches during use.

#### Notifications from friends

« Me prévenir de ses nouveautés » ("Let me know when they have something new"), a switch on a friend's page, off by default; Settings › What's new has the default for the friends I did not choose for (« Me prévenir des nouveautés de mes amis »). Both follow my account. No polling, no background task: the friend's app tells my server when it publishes.

- **Offered** only for a friend I share with (they read the pack that carries my drop; otherwise « Disponible quand vous partagez avec cet ami »), and only with a Nextcloud storage with the TrianguLair app (otherwise « Disponible avec un stockage Nextcloud »: S3, plain WebDAV, SFTP and hosted spaces cannot notify).
- **On**: my app makes one **ping drop** per friend on my Nextcloud (an upload-only link of `inbox/<random id>/`, label `triangulair-ping`, no name), keeps it in my document (`notify-friends.drops`, so all my devices publish the same one) and publishes it in a lists pack sealed to that friend and to me only (lists minor 3, `triangulair.notify_drop`; docs/format/notify-drop.md). Off, the friend removed, or no longer shared with: the link is deleted and the pack is no longer published.
- **Their app** (it reads my storage because it follows me), after a publication: if what its places show me changed (a digest of the friends' version of each place I can read, without its update time: a private place or an "Only me" comment changes nothing) and its last ping to me is at least 3 hours old, it uploads one small random file to my drop (a change within the 3 hours waits for them). Older apps ignore the pack and never ping.
- **My server** notifies « Du nouveau chez un ami » (no name, no content), at most once per drop every 3 hours, with the Web Push of my installed web app if I turned it on (docs/nextcloud-app.md, "Notifications"). Opening the app clears it, the sync deletes the pings, and What's new shows the per-friend summary.
- **What it reveals**: my server learns that a file arrived in one of my ping drops, and when (so roughly when some friend published something I can see), not who nor what; the friend learns my drop's address (a capability to upload small files to that one folder, size- and count-capped, which only makes my server notify me). Community maps have no such switch yet: a later version may offer « Me prévenir des nouveautés de cette carte »; until then their news show when the app opens.

#### Settings that follow the account

With a storage, what I choose or dismiss follows me on all my devices. It is kept in my own document (sealed to my devices, never published to friends), in two root types unknown to older apps (which keep them): `accountPrefs`, preferences where the latest change wins (each device writes its own key, `<name>\n<client>` → `{v, at}`, so concurrent changes never overwrite each other; a write removes the older keys of that name), and `accountMarks`, a grow-only set of short hashed keys (when marked), pruned past 8000 marks and after 400 days. A device keeps a copy of the preferences, read before my document opens.

- **What's new**: each device builds its own log, but an item has the same key on all my devices (what it says, never the device's id or time; my own flags carry the answer they follow, so a flag raised again after "Still open" is new). Leaving What's new marks read what it showed; "Ignore" and handling mark the item: the other devices clear it at their next sync. A friend's item marked on one device counts for the same item seen within a week on another (a later identical event is news again). Items derived from synced data are computed the same everywhere: closure answers (`closureAnswers`), friend requests (my vault), suggestions without an account (my inboxes, `done` list); proposed translations refused and hosting offers handled are marks.
- **Follow the account**: theme and language when chosen explicitly (Auto follows each device's system), Settings › Translation (automatic translation of what I read, background translation and its languages), simple or detailed form, friends' colours, the invitation's « Héberger mon invité sur mon Nextcloud » switch and the offers I made, photo quality and « private by default », dismissed hints and banners (add a place, protect my account, cuisine tags clean-up, hosted photos note).
- **Stay on each device**: keys and secrets, the device id and name, the Yjs actor, storage access (credentials are per-device app passwords), the app lock and its failed attempts, caches (translations, photos and their size, OSM review candidates and the names and positions before a link, kept off my document on purpose), the map's position, the filter bar and the friends shown (a working view, like the map's position), push subscription and the "notifications offered" state, the translation source and my Ollama address (local to a network), the pause of the background translation, the schedules of this device's own checks (closed places, OpenStreetMap re-check), undo of imports and tidy-ups, first-launch steps, and what a visitor without an account keeps in a browser (pseudonym, suggestions).

The first launch of a version with this moves this device's values into my document once, silently: between two devices, the one migrated last wins, like any later change; lists (refused proposals, handled offers, what was read and ignored) are merged, nothing is lost.

### Screen adaptation

No specific accessibility work at this stage (screen readers, color blindness, etc.). However, the interface must withstand all screen sizes and all display settings:

- **Form factors**: small phones (about 320 points wide, such as the iPhone SE), large phones, foldables and tablets; portrait and landscape; split screen on tablets and multi-window on Android. On tablets, the place card opens in a side panel rather than at the bottom.
- **Resolutions**: vector icons and pins rendered by MapLibre at the screen's density; no image that does not scale.
- **Font size**: respect for the system setting (Dynamic Type on iOS, font scale on Android), up to the largest sizes; text wraps instead of being cut off, buttons and chips grow with the text, the filter bar scrolls horizontally, and no element containing text has a fixed height.
- **iOS Display Zoom** ("Zoomed" view) and Android display size: the screen logically becomes smaller, with a large iPhone behaving like a narrower model; all layouts are designed and tested for this case.
- **Screen cutouts** (notch, Dynamic Island, gesture bar): system safe margins respected.
- **Pins**: their size does not follow the text size, so they stay readable without overwhelming the map.
- **Tests**: automatic screenshots of every screen across a matrix of form factors (small, standard, large, tablet) × font sizes (normal, large, maximum) × display zoom, on every release.

Foldables and dual-screen devices (Galaxy Z Fold and Z Flip, Pixel Fold, iPhone Duo presented by Apple in September 2026, with a 5.4-inch outer screen and a 7.6-inch inner screen of the same aspect ratio, and dedicated interfaces in iOS 27):

- **Continuity**: folding or unfolding reloads nothing; map position, filters, the open card and any input in progress are preserved.
- **Unfolded**: two-pane layout, with the map on one side and the list or card on the other, as on a tablet.
- **Hinge**: no button or text placed on the fold or the gap between two screens; the app reads its position through system interfaces (Jetpack WindowManager on Android).
- **Tabletop mode** (half-folded, like a Z Flip standing on a table): map on top, controls at the bottom.
- **Small outer screen**: the app remains usable at a very narrow width (viewing the map and cards).
- **Tests** on foldable emulators and on at least one real device per family (book, flip).

iPad and Mac (Apple Silicon): a real large-screen layout, not an enlarged phone.

- **iPad**: three panes side by side in landscape (filters and lists, map, card), two in portrait; resizable windows (Split View, Stage Manager) with a fluid transition from one layout to another depending on the available space.
- **Keyboard, mouse, trackpad**: hovering over pins (name preview), right-click for contextual actions, keyboard shortcuts (search, new place, filters), trackpad scrolling and zooming.
- **Apple Pencil**: drawing zones with the pencil, more precise than with a finger.
- **Mac Apple Silicon**: in v1, the iPad version is offered on the Mac App Store (Apple Silicon Macs run iPad apps natively), with the same mouse, keyboard and resizable-window adaptations; in v2, a more native Mac version (Mac Catalyst: menus, toolbar, multiple windows) if usage justifies it.
- **Tests**: iPad in several sizes and orientations, reduced windows in Stage Manager, and Mac.

### Languages

- **v1 in French and English**; texts externalized from the start (ICU format, with plurals), community translations via Weblate (a free software platform).
- **Right-to-left compatible layout** from the start, so Arabic or Hebrew can be added without a redesign.
- **Place names** in the user's language when OSM provides it (name:fr, name:en fields, etc.), otherwise the local name.
- **Units and formats** by region: kilometers or miles, dates, times, currencies for entry prices.
- **Tag synonyms** (to match friends' tags) defined per language.

### Dark mode

- Follows the system setting, with a manual choice possible (light, dark, automatic).
- Dark map derived from the OpenFreeMap Dark style (or Fiord), with the same adjustments as the light style.
- Same pin colors in both modes: the white edge and the dark outline guarantee legibility.
- Interface built on named colors (theme tokens), so that no screen is overlooked.

## Data model

On the phone, a local SQLite database; on the storage, only encrypted packs. The key distinction remains between the place (shared card, derived from OSM) and the personal record on that place.

| Local table | Main fields | Role |
| --- | --- | --- |
| people | id, display\_name, avatar, public\_key, read\_url (HTTPS read address, the one certified in their sharing certificate), is\_me, i\_follow, follows\_me, request\_state (received / sent / accepted request), last\_etag, last\_sync | Me and my friends; one key per person |
| groups, group\_members | id, name ; group\_id, person\_id | Local shortcuts ("friends", "family"), never shared |
| places | id, osm\_type, osm\_id, name, category, geom (point, line or polygon), kind (place / zone), edge (sharp / blurred), address, opening\_hours, website, phone, osm\_tags (JSON: cuisine, diet:\*, outdoor\_seating, happy\_hours, reservation, fee, charge, museum, shop…), photos (Commons links), osm\_synced\_at, status (open / maybe closed / closed), closed\_signals | Shared place card, cache of OSM data |
| saves | id, owner\_id, place\_id, comment, comment\_visibility (private / friends / public), comment\_lang (BCP-47), comment\_tr (JSON, language → my version of the comment), status, price\_level (1 to 4), rating (1 to 5, my rating), custom\_name (my name for an OSM place), sharing (private / friends, friends by default), main\_tag\_id, created\_at, updated\_at | "I saved this place"; also contains friends' decrypted saves |
| tags, save\_tags | id, owner\_id, parent\_id (sub-tags), name, color, icon, osm\_categories ; save\_id, tag\_id ; tag\_mappings: person\_id, their\_tag, my\_tag\_id | Personal tags |
| lists, list\_items | id, owner\_id, name, description, visibility (link / public), link\_key, kind (filter / manual), filter (JSON: tags, categories, statuses, zones by OSM identifier or polygon, exceptions) ; list\_id, save\_id | Sharing lists |
| access | save\_id or list\_id, person\_id | Who can open what: used to compute key wraps |
| media | id, save\_id, file, blurhash, width, height, lat, lon, taken\_at (only for a photo taken at the place), private ("Only me": my photo for my devices only) | Personal photos, encrypted on the storage |

On the storage, a signed index describes the packs:

```json
{
  "version": 4,
  "seq": 42,
  "owner": "ed25519:9fK2…",
  "updated": "2026-10-13T15:10:00Z",
  "device_cert": { "device": "ed25519:…", "box": "x25519:…", "signature": "…" },
  "sharing_cert": { "key": "x25519:…", "location": "https://cloud.example.org/s/…", "rotation": 3, "signature": "…" },
  "revoked_devices": ["ed25519:…"],
  "reads": ["4"],
  "packs": [
    { "file": "packs/b2b256-7c1e….bin", "hash": "b2b256:7c1e…" },
    { "file": "packs/b2b256-b902….bin", "hash": "b2b256:b902…" }
  ],
  "public": { "file": "public/lists.geojson", "hash": "b2b256:3a90…" },
  "invitations": ["b2b256:0c4f…", "b2b256:5d2a…", "b2b256:9e71…", "b2b256:e803…"],
  "signature": "…"
}
```

- Order: indexes are ordered first by the rotation of `sharing_cert`, then by `seq`. A reader refuses an index with a lower rotation than the last one seen. An index with a higher rotation (signed by the master key, so only the owner can produce it) supersedes every earlier index whatever their `seq`, provided it revokes at least the same devices: a stolen device that is not yet revoked cannot block its own revocation by publishing a huge `seq`.
- `seq`: publication counter, incremented at each publication and claimed with a conditional write; it orders indexes within one rotation and may restart with a new rotation. Within a rotation, a reader refuses an index with a lower `seq` than the last one seen (rollback), an index with the same `seq` but different content (fork), which it reports, and a jump of more than 2^20 over the last one seen.
- `updated`: informational only; an index dated more than 24 hours in the future is refused.
- The index is signed by the publishing **device's** key (ordinary devices do not hold the master key); `device_cert` is that device's certificate, signed by the master key. A device listed in `revoked_devices` can no longer publish for any reader that has seen that revocation; new friends find the index at the address given by the invitation link, accept it only if its master-signed certificate certifies that address (or redirects to the certified one), and read the owner's sharing certificate from it.
- `sharing_cert` (signed by the master key), `revoked_devices` (covered by that same master signature, so a stolen device that is not yet revoked cannot revoke the real ones; the list is permanent) and `reads` (format versions the owner can read): inside the index so they share its rollback protection.
- `sharing_cert.location`: the read address, certified by the master key. A reader that finds, at the address it read, an index certifying another address (newer rotation) treats it as a redirect and reads only there. The rotation is a 32-bit unsigned integer and increases whenever the sharing key, the read address or the list of revoked devices changes; each increase cancels the invitations open at that time (see `invitations`). `seq` is an integer up to 2^53.
- `minor` and `crit` (optional): see Format versions.
- `move` (optional): the signed identity change published after the primary device is stolen.
- `hash`: content hash of each pack (256-bit BLAKE2b, algorithm prefixed); the storage's own ETag is never trusted for integrity.
- `public` (optional): the plaintext file of public lists, with its content hash, so that it is verified like the packs. Since 0.9.0-beta.49 it is the manifest of the per-list files (see "Viewing without the app").
- `invitations` (format 4.0, written in every index): one hash per open invitation (of my master key, the invitation key, the rotation, the expiry and the read address written in the link), sorted and padded with dummy hashes to 4, 8, 16… entries (at most 256), also when no invitation is open. The dummies are derived from the vault data key, so every device of mine writes the same ones, and each one changes value at its own period of 1 to 7 days. An invitation link is accepted only if my current index lists it, which is what binds the short, unsigned link to me; only a device that is not declared lost can publish an index that friends accept, and it lists only invitations whose vault record is signed by a device of mine not declared lost, last at most 7 days, have not expired and were created under the rotation of this index's `sharing_cert` (a reader also refuses a link whose rotation is older than the index's). Every device holds the vault data key, so every index carries the field. A reader accepts an index without it.
- Rewriting: the index is always written from the owner's current state, never copied; a device drops the fields it does not know (see Format versions).
- Each pack is bound to its owner (the owner key is part of the authenticated data): a pack copied into someone else's index does not open, so nobody can re-publish my content under their name.

Each pack contains batches: a batch key wrapped for each recipient, then the places, zones and comments encrypted with that key. Once decrypted, a place is a GeoJSON object (a Feature with name, tags, status, comment, its language and versions in other languages, price, rating, OSM identifier), which makes plaintext export immediate.

## Tech stack and self-hosting

Recommendation: TypeScript everywhere, with a local-first React Native app (SQLite, Yjs for synchronization, libsodium for encryption) and a storage chosen by the user (WebDAV, S3, SFTP). No server of the project's own; only existing services remain necessary (tiles, search, OpenStreetMap).

```mermaid
flowchart LR
  subgraph Moi["My phone"]
    App["TrianguLair app\nSQLite + Yjs\nlibsodium"]
  end
  Sto[("My storage\nWebDAV · S3 · SFTP\nencrypted packs + signed index")]
  Ami["A friend's app"]
  OSM["OSM services\nOpenFreeMap · Photon/Nominatim\nOverpass · Commons"]
  uMap["uMap\n(public lists)"]
  App -- "writes (encrypted)" --> Sto
  Ami -- "reads over HTTPS" --> Sto
  App -- "tiles, search, place details" --> OSM
  uMap -- "public GeoJSON" --> Sto
```

The app is the only active component: it reads and writes the encrypted packs on the storages, and queries the OpenStreetMap services directly.

| Layer | Recommended choice | Alternative | Why |
| --- | --- | --- | --- |
| Android / iOS app | React Native (new architecture) + Expo, with no proprietary services | Flutter | One codebase, map as a true native view, neutral governance (React Foundation), publishable on F-Droid |
| Map in the app | MapLibre React Native (MapLibre Native) | — | Library maintained by the MapLibre organization; vector tiles, offline packs |
| Local database | SQLite with spatial extension | — | Fast "places in this zone" queries, offline |
| Synchronization | Yjs (CRDT) | Automerge (its core is WebAssembly, which Hermes lacks); custom synchronization | Conflict-free merging between devices; pure JavaScript, no WebAssembly or native module, same code on the phone and in tests |
| Encryption | libsodium | Web Crypto | Proven primitives, same libraries on phone and browser |
| Storage | WebDAV, S3 or SFTP, behind a common adapter | Read-only HTTPS | Standard, often already available |
| Viewing without the app | Public lists: the web app's public page `/v#<file>`, and uMap; encrypted page in v2 | — | The web app already exists: the page is one route of it, nothing more to host |
| Base map | OpenFreeMap (free vector tiles, no key) | PMTiles on one's own storage; OSM vector tiles; Protomaps API | Free, no account; configurable address (details below) |
| Search | Public Photon or Nominatim | Self-hosted Photon | Search as you type |
| Place cards | Overpass API | — | Opening hours, cuisine, diets, outdoor seating, entry prices |

Possible configurations:

- **Local only**: the app without storage; everything stays on the phone, no sharing.
- **Personal WebDAV**: NAS or server at home; full sharing, nothing with a third party.
- **Nextcloud with a hosting provider**: the simplest route for non-technical users; the provider only sees encrypted data.
- **Fully self-hosted**: in addition, tiles and search on one's own machines, so as not to depend on any public service.

On first launch, the user chooses local-only mode or a storage (WebDAV, S3 or SFTP: address and credentials, plus the HTTPS read address if it differs). They can change later; the app copies everything over (the new read address is certified by the master key, so the change needs the primary device or the 12 words).

### Base map

Recommendation: OpenFreeMap by default, with a configurable tile address and the option of serving one's own tiles from one's storage.

| Option | Cost and conditions | Offline | Role in the app |
| --- | --- | --- | --- |
| [OpenFreeMap](https://openfreemap.org) (public instance) | Free, no registration, no key, no cookie, no announced limit on views or requests; funded by donations | Cache of viewed areas | Default choice |
| PMTiles on one's own storage (S3, HTTPS) | User's own storage and bandwidth costs; one file per region | Yes, by downloading a region | "Everything at home" option and offline maps |
| OSM vector tiles (vector.openstreetmap.org) | Free but limited resources: app identification mandatory, cache of at least 7 days, bulk and offline downloading prohibited | No | Fallback |
| [Protomaps API](https://protomaps.com) | Key required; free for non-commercial use, soft cap of about 1 million requests per month | Via Protomaps downloads | Fallback |

Rules:

- The tile address is never hardcoded: it can be changed in the settings or by a configuration update, without a new app release, as recommended by OSM's usage policies.
- A single tile schema (OpenMapTiles, OpenFreeMap's) so there is only one style to maintain; regional PMTiles files are produced in that same schema (OpenFreeMap publishes its planet data for download, convertible to PMTiles).
- The app identifies itself clearly (User-Agent with name, version and contact) and respects cache headers.
- Attribution visible on the map: "OpenFreeMap © OpenMapTiles, data © OpenStreetMap contributors", with a "Report an error" link to OpenStreetMap. On the main map it is the very last line, centered at the bottom under the floating dock (above the home indicator), small but readable and clickable; the dock, locate and "+" sit above it and never cover it.
- Risk: OpenFreeMap relies on one maintainer and on donations; hence the configurable address, the fallback options, and a financial contribution from the project if it can afford it.

Map style: the app's own "TrianguLair" style by default, light and dark (`triangulairStyle.ts`, bundled in the app; only the tiles and glyphs come from OpenFreeMap): a soft, light, low-contrast style (warm light-grey land, light green parks, soft light-blue water, white minor streets with a thin casing, cream main roads and soft orange motorways, barely visible buildings, dark-grey labels on a white halo); the dark variant keeps the same structure on a dark blue-grey land. Settings › Map › Base map also offers OpenFreeMap Positron (and Dark in dark mode), Liberty and Bright (no dark variant), and a custom MapLibre style address (https only, checked before use). Every choice falls back to the configured addresses, then to a plain background (Error cases). (Jawg, offered in 0.9.0-beta.11, is gone: a device that chose it is back on TrianguLair, and the access token it kept is deleted.)

Over the base map, under the zones and pins (Settings › Map):
- "Show shops and places on the map" (on by default): a small circle (about 13 px) with a tiny white category glyph (simple shapes drawn by the app, `poiGlyphs.ts`: fork and knife, cup, glass, bag, star, cross, tree, train) from zoom 15, the most important first by the tiles' `rank` (a few at 15, more at 16, all from 17), and their names from zoom 16 in a small grey font on a halo, with label collision tuned so most names show on a commercial street (small text, little padding, optional: a name that does not fit leaves its circle alone). Coloured by category on the app's own style (food and drink, shopping, culture and tourism, health, nature, transport), muted grey on the third-party styles. Only drawn when the style shows no places of its own (Positron and Dark draw none; Liberty and Bright keep theirs). A place of the base map that is one of the pins is not drawn again a few metres away: an OSM-linked pin hides its own OSM object (by the tile feature id), an unlinked pin hides a place with a similar name within 40 m (nothing is stored or linked automatically).
- **Tap to add**: a tap on a place of the base map (ours, or the style's own) opens the add form at once, filled from the tile feature: name, position, OSM category `key=value` (from the tile's class and subclass) and OSM reference. OpenFreeMap's tiles are built with Planetiler, whose feature ids are the OSM id × 10 + 1 for a node, 2 for a way, 3 for a relation. The details (opening hours, address, website) are fetched in the background without blocking the form: the decoded object if its name and position agree, else the places around (80 m) matched by name; failing both, the place is saved as a point of its own. A long press elsewhere still opens "places around this spot"; a tap on the empty map still closes the card or folds the filters.
- **Fast local search**: the base map's places already loaded on the device (the `poi` layer of the tiles held by the map; web: `querySourceFeatures` on the OpenMapTiles source, phones: the places layers drawn) give instant results, with no network: "places around this spot" (within 150 m, nearest first), the names matching on the add screen and in the map's search, and "Link to this OpenStreetMap place". The network completes them in parallel, never blocking the list: Overpass with a minimal query (named places within the radius, one clause per key, `out tags center 50`) raced on two endpoints (first answer wins, the other aborted, 9 s at most), and Photon (`/reverse` with `radius` in km and `limit` for the places around; `/api` biased to the point or the visible area with `lat`, `lon`, `zoom` and `bbox`, that area first then more broadly). Results are merged as they arrive, the same OSM object once (Overpass's details over Photon's over the tile's); errors are shown only when nothing at all was found. The network's answers for a spot are kept for the session per ~100 m cell. Photon's public instance is used within its fair-use terms (a few requests per user action, no request under 3 letters, 300 ms debounce, superseded requests cancelled).
- **Map search**: one field (⌕ next to the filters) with two groups, "My places" (local search over names, tags and comments, mine and my friends') and "Around here" (matching names near the visible area: tiles first, then Photon, then Overpass's name search in the visible area when zoomed in, 6 s). A place of mine opens its card; a place around here opens its add form (as tap to add).
- **Link to this OpenStreetMap place** (place card, Edit, my places not linked to OSM): a place of a similar name (poiDuplicates' rule) within 40 m with an OSM reference, from the tiles, else from Overpass and Photon, is offered; after a confirmation my save is relinked to it (`relinkSave`: tags, comment, status, rating, photos, lists kept; position and OSM data from OSM), with Undo for 20 s.
- **Link to OpenStreetMap in bulk** ("Edit these N places…" › "OpenStreetMap"; Settings › My places): my places not linked to OSM (the selection, or all of them; those kept as my points left out) go through the import's matching engine (POIs of small bboxes batched into a few Overpass queries, fail-fast across the raced servers; name similarity and distance), completed by the base map's places already loaded on the device. A summary: confident matches, doubtful ones (several candidates, or an OSM place already in my places, never merged automatically), not found, not checked (offline). "Link the N confident matches" relinks them all in one change of my document (one undo: "Undo" puts each back on its own point as it was), with `relinkSave`'s semantics (tags, comment, status, rating, photos, lists kept; position and name from OSM).
- **Review of the places not linked** (from the tool or Settings): a list (checkboxes; link to the suggestion, skip, keep as my point) and a one-by-one queue (my place and its candidates on a small map, with the distance and the name similarity; Link, Another candidate, Not on OpenStreetMap, Next, Delete this place). A place kept as my point ("Not on OpenStreetMap") is never proposed again (tool, review, card's "Link to…"), until "Propose again": that mark is stored on my save and synced ("Existence of a place"); the other decisions and the candidates found are kept on this device only, so the review resumes without asking the servers again. Every icon the base map draws is tappable on the review's small map and in the "Pick on the map" picker, named or not (nearest within 12 px, all places layers); one drawn without a name ("Unnamed café") is found again on OpenStreetMap by its position and category (within 25 m), and linking it keeps my name.
- "Show public toilets" (on by default): a small "WC" badge from zoom 16.
- "Show drinking water" (on by default): a small water-drop badge from zoom 16. OpenFreeMap's tiles (OpenMapTiles schema) carry amenity=toilets and amenity=drinking_water in their `poi` layer (class and subclass "toilets", "drinking_water"); man_made=water_tap and amenity=fountain with drinking_water=yes are not in the tiles, so with OpenFreeMap only amenity=drinking_water is shown. For a custom style in another schema, toilets and drinking water (all three kinds) of the visible area are asked from Overpass in one query (the app's OSM client, from zoom 15, debounced, per zoom-15 tile, kept in memory for the session).
- "Show metro and tram lines" (off by default): the `transportation` tracks of class rail or transit with subclass subway, light_rail, tram, monorail or funicular, as a solid semi-transparent blue-violet line that reads as a metro (about 3 px at zoom 12 to 5.5 px from 16, trams a little thinner; never dashed, a little lighter where `brunnel` = tunnel), under the style's names, and the stations of the `poi` layer (class railway: station, halt, subway, tram_stop…) as a small marker with their name, from zoom 14. Future: line colours and numbers, and bus routes, from OSM route relations (`type=route`, `route=subway|tram|bus`, with `colour` and `ref`) via Overpass.

Attribution follows the style shown: "OpenFreeMap © OpenMapTiles, data © OpenStreetMap contributors"; "© OpenStreetMap contributors" with a custom style.

Caching: the web app's service worker keeps the base map (style, sprites, glyphs, tiles of OpenFreeMap and of the build's own map hosts; stale-while-revalidate, at most 80 MB, 30 days, keyed without access tokens; docs/self-host-web.md); the phone apps use MapLibre Native's ambient cache (100 MB).

Option on iOS (v2): Apple Maps base map (MapKit, built into the system and free in a native app) instead of OpenFreeMap, at the user's choice. Only the backdrop changes: places remain identified by OpenStreetMap, and pins, color bands, zones and fading are drawn by the app on top. No equivalent on Android, where the "native" map is Google Maps and depends on Google Play Services. Apple's or Google's place data is not used as a base, because their identifiers are not common to both systems and their terms heavily restrict storing and sharing.

Why React Native rather than Flutter: the map is displayed as a true native view, whereas Flutter has to embed it as a "platform view", fully smooth only on Android 14+ with HCPP mode; the same TypeScript will serve a future web page; governance has been neutral since the move to the React Foundation (Linux Foundation). Both are under permissive free licenses (MIT for React Native, BSD-3 for Flutter).

To remain publishable on F-Droid: no Firebase or Google Play Services dependency, no periodic background task, reproducible builds from source code.

## Privacy, security, moderation

Places are sensitive data (home, work, habits): nothing is public by default: a place is shared with friends, and only what the user puts in a public list (or a comment marked public) is visible to everyone.

Privacy:

- Default sharing = friends, adjustable to "private" in the preferences; never public by default: public sharing goes only through a public list, an explicit choice.
- End-to-end encryption: the storage and its host only see encrypted packs; only public lists are in plaintext.
- No continuous geolocation, no location history: position is used only to center the map.
- Photos: automatic removal of EXIF metadata (device make, model, serial, software, and every other field) before encryption; the stored images carry none. The photo's GPS position and the date it was taken are kept, as fields of the photo's record (not in the image), only when it was taken within 300 m of the place it is added to (of a zone's outline), so the photo matches the place ("Taken here · 12 Mar 2025"); a photo taken elsewhere (at home, another place) loses its position and the app says why. That position stays in my own document (my devices, my exports); friends' packs do not carry it.
- Private photos ("Only me"): a photo of mine can be kept for my own devices, whatever the place's sharing ("Shared with the place" or "Only me" when adding it; Settings › Photos, "New photos are private by default", off by default; changeable later from the viewer, with a lock badge on private photos). Its key travels only in my own document, encrypted to my devices, like a private comment; it is never in a friend's places pack, a list or a public page. Made private later, it leaves friends' packs at the next publication and is re-sealed under a new key (its old files deleted); a friend's app erases its cached copy at its next read, but a friend who already opened it may have kept it.
- Adding a photo that fails says which step failed (reading the file, decoding, drawing, encoding, storing), with a copyable "Details" line (type, extension, size, first bytes, step, error; never the name, the image or a position) also kept in the local technical log. When the browser cannot convert a JPEG or WebP already within the format caps, it is stored as it is with its metadata removed at the byte level (a JPEG keeps only its orientation).
- Warning when a place looks like a home (residential address) before adding it to a public list.
- Translation, what runs where: the language of a comment is detected on the device (browser API or local word list). "Translate" for a reader and "Suggest a translation" for the author use the browser's built-in on-device Translator (the browser downloads its language model once from its vendor; the text stays on the device). The only other translator is the user's own Ollama server (address and model in Settings › Translation, kept on that device only, never synced or published), called when the author taps "Suggest a translation" or "Test", for the comments that user reads when automatic translation is on and the browser cannot translate them on the device, and for that user's own comments in the background only on a device where they turned it on. A comment is sent to an Ollama server only if it is the reader's own, or the comment author's own server for that author's comments. No comment is ever sent to a translation service; translations made for a reader stay on the reader's device (cache), never published. The comment author's own server, opt-in by the author: "Share my Ollama with my friends to translate my comments" (Nextcloud app, docs/nextcloud-app.md): the author's Nextcloud calls the author's private Ollama server for the author's friends, through `POST /index.php/apps/triangulair/translate` with a token (random, stored hashed, rotated or revoked by the author, daily and length limits set by the author, nothing stored or logged). The endpoint and token travel to friends only inside an encrypted places pack with no place, sealed to the author's full-friends audience (places minor 6, `triangulair.translate`; never in lists packs, link-only lists or the public file), and are kept in the author's vault so that all the author's devices publish them. A friend's app sends there only comments that author wrote (never the friend's own, never a third party's), shown "Translated by <author>'s server"; the author's server then sees those comments in clear, as the author's own infrastructure. Phones and browsers without the on-device API show no "Translate": the comment's `lang` lets the reader's own browser or system translate it, under their control. For the web app, Ollama must allow the app's origin (`OLLAMA_ORIGINS`), and an app served over https can only call an https address.
- Acknowledged weak point: removing access erases the content from the friend's app at their next synchronization, but not copies made deliberately (screenshots, export, modified app). To be explained clearly in the app.

Security:

- Private key kept in the phone's secure vault (Keychain on iOS, Keystore on Android), backed up only in a form encrypted by the recovery phrase.
- Exception, opt-in per account and said in plain words: "Keys kept in Nextcloud" (Nextcloud app, docs/nextcloud-app.md). So that TrianguLair opens from any browser logged in to the user's Nextcloud without pairing or the 12 words, the identity secret (master seed and vault key, the equivalent of the 12 words) is kept on that server for that account: wrapped on the device with a random 256-bit key K (XChaCha20-Poly1305, bound to the account and owner id), the blob in the app's own table, K encrypted with the server's secret. **The server can open it, by design.** On by default for the server's administrators (who hold the server anyway), off by default for other users (the app says the administrator could recover their keys), never for hosted guests (no account: their keys stay on their device, and the recovery kit is asked for at setup with a reminder until it is saved). Served only to the logged-in account itself (session with CSRF token, or app password), never on a public route; turning it off deletes the copy.
- Public or shared computer: a browser opened with that copy (or a passkey) first asks whether the computer is public or shared. If so, the session is memory-only: nothing of the user's is written to the browser (no database, no secret store, no settings, no service worker, no stored credentials), edits go straight to the storage, and the session ends after 10 minutes without activity, when the tab closes, or with "Log out" (also logging out of Nextcloud).
- Storage credentials (WebDAV password, S3 keys, SSH key) kept the same way; dedicated accesses limited to the app's folder are recommended (Nextcloud app password, S3 key restricted to one bucket).
- All content read from a friend is verified (signature) before display; modified content is rejected.
- Key verification: a QR code exchange, or comparing the safety code (12 groups of 5 digits) displayed on both sides, confirms that the key is the right one.
- Standard encryption libraries (libsodium), no homemade algorithm; external security audit before the first public release.

Moderation:

- No centralized moderation: everyone only sees the content of people they have accepted.
- Blocking a person deletes their key and places from the app, and removes all their accesses.
- A public list is published on its author's storage, under their responsibility.

### Threat model

What we protect: places and comments (which can reveal a home, habits, acquaintances), the contact list, keys and storage credentials.

| Who | What they may attempt | Protection | What remains possible |
| --- | --- | --- | --- |
| Storage host, or anyone with access to it | Read, modify or delete files | Encryption, signatures, anonymous wraps, padding; restoration from local copies | Seeing the data volume, update dates (so when I invite: an invitation needs an index publication), a rough bucket of open invitations, and readers' IP addresses |
| Network observer (public Wi-Fi, internet provider) | Eavesdrop on exchanges | HTTPS everywhere | Knowing that the app is in use and which storages are read, and so guessing who follows whom |
| OSM, tile and search services | Observe requests | No account, local cache, self-hosting possible | Knowing the areas viewed and the searches, tied to an IP address |
| Followed person or follower | Copy what has been opened to them, modify their app | Access removal that erases their cache at the next synchronization | Keeping deliberately made copies |
| Holder of a list link | Forward the link | New link to cut off access | The link stays forwardable until it is renewed |
| Impersonator (fake invitation or fake return link in a friend's name) | Gain access to my places | One answer per invitation, warning when several arrive, including after acceptance (the invitation is kept until 7 days after it expires, and answers created before expiry are still opened then), an answer opened after expiry is never accepted automatically, optional safety code (12 groups of 5 digits or QR) and "unverified" badge until the user marks the contact as verified | Succeeding if the user accepts their friend request without verifying (answers from afar are never accepted automatically, except the redeemer of a pre-accepted link, see the row below and Pre-accepted links), until the real friend's answer arrives and triggers the warning (if an attacker who reads my messages drops that answer, only the safety code helps) |
| Someone who sees the old device's pairing code (one scan, `TLDC1:`: over the shoulder, a photo, a screen share) within its 15 minutes | Get their own device added to my identity | The code holds no key of mine; their request is only a request: the approver must answer Yes to "Do the digits match?" (8 digits of the requesting key, shown on the real new device), a second different request in the same transfer stops it, and nothing is given before Yes | **Weaker than typing digits**: a user who taps Yes without comparing, while the attacker's request is the only one (their own device not scanned yet, or out of range), adds the attacker's device, which then has everything a device of mine has, until declared lost. Matching the 8 digits on purpose needs about 10^8 key tries in 15 minutes |
| Someone who gets a pre-accepted link (one-step hosted invitation) before or instead of my friend: forwarded, intercepted, read over a shoulder | Become my friend without my approval, read what I share with friends, get a space on my server | The link is single use: my server gives its space once (atomically) and says `usedInvite` afterwards; my app accepts by itself only an answer published in the space made with that token, proving the link secret, while the invitation is listed under my current certificate, the only answer and in time; it expires after 7 days; What's new tells me « {name} a rejoint grâce à votre lien » and the hosting screen lists the guest, so I can remove the friend and revoke the space; the real friend, finding the link used, tells me | **The link is a bearer secret**: whoever redeems it first becomes my friend with « Vérifié par le lien », as sure as the channel the link went through (send it to that person only; compare the safety code to be sure). Such a person reads what I share with friends until I remove them |
| The Nextcloud serving the web app, for an invitation opened in an iPhone's Safari and carried into the installed app (install handoff) | Read the invitation during the handoff and answer it first | The sealed bytes are kept one hour and given once; only the id's SHA-256 and the sealed bytes are stored (a database dump or backup alone opens nothing); for a pre-accepted link that server is the inviter's own Nextcloud, which already hosts both spaces; a redemption by someone else makes « Ce lien a déjà été utilisé » appear to the friend | The key travels in the installed app's start address (the manifest request and the page's address reach that server): its operator, or anyone reading its access logs within the hour, can open the invitation; « Copier mon invitation » and « Coller mon invitation » avoid the server entirely |
| Someone who reads a friend-invitation link (forwarded message, shoulder surfing) | Drop answers in my storage through its drop | The drop accepts only small files named like answers, in that invitation's inbox, at most 50, and expires with the invitation; each file is opened with the invitation key and checked like a return link; nothing becomes a friend without my Accept (no more automatic acceptance from afar) | Filling that inbox with junk (deleted at my next sync) or appearing as a friend request with a name hint of their choice: the name is a label, the safety code tells people apart |
| Nextcloud server: its administrator, an attacker who takes it over, or anyone with a full backup (database and `config.php`), for an account with "Keys kept in Nextcloud" on | Recover the account's identity secret and so read all its places, contacts and lists, write in its name, and keep that ability after it is turned off (from a backup) | Off by default except for the server's administrators; explained once in plain words (administrators: at first use, with a switch that deletes the copy; other users: before they opt in) ("Someone who hacks this server or gets one of its backups…", "The administrator of this server could…"); the blob's key K encrypted with the server's secret (a database dump alone is not enough); served only to the logged-in account, on no public route, rate limited; turning it off deletes the copy; never for hosted guests | Everything the 12 words allow, for as long as the copy (or a backup holding it and `config.php`) exists: after turning it off, only an identity change (declaring the primary device lost) cuts this access |
| Someone who takes over a Nextcloud session or app password of an account with "Keys kept in Nextcloud" on | Open TrianguLair as that user from another browser | The key copy is served only with a valid session and its CSRF token (or an app password); Nextcloud's own login protections (2FA, sessions, brute force) | The same as the server: the account's Nextcloud login becomes as sensitive as its 12 words. Revoking sessions stops new unlocks, not a copy already taken |
| Public or shared computer, used for a memory-only session | Keep or recover the user's data after the session | Nothing written to the browser (no database, keys, settings or service worker), the session ends after 10 minutes without activity, at tab close and with "Log out", which also logs out of Nextcloud | A compromised computer (keylogger, malicious extension, memory capture) sees everything while the session is open, and can capture the Nextcloud login itself; the browser's HTTP cache may still hold map tiles and the app's code (no user data), and a service worker installed earlier by another user of that browser may cache map tiles |
| Phone thief | Read local content, write to the storage, pass as me to new contacts | App lock, system vault, remote wipe, random sharing key that the device cannot regenerate, master key absent from ordinary devices, key change and storage access change; read address certified by the master key, invitations valid only while listed in my current index (a revoked device can no longer list any; each invitation record is signed by the device that created it, so it cannot plant one in another device's name; every open invitation is cancelled at the declaration), answers checked against the revocation at the certified address | Reading what was visible between the theft and the revocation, if the app was not locked; inviting in my name before the declaration; serving a stale index to a new contact at an old address whose storage access was not changed, or at a domain I let expire and that it re-registers (only the safety code helps then); if the primary device is stolen, an identity change is needed |
| Access to my messaging or my emails | Intercept an invitation or transfer link | An invitation only contains a temporary key, valid for 7 days; a single answer is accepted; content is re-encrypted on acceptance or expiry; a device transfer requires a separate code and expires in 15 minutes | Seeing whom I send invitations to, and reading what was shared with friends until the invitation is accepted or expires |
| Holder of my passkey (password manager account, synced passkey, unlocked phone) | Open my identity on a new browser | The passkey only releases its PRF output after user verification, and only to its own site; the blob in my storage is useless without it; removing a passkey deletes its blob; an identity change retires the old blobs | A passkey is worth the 12 words: whoever controls it (and the account of a password manager that syncs it) plus my read address gets my master key. Removing a passkey does not erase copies of its blob kept by storage versioning or backups (Nextcloud versions, trash): delete the passkey from the password manager too. A script running on the site (compromised web app) can ask the passkey while I approve a prompt |
| Compromised app code or dependencies | Exfiltrate keys | Open code, reproducible builds, limited and audited dependencies, external audit | Residual risk inherent to any software |
| Contributor of a community map | Vandalize places, flood the map, impersonate another contributor | Every operation signed through its author's index; undo (all, or since a date), exclusion, new invitation link; readers merge only admitted contributors' feeds, bounded in size | Backdated operations escape an undo "since a date"; an excluded person may join again under a new identity with a link they still hold, until a new link |
| Visitor of a community map's public page (no account), or anyone holding the map's link | Flood the moderators with suggestions, pose as someone else, alter or withdraw someone else's suggestion, read others' suggestions | Suggestions are sealed to the creator's and moderators' guest inbox keys (the storage and other visitors read nothing); drops take only small files named like suggestions, at most 50 an inbox (Nextcloud app) and 8 KB each; a message for another map is refused; edits and withdrawals count only with the token of the first message, which only the visitor's browser and the inbox holders know; nothing enters the map without a moderator's "Accept"; the creator can turn the feature off | Filling an inbox until a moderator processes it (others' suggestions then fall back to the link); choosing any pseudonym (it is a label, shown as "(no account)"); an S3 drop's policy cannot be withdrawn before it expires (a year) |
| Visitor of a public page served by a Nextcloud that hosts guests | Ask for accounts in bulk, read others' requests, take someone else's invitation | Requests only while hosting is allowed and an administrator registered a requests key; each request sealed in the browser to that key (the server stores sealed bytes, a random id and the hash of a polling secret); at most 50 pending, 5 per hour per address, 14 days kept; the answer (a single-use invitation) is sealed to an ephemeral key that only the visitor's browser holds | Spending the pending slots until an administrator refuses; whoever controls the server sees that requests exist and when, not their content; the administrator hosts the files (sizes and dates) but cannot read the places |
| Nextcloud server, for « Du nouveau chez un ami » (friends' pings) | Learn who my friends are and what they publish | One ping drop per friend, a random folder and a fixed label, no name; the ping is a few random bytes; at most one alert per drop every 3 hours, and one ping per friend's app every 3 hours, only after a change I can see | When some friend of mine published something I can see (not who, nor what) |
| Nextcloud server, its Notifications app and the push services it uses (Nextcloud's push proxy, the browsers' Web Push services), for « New content to moderate » | Learn what people send me | The notification and the Web Push carry no content: a fixed text, a kind (a file in one of my inboxes, or an account request) and a count; the Web Push message is empty; at most one alert every 10 minutes per kind; Web Push only to known push services, opt-in per browser; a device transfer's drop notifies nobody | The server already sees files arriving in my inboxes and requests being stored; the notification adds that the server tells my devices, and the push services learn when something arrived for me (not what, nor from whom, nor which map or link) |
| Malicious author of a public list (a third party's private address) | Expose someone | Warning at publication, author's responsibility, possible removal by the host | No central moderation to prevent it |

Out of scope: a phone infected by spyware or unlocked (rooted), a state-level adversary targeting a person, physical coercion, full network anonymity (no Tor-style routing). Resistance to future quantum computers is not ensured in v1, but is planned for by identifying the algorithms in the format.

## Advantages, drawbacks and risks

The balance is favorable for a lasting community project, unfavorable if the goal is to quickly compete with commercial apps on place card richness and ease of sign-up.

Advantages:

- **Data sovereignty**: everyone keeps their places at home, encrypted, exportable at any time.
- **Nothing to operate**: no server, no hosting cost for the project, no central database to protect.
- **Strong privacy**: even the storage host can read nothing; each person only sees what has been opened to them.
- **Low cost**: no Google Maps bill; OSM and PMTiles tiles are free.
- **Mature building blocks**: WebDAV, libsodium, SQLite, OSM, MapLibre and React Native are all proven in production.
- **Longevity**: under a free license, and the app keeps working even if the project stops.

Drawbacks:

- **Less rich place cards** than Google: fewer photos, no reviews, opening hours sometimes missing depending on the region.
- **No instant notifications or directory**: friends' additions arrive at synchronization, and people are added by link.
- **Key management**: losing one's recovery phrase means losing access; this is the most delicate usability point.
- **A storage to configure in order to share**: a hurdle for non-technical users.
- **No real removal** beyond the app: a screenshot or a modified app escapes access removal.
- **Mobile publishing cost**: paid Apple Developer account ($99/year) and App Store review on every release.

Risks:

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| Storage setup that discourages users | High | High | Connection wizard, local-only mode to start, list of recommended hosts (for example members of the CHATONS collective) |
| Key management too complicated | Medium | High | Automatic creation, guided recovery phrase, encrypted backup on the storage |
| Flaw in the encryption | Low | High | libsodium, no homemade algorithm, external audit |
| Few users, no network effect | Medium | High | Public lists viewable in uMap without the app, one-click Google import |
| Load on public OSM services | Medium | Medium | Local cache, staggered monthly checks |
| App Store rejection (user-generated content) | Low | Medium | Blocking people in the app; content visible only between people who have accepted each other |

## Existing projects

No project does exactly "a local-first, encrypted place-saving app", but several building blocks and examples are directly useful.

| Project | What it does | Relevance for us |
| --- | --- | --- |
| CryptPad | Encrypted collaborative suite whose sharing links carry the key in the fragment (#) | Proven model for "with the link" lists |
| Nextcloud | Self-hostable storage with WebDAV and read-only sharing links | Reference storage |
| Yjs | CRDT library for local-first and collaborative applications | Synchronization between devices |
| uMap | Collaborative maps on OSM, self-hostable | Compatible export format, no social dimension |
| Organic Maps / CoMaps | Free offline maps with bookmarks | Export target (KML/GPX) |

## Legal and publishing

### Data attributions and licenses

| Source | Obligation | In the app |
| --- | --- | --- |
| OpenStreetMap (ODbL) | Visible credit to OSM contributors | "© OpenStreetMap contributors" on the map, with a link to the license page; same on the cards |
| OpenFreeMap and OpenMapTiles | Credit appreciated (OpenFreeMap) and schema license (OpenMapTiles) | In the same attribution line |
| Wikimedia Commons photos | Author and license of each photo (often CC BY or CC BY-SA) | Credit and license under each photo, with a link to the source |
| Wikipedia excerpts | CC BY-SA: credit and link | "Source: Wikipedia" under the description |
| Public lists | A public list contains data derived from OSM; the ODbL then requires distributing it under the same license | Automatic ODbL notice in the public GeoJSON; legal analysis to be confirmed |

### Code license

The GPL-3.0 originally considered poses a known problem with the App Store, whose terms add restrictions incompatible with it. Choice: MPL-2.0, a "file-level copyleft" free license (any modification to a project file must be republished), accepted on the App Store, the Play Store and F-Droid, with no special agreement for contributors to sign.

### Store rules

- **Privacy**: published privacy policy (required by Apple and Google); Apple's "data collected" and Google's "data safety" forms declaring that no data is collected by the project.
- **User-generated content**: Apple requires ways to block and report; the app lets users block a person and report a public list to its author and to the host. The fact that all content comes from accepted people should be highlighted during review.
- **Account deletion**: there is no account on a project server; "Delete all my content" covers Apple's requirement, to be documented for the review.
- **Encryption**: declaration of encryption use to Apple (standard algorithms and open code, presumably exempt from export formalities); in France, encryption built into the app to protect content (as opposed to that provided by the system, such as HTTPS) makes it a cryptology means providing confidentiality, whose supply is subject to prior declaration to the ANSSI (French national cybersecurity agency), even with standard algorithms; Apple asks for the certificate to publish on the French App Store. Decision: make the declaration in phase 0 (free, file-based, a few weeks), confirming the current procedure.
- **Costs**: Apple Developer account ($99 per year), Google Play account ($25 one-time), F-Droid free with reproducible builds.
- **Name and identity**: name, icon and visuals of its own, to avoid any brand confusion.

### Personal data (GDPR)

- The project processes no personal data: no server, no account, no audience measurement.
- Each user stores their data on the storage they choose; use between friends falls under the private sphere.
- The privacy policy lists the third-party services contacted directly by the app and what they see (IP address, area viewed, search): OpenFreeMap, Nominatim or Photon, Overpass, Wikimedia, uMap, and the storage of each person followed.

### Crash reports

No automatic sending. In case of a problem, the user can share the local technical log themselves (without content or keys) by email or in a project issue; an automatic sending option, disabled by default and going to a self-hosted service, may be considered later.

## Project: quality and governance

### Development method

**One codebase, three targets**: the app is developed with Expo (React Native), which produces from the same code the iOS and Android apps and a web version. Only the map has two implementations, behind a common interface: native MapLibre on phones, MapLibre GL JS in the browser.

**The web version is a full client, less protected than the phone apps** (decided for 0.9: the iOS, Android and web apps can be used interchangeably with the same identity):

- It is an installable, offline-capable web app (PWA), self-hosted as static files (docs/self-host-web.md); each release ships it as a zip.
- Every screen says plainly what is weaker than on a phone: keys and the database live in the browser (keys wrapped with a non-extractable browser key, database not encrypted at rest), no Face ID or system keychain, and the browser may drop its data (deleting the Home Screen icon on iOS does). The recovery kit is the safety net, and the app lock with a code is offered.
- Known limits: no SFTP; WebDAV and S3 only with storages that allow the web app's origin (CORS), the user's and each friend's; no receiving of places shared from other apps; links open in the browser, not in the installed app; sync only while it is open.
- A non-HTTPS address (no WebCrypto) still says not to use it for real places.
- It may later serve as the basis for the web viewing page planned for v2.

**Native apps for real trials and publishing**: built in the cloud (Expo's build service, which also produces the iOS version without a Mac, with the Apple Developer account) or on a Mac; distributed for testing through TestFlight, the Play Store internal test and an Android installation file, then published on the App Store, the Play Store and F-Droid.

**Agent-based development**:

- A coordinator agent breaks down the work according to this spec, defines the interfaces between modules, integrates and verifies.
- Agents work in parallel, each on its own branch, on independent modules: encryption and format, storage adapters, synchronization and merging, OSM data, map and pins, screens and flows.
- Tests act as the contract: a module is only integrated if it passes its own tests and the integration tests.
- An agent that did not write a module reviews each sensitive part (encryption, synchronization, keys).
- The spec and the repository are the single source of truth, since every agent starts without memory.
- Remaining human: tests on real devices, product trade-offs, accounts and procedures (stores, ANSSI), and the external audit of the encryption.

### Testing strategy

| Level | What is tested | How |
| --- | --- | --- |
| Business logic | Filters, filter-based lists, deduplication, tag matching, merging of changes, deletions | TypeScript unit tests, and property-based tests (randomly generated data) for merging and deduplication |
| Encryption | Encryption and decryption, signatures, tamper detection, key rotation and revocation | Test vectors published with the format specification; systematic tampering tests; random analysis of received files (fuzzing) |
| Cross-version compatibility | Reading content produced by previous versions, and vice versa | Archive of packs produced by each published version, re-read on every new version |
| Storages | WebDAV, S3, SFTP, HTTPS | Integration tests against real servers started for the occasion (Nextcloud, MinIO, SFTP server, web server), with simulated failures: timeout, full quota, rejected credentials, interrupted write |
| Synchronization | Multiple users and devices, conflicts, access removal, stolen device | Simulations of complete scenarios, without interface |
| User flows | First launch, adding a place, invitation, list, import, loss and theft | End-to-end tests on iOS and Android simulators |
| Display | Form factors, font sizes, display zoom, dark mode, foldables, iPad, Mac | Automatic screenshots compared with the previous version |
| Performance | Targets from the Non-functional requirements section | Reference dataset (10,000 places, 200 friends) on a reference device, on every release |
| Production chain | Reproducible builds, dependencies | F-Droid build verification, audit of dependency licenses and vulnerabilities, public list of components |

Before the first public release: beta via TestFlight and the Play Store internal test, then an external security audit of the encryption and synchronization.

### Governance

- **Code** on the project owner's Forgejo forge, the project's public address; agent-based development happens on a private GitHub repository, which Forgejo mirrors automatically, and which can be abandoned at any time without losing anything.
- **Contributions** under MPL-2.0, with a simple certificate of origin in each commit (DCO) rather than an assignment agreement; contribution guide and code of conduct.
- **Data format**: public specification in the repository, versioned; every change goes through a written proposal, discussed before being coded, so that other apps can read and write the same format.
- **Security**: vulnerability reporting policy (dedicated address, coordinated disclosure within 90 days), fixes published as a priority.
- **Translations** on Weblate, open to everyone.
- **Design**: theme tokens and icon style sheet (24 px grid, 2 px stroke, rounded ends, dark outline) so that contributions stay consistent; icons under CC0 or a compatible license.
- **Releases**: semantic versioning, changelog, regular publication.
- **Funding**: recurring donations (Liberapay or Open Collective), and possible applications to funding programs for privacy-focused free software (for example NLnet); identified needs: Apple Developer account, security audit, support for OpenFreeMap.

## Items to specify

To be decided before coding:

- [ ] Base map hosting: decided (OpenFreeMap by default, see Tech stack)
- [ ] First-launch flow: decided (see First launch)
- [ ] Adding a second device: decided (see First launch)
- [ ] Phone loss and theft: decided (see First launch)
- [ ] Encrypted format versions: decided (see Architecture)

Flows to detail:

- [ ] Editing and deleting: decided (see Features)
- [ ] Error cases: decided (see Error cases)
- [ ] Following a list without being a friend: decided (see Features)
- [ ] Viewing without the app: decided (public lists: the web app's public page and uMap in v1; encrypted page in v2)
- [x] Imports: decided (see Features); Mapstr and Pin Drop export formats verified (T-009)

Non-functional requirements:

- [ ] Performance targets: decided (see Non-functional requirements)
- [ ] Background: decided, synchronization during use and right after closing, with no periodic task
- [ ] Screen adaptation, languages, dark mode: decided (see Non-functional requirements); no specific accessibility work in v1
- [ ] Threat model: decided (see Privacy, security, moderation)

Legal and publishing:

- [ ] Attributions: decided (see Legal and publishing); impact of the ODbL on public lists to be confirmed
- [ ] Store rules: decided; ANSSI declaration to be made in phase 0; code license: MPL-2.0
- [ ] Crash reports: decided, no automatic sending

Project:

- [ ] Testing strategy: decided (see Project)
- [ ] Governance: decided (see Project)

## Open questions

- [x] Exact format of the encrypted packs: compact binary format inspired by JWE, specified in [`docs/format/`](format/README.md) with test vectors (T-201).
- [ ] Refresh frequency while the app stays open.
- [ ] Offer a default storage to beginners (partner host), or only a wizard?
- [ ] Project name: TrianguLair chosen; check the domains (triangulair, and triangulaire to redirect typos) and trademarks on TMview (classes 9 and 42).
- [x] Exact format of the Mapstr export (for import): verified on a real export (T-009), see "Importing your places".
- [ ] Funding for the Apple Developer account and the security audit.
- [x] Community language: English (repository, issues, spec); the app is translated via Weblate.

## Roadmap

1. **Phase 0 — scoping (2 to 3 weeks)**: validate these specs, mockups of the main screens, prototype of the encrypted format and of invitation by link, declaration of the cryptology means to the ANSSI.
2. **Phase 1 — local app (3 months)**: places, zones, tags, filters, OSM cards, closed places, import and export, adaptation to all screens (foldables, iPad, Mac), without sharing.
3. **Phase 2 — sharing (3 to 4 months)**: storages (WebDAV, S3, SFTP), keys and recovery kit, invitation and return link, multiple devices, loss and theft, friends' places and What's new, link-only and public lists, "View on uMap" link; security audit.
4. **Phase 3 — opening up**: publication on the stores, documentation, call for contributors.

Durations estimated for one or two part-time people; to be readjusted after phase 0.

## Sources

- [WebDAV, RFC 4918](https://www.rfc-editor.org/rfc/rfc4918)
- [JSON Web Encryption, RFC 7516](https://www.rfc-editor.org/rfc/rfc7516)
- [libsodium documentation](https://doc.libsodium.org)
- [Yjs](https://docs.yjs.dev)
- [Abandoned price tag proposal (OSM wiki)](https://wiki.openstreetmap.org/wiki/Proposal:Restaurant_Classification)
