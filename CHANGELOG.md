# Changelog

All notable changes to TrianguLair are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). The release workflow
(`.github/workflows/release.yml`) uses the section of the version it publishes as the release notes.

## [Unreleased]

Friend invitations with a space on my Nextcloud in one step: « J'envoie un lien et c'est tout ». The friend types a first name and lands on the map; friends both ways, nothing to accept on either side; the recovery kit later.

### Added

- **Pre-accepted links** (invitations made with « Héberger mon invité sur mon Nextcloud », also by a hosted guest within their credits; docs/SPEC.md "Pre-accepted links"): by creating the link, the inviter approves whoever redeems it. Single use, 7 days as before.
  - **The friend's one screen**: « Sam vous invite », their first name or pseudonym (prefilled when the inviter typed one in the new « Son prénom (facultatif) » field) and « Continuer »; then the map with the inviter's places. Identity made silently, space made and connected, they follow the inviter and share back. No recovery kit step at that moment.
  - **The inviter taps nothing**: their app asks their server who took the link's space and reads the answer there (`answers/<invitation id>.bin` in the friend's new space, with a proof of the link secret); it is accepted by itself only with the right secret, from that very space, once, in time. No friend request, no « Accepter »: What's new says « {name} a rejoint grâce à votre lien »; the friend's places come with their first publication; the hosting screen lists the new guest with their credits.
  - **« Vérifié par le lien »** on both sides (the key came with the link, the link secret proved the redeemer); the safety code stays under « Vérifier (facultatif) » for the curious, and comparing it makes it « Vérifié ».
  - **Used or expired**: « Ce lien a déjà été utilisé : il ne marche qu’une fois. Demandez-en un nouveau à {name}. » before anything is made, with « C’était vous ? » (add this device from the first one); an expired link says it expired.
- **The recovery kit later, gently** (guests who joined in one step): a reminder in Réglages and an item « Enregistrez votre phrase de récupération » in What's new « À traiter », with one line on why (« Vous n’avez pas de compte sur ce serveur : si ce navigateur est effacé, ces 12 mots sont le seul moyen de retrouver vos lieux »); the reminder on the map comes once they have a place of their own, or after 3 days. The kit screen also offers a passkey when the browser supports PRF.
- **iPhone and iPad: install first, then everything connects there**: iOS gives the Home Screen web app its own storage, so an invitation opened in Safari no longer makes anything there: « Installez d’abord TrianguLair sur votre écran d’accueil » with the three steps (Partager › Sur l’écran d’accueil › Ajouter). The installed app starts on the invitation by itself (a one-hour, single-use handoff kept sealed by the Nextcloud: the page's address and the manifest's `start_url` point at it), with « Copier mon invitation » / « Coller mon invitation » as a fallback; « Je ne peux pas installer » goes on in Safari after a warning. Any first launch in Safari shows the same screen (« Continuer dans Safari »). Set up in Safari already: a reminder on the map, « Pour ne rien perdre, installez l’app », with « Transférer vers l’app installée » (the usual adding of a device), and « Vous avez commencé dans Safari ? » in the installed app.
- **Android**: on an invitation or a first launch in Chrome, Edge or Samsung Internet, « Installer TrianguLair » (one tap with the browser's prompt, else its menu steps); nothing is blocked, the installed app shares the browser's storage and opens connected. Firefox for Android is treated like iOS.
- **Location help**: when the position is not allowed or location is off, a card with the steps of this platform only (iPhone Safari or Home Screen app, Android browser or installed app, desktop browser) and « Réessayer »; the first « Centrer sur moi » says in one line what the position is used for.
- **Nextcloud app**: `api/v1/handoff` and `api/v1/handoff/take` (the invitation carried into an iPhone's installed app; needs `occ upgrade`: table `triangulair_handoff`), `web/invite.webmanifest`.
- **Nextcloud app**: `join/info` and `join/accept` answer `usedInvite` for a token whose space was taken; `POST …/hosted/<guestId>/invite/status` tells a hosted guest who took an invitation they made (the same answers as `hosting/friend/status`).

### Changed

- Invitations without a space on my Nextcloud keep the friend request (« Accepter »): nothing binds their answer to one redemption. A friend who already has a storage gives the space back and answers as before.

## [0.9.0-beta.70] - 2026-12-29

Add screen: OpenStreetMap – Google Maps links for places from the base map or the search.

- **Add screen**: a place from the base map or the search shows « OpenStreetMap – Google Maps » (the OpenStreetMap link opens the object, to check or update it).

## [0.9.0-beta.69] - 2026-12-29

Translation of comments in any language: European and regional languages detected on the device, unknown or mixed ones detected by the translation source; newly readable friends' comments translated first.

### Fixed

- **A friend's comment in a language the device could not place stayed untranslated** (user report on 0.9.0-beta.68: « Ostatu sinplea : pizza, plato combinado, entsaladak… », Basque with Spanish words, showed on the card without « Traduit automatiquement… »). The background translation only took comments the device classified as French, English or another known language; an « unknown » one was skipped.
  - **The translation source detects it**: a comment the device cannot place (an unlisted language, or mixed) with at least 3 words is now always sent to the active source to detect and translate (my Nextcloud with `detect_language`, Ollama in strict JSON with the language's code), within the quota and the queue's rules; the code found is kept, and the second version reuses it. It is skipped only without a working source; a source that cannot tell (Ollama answers `"lang": "und"`, my Nextcloud then answers 422, the browser's translator needs a language) gives « non traduisible : langue inconnue » in the list. On the card itself (background queue off), my server or Ollama detects it the same way.
  - **Comments that just became readable go first**: a friend's places appearing (after a storage change, a sync) put their comments in the queue at once, places on screen first, without waiting for the pause between two comments.
  - **Label**: « Traduit automatiquement du basque · Voir l'original » / « Translated automatically from Basque · Show original ».

### Added

- **More European languages recognised on the device**: the official languages of the European Union, Norwegian, Icelandic, Welsh, Luxembourgish, Albanian, Turkish, Bosnian, Serbian, Macedonian, Belarusian, Ukrainian, Russian, and regional ones (Catalan, Basque, Galician, Breton, Occitan, Corsican), by common words, letters and spellings; Cyrillic languages told apart by their letters. Conservative: a mixed or close text goes to the translation source. Their names in French and English, with the right elision (« de l'islandais », « du néerlandais »).

## [0.9.0-beta.68] - 2026-12-29

Fixed: a friend accepted without storage who later gets one (offered space, first storage, move) now tells their friends the new address; hosts learn it from their Nextcloud too; offers show as accepted. Needs `occ upgrade`.

### Fixed

- **A friend accepted without storage stayed « unverifiable » and unreadable after getting one** (user report on 0.9.0-beta.67: Hugo accepted Fred's request while Fred had no storage, then offered him a space on his Nextcloud; Fred's app took it and showed « Connecté : Hébergé par le Nextcloud d'un ami », but Fred's page on Hugo's side still said « Offert : son application le prend à sa prochaine mise à jour », « Fred n'avait pas de stockage quand vous avez accepté : sa clé n'a pas pu être vérifiée » and « Fred n'a pas encore de stockage : rien à lire »). Cause: a contact accepted without storage is kept with their sharing certificate only, without read address, and nothing ever brought the new one: a later storage (an offered space, a first storage, a move) is certified in a new certificate that only their own index carries, at an address the other side does not know, and the way a move is noticed (the old storage's signed redirect) has no old storage to start from. Hugo's app also took the offer down only once Fred « published », which it could not see. And Fred's own answer, made without storage, recorded « Hugo sees my places » off, although the answer screen says « Les vôtres lui seront visibles quand vous aurez connecté un stockage ».
  - **My friends' new address comes by itself**: for each contact without read address, my app makes a drop on my storage (Nextcloud 29 and later, S3) and publishes a request next to my index, sealed to that friend's key (`addr/<name>.bin`, a name only the two of us can derive). Their app, once it has a storage, uploads its current certificate there (signed by their master key, as for a storage move), once per drop and certificate, again at each pass until it is taken, and also at its first pass after updating: stuck cases heal by themselves. My app checks the certificate against the key I accepted, reads and verifies their index at the address it certifies, then records it: they become checkable (the safety code can be compared as before), are followed, and their places show; the drop and the request go.
  - **A space I offered, from my server too**: my Nextcloud keeps which hosted guest redeemed each invitation (`POST …/api/v1/hosting/friend/status`: `open`, `redeemed` with the space's read address, or `unknown`), so my app adopts the friend's address there even before their note (or from an older app), verified the same way. The friend's page then says « Accepté : Fred utilise l'espace offert sur votre Nextcloud » instead of « Offert ».
  - **Sharing back without storage**: answering an invitation without storage now records « they see my places » on, published with my first storage; an answer made by an earlier app gets it turned on once, when that friend's request for my address is found.

## [0.9.0-beta.67] - 2026-12-29

Fixed: a newly added device could stay without a friend's places (places retried when keys change, older keys and invitation keys shared through the vault, self-heal); clearer friend-page messages.

### Fixed

- **A hosted friend's second device showed none of the inviter's places** (user report on 0.9.0-beta.66: the inviter's page said « Rien de ses lieux ne s'ouvre sur cet appareil… », and opening the app on the first device changed nothing). Reproduced with the whole history (an invitation with a space on my Nextcloud, the friend joins and answers, the answer becomes a friend request, accepted or not, days of use, a device added, also with the answer given on 0.9.0-beta.64). Two causes:
  - **A key that reached a device later never opened anything**: a friend's packs that none of my keys opened were remembered as such, and every later pass stopped at their unchanged index (same ETag, or same content) before looking at the packs again. A device that read the inviter once without the key (paired while the first device still ran an older app, the invitation key not yet in my vault) stayed empty until the inviter published a change. The packs are now tried again as soon as my keys for that friend change, also when their index did not.
  - **A new device had only my current key**: after a key change (a device removed), a friend whose app has not read my new certificate yet still seals to my earlier key, which only my older devices kept. My earlier keys now travel in my vault (encrypted, vault value `sharing-keys-previous`), and every friend is read with them.
- **Self-heal**: each pass of every device writes again what my other devices miss in my vault (invitation keys of links I answered, earlier keys) when the vault's copy lacks some of it, also when another device wrote its own view over it. Each device also says which friends it opens and which it cannot (`friends-reach`), and reading a friend from their page uses the same keys as a sync pass.
- **The friend's page and Settings › Sync say it in plain words**: « La clé qui ouvre ses lieux n'est encore que sur « Téléphone ». Ouvrez TrianguLair une fois sur « Téléphone » : elle arrivera ici toute seule, avec ses lieux. » when another device of mine opens them, else « Léa ne partage encore aucun lieu avec vous. Rien à faire de votre côté : ses lieux apparaîtront ici dès qu'il ou elle en partagera. »

## [0.9.0-beta.66] - 2026-12-28

Fixed: false "not found in OpenStreetMap" flags from partial Overpass answers (cleared automatically), simpler closure card; translation through my Nextcloud from any origin, translation queue no longer stalls on bad items.

### Fixed

- **A linked place that exists and is open showed « Peut-être fermé — Introuvable dans OpenStreetMap (signal fort) »** (user report on 0.9.0-beta.65, iPhone, flagged on 23 December). The closed-place check read "absent" from an element missing in an Overpass answer whenever the OSM API did not confirm it: an API error, timeout or rate limit, a 404, or more than 10 missing elements in one batch (the API budget per batch) all gave a strong "not found" signal. An Overpass instance answering 200 with an empty or partial result (a mirror being rebuilt or lagging behind, the main instance busy so the check failed over) therefore flagged every place of the batch it left out: up to 40 of the 50 places of a batch, up to 120 of the 150 checked in one run, or all of them when the OSM API did not answer. Now a place is only ever "deleted" when the OSM API answers 410 Gone (or shows the element `visible: false`); anything else is inconclusive and changes nothing (asked again at the next run), and an Overpass answer with none of 5 or more elements asked is not read at all.
- **Existing false flags clear themselves**: places with that "not found" flag are checked again at once (not in a month); when OpenStreetMap answers the element is there, the flag goes, with its What's new and « À traiter » entries. A closure I confirmed stays as I answered.
- **My Nextcloud's translation from the web app on another address** (user report on 0.9.0-beta.65: in a self-hosted web app, « Traduction : l'Assistant Nextcloud — ne fonctionne pas — Mon Nextcloud est injoignable », while the web app served by the same Nextcloud said « fonctionne »). Causes: the preflight of « my server » (`…/api/v1/translate/mine`) did not allow `Cache-Control` and `Pragma`, which Safari lists for a `no-store` request (nor `OCS-APIRequest`), so the browser refused the request before it left; and Nextcloud's own refusals before the route runs (not logged in: a wrong or revoked app password, its rate limit's 429, a brute force throttle) had no `Access-Control-Allow-Origin`, so they too reached the app as a network failure. The preflight is answered without login (any origin; `Authorization, Content-Type, OCS-APIRequest, X-Requested-With, Cache-Control, Pragma`; `GET, POST, OPTIONS`), and every answer of the translation routes, Nextcloud's refusals included, is readable from any origin (no credentials), as the hosted routes since 0.9.0-beta.65; a wrong app password, which Nextcloud refuses before any app runs, gets the header from its login failure event (`AnyLoginFailedEvent`). Storage settings made with the « WebDAV » form and an app password use the Nextcloud before `/remote.php/…` whatever the folder (the account's root folder was left out). The error says what failed: « Mon Nextcloud (host) répond, mais ne laisse pas ce site lire sa réponse (CORS) », « Rien ne passe depuis ce site vers mon Nextcloud (host)… », « … n'a pas accepté l'identifiant « alex » et son mot de passe d'application (HTTP 401) », or the HTTP status. Tested in a browser with the web app on another origin than a real Nextcloud (app password, no cookies).
- **The background translation stuck on a few comments** (same report: « 691 / 694 commentaires traduits » that never moved, « ça fait du sur place »). Causes: the queue always took the first item left and, when it failed, waited and tried the same one again, so one bad item held back the others forever; a comment longer than my server's limit (2,000 characters by default) was refused before being sent and reported as « no translator »; and one text failing in the Nextcloud Assistant (a task that failed, or that a small model took more than 30 s for) set the Assistant aside for 10 minutes, so the state said « not ready » meanwhile and the same text failed again afterwards. Now an item that fails waits (10 min, doubled) while the next ones go on; after 3 failures (at once when it is too long or of a language nothing could name) it is given up, « non traduisible », and Réglages › Traduction says « 691 / 694 commentaires traduits, 3 impossibles (trop long, erreur) » with « Voir les commentaires non traduisibles » (each with its reason) and « Réessayer ». A failure counts against a comment only when it is known to be the comment's, or once the source answers its own short test: a Nextcloud or Ollama that is down marks nothing. The records are in my synced document, so all my devices wait the same way and show the same counter. A translation saved that keeps nothing (a comment that already holds 6 versions, a review gone) no longer comes back at every pass. On the Nextcloud side, a text that fails is said so (`textOnly`) and the Assistant is no longer set aside for the others; a task being run gets up to 50 s; a language its provider does not offer, with no Ollama, is a 422 `languageNotOffered` instead of « not configured ».
- **Réglages › Traduction no longer says « Les traductions faites pour moi restent sur cet appareil »**: since 0.9.0-beta.61 they are kept in my synced private space, for all my devices (« … sont gardées dans mon espace privé synchronisé, pour tous mes appareils »).

### Added

- **« Déplacé ou redessiné sur OpenStreetMap »**: when the linked element was deleted (410) and the same place (same name, same kind) stands within 50 m under another element (a node merged into its building, redrawn under a new id), the place is not "maybe closed": its card proposes « Relier au nouveau », one tap, with Undo; nothing is linked by itself.

### Changed

- **A clearer card for a place in doubt**: one question, two answers « Il est fermé » / « Il est ouvert », a discreet « Plus tard », and one small line « Vérifier : OpenStreetMap – Google Maps » (as the existence line). Gone: « Je sais », « Confirmer la fermeture », « Toujours ouvert », and the « Fermé ou disparu » / « Je l'ai vu ouvert » / « Vérifier sur… » section that repeated them below. A temporary closure asks « Est-il toujours fermé ? ». The existence section's check links use the same small line.

## [0.9.0-beta.65] - 2026-12-27

Hosted guests: devices added from another origin, friends' places on a new device, storage settings published when adding a device, precise error messages; recovery kit step simplified (one "Save", optional check); the app opens on the map.

### Fixed

- **A hosted guest's new device on another address than the hosting Nextcloud** (user reports on 0.9.0-beta.64: pasting the other device's code said « Votre stockage n'a pas donné ses clés à cet appareil (no answer) », the 12 words « Rien ne répond à cette adresse », from a self-hosted web app; it worked from the Nextcloud's own address). The hosted routes answer every origin on every answer now, also Nextcloud's own refusals before the route runs (its rate limit's 429, a brute force throttle), which had no `Access-Control-Allow-Origin` and so reached the app as a network failure; their preflights also allow `Cache-Control` and `Pragma`, which Safari sends with a `no-store` read (the read addresses of friends' Nextcloud folders too). Anonymous reads never send the browser's cookies (`HttpsReadOnlyAdapter`). Tested in a browser with the web app on another origin than a real Nextcloud: a hosted guest's new device pairs by pasting the codes, another restores with the 12 words.
- **A device added soon after joining got no storage** (« Local uniquement »): the approval now waits for my vault to be published with my storage settings, which « Ajouter un appareil » signs itself instead of leaving them to the next regular sync.
- **A new device listed friends without their places** when they had not accepted my answer to their invitation yet: until then only the invitation's key opens their places, and it stayed on the device that answered. It now travels in my vault (encrypted) to my other devices. A friend whose places none of my keys opens says so (« Rien de ses lieux ne s'ouvre sur cet appareil… », Settings › Sync and the friend's page).
- **The new device says what failed**: which address (hosted space, Nextcloud link…), the file, the HTTP status or the browser's own error, whether the server answers at all from this site (« Le serveur répond, mais ne laisse pas ce site lire sa réponse (CORS) » / « Rien ne passe depuis ce site… accès au réseau local »), and for a hosted space a button to do the same step on the Nextcloud's own web app. With the 12 words, the address field shows again after a failure.

### Changed

- **Recovery kit step, without friction** (user report, a hosted guest on Safari for Mac: « Je ne peux pas passer à l'étape d'après »). The 12 words are shown at once, large and numbered (« Assurez-vous que personne ne voit votre écran » above them), no « Afficher ma phrase » button. One « Enregistrer » does the best the device offers: the browser's password manager (Credential Management API, Chromium), the share sheet on a phone, else the clipboard (« Copiée — collez-la dans vos notes ou votre gestionnaire de mots de passe »), always one block with the words (without numbers), the address and the notes; plus « Imprimer / PDF ». Gone: « Copier l'adresse », « Copier les notes » and « Le partage n'est pas disponible ici… ». « Continuer » is enabled once saved, copied or printed, or « Je l'ai notée » ticked (a line says so until then); it opens the app. The word check is optional and light (2 words tapped among 4, or « Vérifier plus tard », no typing); « Vérifiez votre phrase de récupération » stays in Réglages and What's new until it is done, and the phrase stays on the device until then. Same step for the first launch reminder, a hosted guest (on the guest screen itself), a community contribution and a guest becoming an account.
- **Opening the app lands on the map** (« Quand j'ouvre la webapp je veux que ça soit sur la carte »): an installed web app relaunched from the Home Screen or the Dock, a reload or a restored tab on another tab, Settings, What's new, sync, contacts, devices, the trash or the kit opens on the map. Links that target something (an invitation, pairing, a public list or community, a place, a What's new notification tap) still open there, and so does an address followed in a browser tab.

## [0.9.0-beta.64] - 2026-12-27

Fixed: hosted guests could not publish (parallel writes refused by the guest lock), so adding or removing a device failed; precise error messages. "Not on OpenStreetMap" no longer makes a place personal (review list for existing ones), "Add to OpenStreetMap" link, clearer OSM notes; hosted guests no longer see offer buttons.

- **Hosted guests**: no « Offrir un espace sur mon Nextcloud » buttons (the server is not theirs); their invitation switch reads « Avec un stockage sur cette instance », within the credits the host gave them.
### Fixed

- **A hosted guest (a space on a friend's Nextcloud) could not publish, add a device or remove one** (user report on 0.9.0-beta.63: the first device approved the new one without an error, the new one « ne marche pas », and removing it failed with « La déclaration n'a pas abouti (unreachable) », while Réglages › Stockage › Tester la connexion succeeded). Cause: the Nextcloud app writes a guest's files under one lock and did not wait for it; a publication writes up to 6 files at once, so every write but the first got a bare HTTP 500, which the app reports as « storage unreachable ». The connection test writes one file at a time, so it passed. Not caused by the folder layout of 0.9.0-beta.62: a guest's folder is found by its file id wherever it is (`TrianguLair/Invités/…`), and a host whose own data is in another folder keeps it there. Fixed on both sides, each enough by itself: the Nextcloud app waits for the guest's lock (up to 20 s, then 503 `busy` with `Retry-After`), and the app sends its writes to a hosted space one at a time (and tries a `busy` write again), so a guest whose host has not updated the Nextcloud app yet is fixed too. Nothing to do after updating: the pending publication goes out at the next sync; add the new device again from « Ajouter un appareil ».
- **The new device says why** it could not take its keys instead of « Un problème est survenu »: what the storage answered (« Votre stockage n'a pas donné ses clés à cet appareil (HTTP 500) »), an answer that is not for this device's code, or another storage address; and when it was approved but could not keep its keys. A failed publication, declaration of loss or device removal gives the server's answer too (« unreachable, HTTP 503 busy »).
- **« Pas sur OpenStreetMap » no longer makes a place personal** (user report: a real restaurant answered « pas sur OpenStreetMap » in the review silently became a personal place and lost its Google Maps link). Two save fields now (synced, backward compatible): `osmAbsentAt` (not on OpenStreetMap: never proposed again by the matching) and `personal` (true only when I choose « Lieu personnel »). The review's and the picker's answer keeps the place public: Google Maps link, existence line « Pas sur OpenStreetMap · Ajouter à OpenStreetMap – Google Maps ». Places marked before this version stay personal until I decide: nothing is reclassified by itself.

### Added

- **Réglages › Avancé › Mes lieux › « Lieux personnels (N) »**: my places treated as personal (name, tags, town), the ones marked during an OpenStreetMap review first (« Marqués lors d'une revue OpenStreetMap : vérifiez ceux qui sont des lieux publics »), each with « C'est un lieu public » / « Garder personnel ». What's new › À traiter: « N lieux marqués personnels à vérifier », once.
- **Place card**: a public place of mine not on OpenStreetMap shows « Pas sur OpenStreetMap · Ajouter à OpenStreetMap – Google Maps »; « Ajouter à OpenStreetMap » opens the note / iD form there (never for personal places, zones or friends' places).
- **Friends' packs**: `personal: true` on a place its owner treats as personal (places minor 9, friends' packs only; older apps read the pack without it): no Google Maps link on a friend's home. Data: CRDT key `personal`, schema 15, projection 14.
- Tests against a real Nextcloud (CI job "nextcloud app (docker)"): a hosted guest publishes, adds a second device (the way a hosted space has: the new device shows its code), which gets the hosted storage from the vault and publishes, removes it, and restores with the recovery kit; and the layout of the report (the host's own data in a nested folder, a former guest moved to `TrianguLair/Guests/`, 8 parallel writes of the guest all written).

### Changed

- **OpenStreetMap note of « Ajouter à OpenStreetMap »** in the usual style of mapping apps' notes, clear to mappers who do not know TrianguLair: « Lieu manquant : restaurant « Paulownia », à cet emplacement. Je l'ai vu sur place. », the suggested tags (`amenity=restaurant`, `name=Paulownia`), the English sentence when the app is in another language, then `#TrianguLair` (instead of « noté avec TrianguLair »).

## [0.9.0-beta.63] - 2026-12-27

What's new and preferences synced across devices; friends list "Last edit" and one What's new summary per friend; optional notification when a friend publishes (pings to a drop on my Nextcloud, no polling); "OpenStreetMap – Google Maps" links on the existence line; hosting offer buttons in blue.

### Added

- **« Me prévenir de ses nouveautés »** ("Let me know when they have something new"), off by default, on a friend's page, with a default for all friends in Settings › What's new; with a Nextcloud storage only (« Disponible avec un stockage Nextcloud »), and only for a friend I share with (« Disponible quand vous partagez avec cet ami »). My app makes one upload-only link per friend (`inbox/<random id>/`, no name) and publishes it in a pack sealed to that friend (lists minor 3, `notify_drop`, docs/format/notify-drop.md; older apps ignore it); their app pings it after publishing a change I can see, at most once every 3 hours; my Nextcloud notifies « Du nouveau chez un ami » (no name, no content, at most once per link every 3 hours, with the Web Push when on), cleared when the app opens, which deletes the pings and shows What's new. No polling. Community maps: not yet. **Upgrade the TrianguLair app in Nextcloud.**
- **Friends list: « Dernière édition : 24 déc. »** (« Last edit: Dec 24 ») in small muted text under each friend's name, in Amis et listes and in the friends screen: the newest addition or change (comment, tags) among the places that friend shares with me, from their pack already received; the year only when it is not this year; nothing when they share no place. The order of the list is unchanged.
- **Place card**: a place that simply exists shows « OpenStreetMap – Google Maps », both links, same small size (instead of « Existe (sur OpenStreetMap) » + Google Maps).

### Changed

- **What's new: one summary per friend** instead of one item per place: « Anaïs : 4 ajouts · 2 modifications » ("Anaïs: 4 added · 2 edited"), merged with later syncs while unread (counts and time updated), a new one once read. A tap lists the places (name, ajouté / modifié), each opening its card, and « Voir sur la carte » shows only those added; read state is that of the summary. New photos keep their own item.
- **What's new is the same on all my devices** (user reports: « les nouveautés ne sont pas synchronisées entre appareils », « si j'ai un stockage, tout devrait être synchro »). Reading What's new, answering or « Ignorer » on one device now clears the same items on my other devices at their next sync: read, handled and ignored are marks in my own document (sealed to my devices, never published; compact hashed keys, pruned), and each item has the same key on every device, whatever its id or time there (a friend's first places grouped on one device and listed one by one on another are the same news; a closure flag raised again after « Toujours ouvert » is new). Refused translation proposals and handled hosting offers follow the account the same way; closure answers, friend requests and suggestions without an account already did.
- **Settings that follow the account**: theme and language (when chosen), Réglages › Traduction (automatic translation, background translation and its languages), the simple or detailed form, friends' colours, « Héberger mon invité sur mon Nextcloud » and the offers I made, photo quality and « privée par défaut », and the hints and banners I dismissed. What stays on each device: keys, device id and name, storage access, the app lock, caches, the map's position, the filter bar and friends shown, push notifications, the translation source and Ollama address, the schedules of this device's checks. This device's values move into my document once, silently, at the first launch (the device migrated last wins, lists are merged). docs/SPEC.md "Settings that follow the account".
- **Réglages › Traduction**: the background translation text says what it does since 0.9.0-beta.62 (« chaque commentaire et chaque tag reçoit une version en français et en anglais… »).
- « Offrir un espace sur mon Nextcloud » and « À tous mes amis sans stockage » are now primary (blue) buttons, easier to see.

## [0.9.0-beta.62] - 2026-12-27

Friend invitations with a hosted space on my Nextcloud (credits, offers to existing friends), one visible TrianguLair folder (My places / Guests), no import popup for invited people, other languages translated into French and English, places created in my places and community maps at once, small Google Maps link by the existence line. Needs `occ upgrade`.

### Added

- **Comments and tag names in any language end up in French and in English** (user request: « La traduction doit exister en français et anglais, mais si quelqu'un saisit dans une autre langue, elle peut rester et on génère alors automatiquement la version en anglais et en français. »). A French original gets an English version, an English one a French version, and an original in another language (Spanish, Dutch, German, Italian, Japanese…) stays as it is and gets both. The local detector now recognises other languages when it is clear (common words of the main European languages, non-Latin scripts) apart from texts too short or ambiguous to tell (still skipped, except tag names, translated into both as labels). When the device cannot name the language, the translation source detects it (my Nextcloud: Task Processing `detect_language`, or Ollama answering the language code with the translation; my browser's Ollama: the same), and the code is kept with the original (`comment_lang`, a review's `lang`: no format change). Readers see the version in their app language with « Traduit automatiquement de l'espagnol · Voir l'original » (« Translated automatically from Spanish · Show original »), the original one tap away; authors see their original. Both versions count against the quota (the 80 % stop and the priorities are unchanged); comments skipped before as another language are found again. **Upgrade the TrianguLair app in Nextcloud** for the detection by Ollama (`detect` on `translate/mine`).
- **Place card**: « Existe (sur OpenStreetMap) » is now smaller, with a small « Google Maps » link beside it (the one beside « Itinéraire » is then not repeated).
- **Friend invitations bring a space on my Nextcloud** (user report: a friend who accepted my link saw « Invérifiable » and « Pas de stockage »). When my storage is a Nextcloud with the TrianguLair app that lets me host, « Ajouter un ami » shows one switch, « Héberger mon invité sur mon Nextcloud », on by default and remembered: the invitation then carries a single-use hosted-guest invitation, sealed to the invitation key next to my index (the link is unchanged). My friend without storage just taps « Accepter »: their space is made and connected, their app publishes at once (my places and theirs, the friendship can be verified), and the recovery kit is asked for. A friend who already has a storage gives the space back. Hosted guests can do the same while they have « invitations avec stockage » (3 by default, Nextcloud › Administration › Partage › TrianguLair; per guest in « Inviter quelqu’un sur mon serveur »: +1, aucune, sans limite); each accepted one consumes a credit on the server, atomically, and at 0 the switch gives way to « Votre invité devra choisir son propre stockage ». The host sees who invited whom, and can suspend or delete a guest's space. **Upgrade the TrianguLair app in Nextcloud** (new columns).
- **A space on my Nextcloud for friends I already have** (« je peux faire en sorte que des amis déjà invités soient désormais bénéficiaires d'un stockage chez moi automatiquement ? »): « Offrir un espace sur mon Nextcloud » on a friend's page, and « À tous mes amis sans stockage » in Amis and in « Inviter quelqu’un sur mon serveur ». The offer (30 days, same credits) is sealed to that friend next to my index. A friend without storage gets it by itself (their places are published there, the recovery kit is asked for) and What's new says « {nom} vous héberge sur son Nextcloud »; a friend with a storage sees « {nom} vous propose un espace sur son Nextcloud » in « À traiter », Accepter (the usual verified move) or Ignorer. Unused offers expire and give the credit back.

### Changed

- **A new place in my places and community maps at once, offered only where it fits** (user request: « quand je crée un lieu, je le crée soit chez moi soit sur une liste communautaire. Pourquoi pas les deux ? … ça doit être proposé à la création d'un lieu que si c'est dans la bonne zone »). On the add form (search, base map, point), « Où » is no longer one choice: « Mes lieux » (checked by default) and one checkbox « Dans la carte … » per community map I contribute to, any combination, at least one. With « Mes lieux » too, saving creates my place and my contribution to each map checked in one go, linked to my place like a copy from a list (the card shows it once, « Aussi dans la carte … »; « Mettre à jour dans la carte » keeps the map's category); my tags, ♥ / « Pas encore testé » and comment go with it, never an « Seulement moi » comment, and a private place goes into no map. The map's category comes from the place's OSM category in the map or my tags of the same name; only when none does, the form asks for one of the map's categories. A map is listed only when the place matches « Ce que je contribue » to it: with « Mes lieux selon un filtre », only when the place matches the filter (zones, tags, categories, status, price), and then pre-checked; with « Sélection à la main » or nothing chosen, always, unchecked. Maps not offered are named under the choices (« Non proposé : … »). Community maps have no area of their own, so my filter is the only criterion; place cards have no « Ajouter à une carte communautaire » action any more (since 0.9.0-beta.46), so there is nothing to filter there. Tests: which maps are offered (inside / outside a zone, a tag and its sub-tags, every criterion, no filter, by hand), the map's category, the link kept; end to end, a place inside the zone (both checked, my card with « Aussi dans la carte », the map with 1 place) and a point outside it (the map not offered).
- **Nextcloud: everything TrianguLair in one visible folder** (user request): `TrianguLair/Mes lieux/` (my places, the only folder under my public link) and `TrianguLair/Invités/<pseudo> (<id>)/` (one folder per hosted guest), names in my language, found by file id if I rename or move them. Upgrading moves the former layout once per user (never copied: the public link, drops, devices and guests' tokens keep working; interrupted moves finish at the next request), with one log line. Sharing `TrianguLair/` or `Invités/` is flagged (« Ce dossier contient les espaces de vos invités : ne le partagez pas ») and never accepted for friends' CORS or drops. A guest folder deleted by hand shows « Espace supprimé » to the host and « Votre espace a été supprimé par l'hébergeur » (choose another storage) to the guest. A phone connecting with Login Flow uses the app's folder, never the parent. **Upgrade the TrianguLair app in Nextcloud.**
- **No « Importer depuis Mapstr, Google… » for invited people** (same report: pointless, they already see their friend's places). Whoever came in through a friend's link or any join flow never gets the import / example offer; wherever it can still appear it has « Plus tard », which puts it away for good, with « Vous pourrez importer plus tard dans Réglages › Importer ».

## [0.9.0-beta.61] - 2026-12-26

Automatic French ↔ English translation of comments and tag names, whole stock included, translations keeping their comment's access; one translation source in the settings; discreet "Check on Google Maps" link on most place cards.

### Added

- **Comments and tags translated automatically, French ↔ English, the whole stock included** (user request: « Il peut détecter la langue du commentaire ? … et traiter tout le stock de commentaires, pas que les nouveaux ? », « en créant les tags de langue »). Réglages › Traduction › « Traduire automatiquement les commentaires (français ↔ anglais) », on by default (it acts only when a translation source works), with « 312 / 1 140 commentaires traduits » and Pause / Reprendre. A persistent background queue, while the app is open, in small batches: my tags and sub-tags named in one language get the missing French or English name (marked « traduit automatiquement » in the tag editor until I correct it; never over a name I set); my comments (places, zones, my community reviews) get a version in the other language, published with them, so friends and community readers need no translator; comments by others in the other language are translated into my app language and kept in my encrypted data, shared by my devices (each comment translated once for all of them). Order: tags, then places on screen, then the most viewed, then the newest. With my Nextcloud as the source it stops at 80 % of my daily limit and goes on the next day; it backs off when the source fails; it resumes after a restart or on another device, and two devices never translate the same comment (a claim with an expiry in my data). Editing a comment translates it again. Originals are never changed. Language detection is local (common words and character statistics); very short, mixed or other-language comments are left alone.
- **Same access rule for translations**: a translation is readable by exactly those who can read its comment. Mine go with the comment under its visibility (« Moi uniquement » stays mine). A friend's comment I translate is sent to that friend only, and their app attaches it to their comment by itself (beside the original, never over a version of theirs), so it then reaches their readers; until then my copy stays on my devices. A community review's translation is published in that map's own data (community feed minor 4: a review's `tr`/`tra`, and a `tr` operation for someone else's review, attached only while its comment is unchanged). Older apps ignore the new fields.

### Changed

- **The discreet « Check on Google Maps » link on every place card** (user request: « ça m'intéresse presque toujours, en petit discret »). The small muted text link beside « Directions », anchored at the place's position with its name, was shown only on my places not linked to OpenStreetMap; it is now on every place card, in read and manage modes: my places (linked or not), friends' places, community places, and places of the base map or of the search (their add form). Never for a place marked « Personal place » nor for a zone; when the existence section already shows its own Google link (a place in doubt), only that one. The public pages (public list, public community page) stay free of third-party links.
- **Translation: one source, shown as such** (user request: « Si un système de traduction est configuré … on en utilise un seul et une fois qu'il marche on enlève les autres »). Réglages › Traduction says « Traduction : <source> — fonctionne » with « Tester »; the other methods appear only under « Utiliser une autre méthode » when it does not work (« Réinitialiser » goes back to the automatic choice: my Nextcloud, else my saved browser Ollama without a Nextcloud, else this browser's translator). Saved settings of unused methods are kept but ignored. Nextcloud › Paramètres › TrianguLair: the Assistant when it works and no Ollama fields, else the Ollama server.
- **Friends' use of my translation is chosen in one place**: « Mes amis peuvent utiliser ma traduction pour lire mes commentaires » in TrianguLair › Réglages › Traduction, with the friends' daily limit beside it; the switch is gone from the Nextcloud settings page (which keeps « Revoke the key » while a key is active). **Upgrade the TrianguLair app in Nextcloud.**

### Documentation

- docs/nextcloud-app.md: after replacing the app's files, restart PHP-FPM (a stale route cache made new routes answer 404; YunoHost: the PHP version is the one of `/etc/php/*/fpm/pool.d/nextcloud.conf`); the stock translation and the daily limit (raise `ownDaily` to go faster); one source; friends' sharing set in the app.

## [0.9.0-beta.60] - 2026-12-24

Translations: Nextcloud Assistant used only when it really works (scheduled tasks polled), silent fallback to Ollama, clear error reasons; drop probe no longer writes files.

### Fixed

- **Translations through my Nextcloud fall back to my Ollama when its Assistant does not actually translate** (user report, 0.9.0-beta.59: « Tester » said « Mon Nextcloud a répondu par une erreur », and nextcloud.log showed « Failed to get a provider for the translate task »). Nextcloud's translation now counts as available only when Nextcloud names the provider that would run Task Processing's translate task (or a translation provider offers languages); the task carries the provider's language codes (`detect_language` when the source is unknown), this app, the user and a custom id; a synchronous provider runs at once, any other is scheduled and polled until its worker answers, 30 seconds at most (90 for « Tester », for a model that is loading), where Nextcloud's own `runTask` waited forever. A failed task's error message is the reason shown when no Ollama takes over. Which source answered and why one was skipped are logged at info level (never the text). When it fails in any way, the request goes to my Ollama server silently (an info line, not an error) and Nextcloud's translation is left aside for 10 minutes; « Tester » always tries it again and says which source answered. Without an Ollama address in Nextcloud › Settings › TrianguLair, the one my TrianguLair uses is tried; without a model, the server's first chat model. Thinking models (qwen3.5…): `think: false`, any `<think>…</think>` removed, `keep_alive`, 120 seconds for the test (a model's first load can exceed a minute).
- **Nextcloud › Settings › TrianguLair no longer says « rien à régler »**: the Ollama fields are always there, open when Nextcloud's translation is not available (or failed a moment ago), folded under « Ou un serveur Ollama » as its fallback when it is.
- **Translation errors say why**: the route answers `{error, message, url, model, status}` and the app (Réglages › Traduction › Tester) and the Nextcloud settings show it: no translation source, « Mon Nextcloud ne joint pas le serveur Ollama à l'adresse … » (the address as the server sees it), model not found, timeout, the HTTP status.
- **The guest drops' upload test no longer fills nextcloud.log with « Cannot set extra headers for non-existing file '…/tlprobe-….tls' »** (an error Nextcloud 34 logs for every upload to a file drop): the test now sends `If-Match` with an entity tag no file has, so Nextcloud goes through every check (the drop's password, public WebDAV, TrianguLair's drop rules) and answers 412 without writing anything; a test that passed is repeated at most once a day (the share itself is still checked at each opening of the map). **Upgrade the TrianguLair app in Nextcloud** (its drop preflight allows `If-Match`). Tests: the probe (412 ok, nothing deleted; a refusal with its status; no answer is « unknown »), its daily rhythm, the reasons shown; Nextcloud CI: a scheduled Task Processing provider run by a worker is polled and used, the same provider with no worker falls back to Ollama with no error logged, a failed task's message is returned, the settings page shows the Ollama fields, failures carry their reason, the upload test writes nothing and leaves no error in nextcloud.log.

## [0.9.0-beta.59] - 2026-12-24

Translations through my own Nextcloud (its Assistant, or an Ollama it reaches, Tailscale/Headscale addresses included), one clear settings model; no import/demo prompt on a device joining an existing account.

### Added

- **One clear way to translate comments: through my Nextcloud** (user report: « entre les options de Nextcloud qui a un assistant réglé pour les traductions, les réglages Nextcloud › TrianguLair et les réglages dans TrianguLair directement on ne s'en sort pas »). My Nextcloud translates, automatically, with **its own translation when the administrator set one up** (the Assistant: Task Processing's « Translate » on Nextcloud 30+, e.g. integration_openai pointing to Ollama, llm2, translate2; a translation provider on Nextcloud 28+, e.g. integration_deepl), **else with the Ollama server** I set in Nextcloud › Settings › TrianguLair (until now only for friends translating my comments). My own app now uses it for every comment I read (friends', community maps', my own), on any of my devices, at home or away, through a logged-in route (`api/v1/translate/mine`: my storage's app password from any origin, or the browser's session with its CSRF token; no friend key): Ollama stays private and may speak plain http (no mixed-content block, no `OLLAMA_ORIGINS`). Own daily limit (1,000 by default, apart from my friends' quota), same length limit. Order in the app: on-device translator, then my Nextcloud (« Traduit par mon serveur »), then an Ollama server my browser calls directly. Nextcloud › Settings › TrianguLair has one « Traductions » section: « TrianguLair utilise les traductions de ce Nextcloud (Assistant : …) : rien à régler », or the Ollama server (seen from the server), model and « Tester »; then « Mes amis peuvent aussi l'utiliser pour traduire mes commentaires » with their daily limit (friends' translations use the same source). The browser/CSP paragraph is gone from that page: the app tells Nextcloud the browser-called Ollama address itself. In TrianguLair › Réglages › Traduction: « Traduction par votre Nextcloud : prête (Assistant : … / Ollama, modèle …) » or « Pas de traduction sur votre Nextcloud : demandez à l'administrateur… », with « Tester »; the browser-called Ollama is folded under « Avancé (sans Nextcloud) » when my Nextcloud translates, offered as the alternative when it does not, and the main setting without a Nextcloud. **Upgrade the TrianguLair app in Nextcloud** to get it. Tests: provider order, labels, refusals (daily limit until the next UTC day, Ollama down for a few minutes), the settings' three cases; Nextcloud CI: route authentication, limits, a test app's translation provider used first for me and my friends, Ollama again once it is gone.

### Changed

- **Tailscale and Headscale addresses count as a private network** for the Ollama address in Nextcloud (default `private` policy): `100.64.0.0/10` (and MagicDNS names that resolve to it) is accepted, like `fd7a:115c:a1e0::/48` and other IPv6 unique local addresses; link-local addresses stay refused. docs/nextcloud-app.md has a short « Ollama on another machine over Tailscale or Headscale » section (`OLLAMA_HOST=0.0.0.0`, `curl -g`, IPv6 addresses between brackets).

### Fixed

- **A new device of an existing account no longer offers « Importer depuis Mapstr, Google… » or « Me montrer avec des exemples »** (opening TrianguLair from Nextcloud on a new browser, keys kept in Nextcloud: the places were found and loaded, but the map still showed the empty-account offer): the offer, on the map and in Settings › Advanced, is now for a genuinely new, empty account only. A device that joined an existing account (another device, the 12 words, a passkey or the copy kept in Nextcloud), or whose storage holds an index or a vault entry of another device of mine, never gets it, and never gets example places. While the places may still be on their way (first sync pass not finished), the map shows a neutral « Chargement de vos lieux… » instead. Tests: the decision (new account, joined account, storage with another device's data, places present, first pass pending), and end to end a second browser restoring from the Nextcloud key copy (mocked) shows the places and never the offer, while a brand-new account still gets it.

## [0.9.0-beta.58] - 2026-12-24

Suggestions without an account show in What's new without opening the map; Nextcloud notifications for drops in any TrianguLair folder; card comments aggregated at the top, my own community contributions shown once.

### Fixed

- **A suggestion without an account now shows in What's new › « À traiter » without opening the map** (a comment sent from a community map's public page was listed under « Suggestions sans compte (1) » on the map's screen, but nothing came up in What's new or on the bell): the apps of a map's creator and moderators read their guest inboxes in the background at sync passes (at most every 3 minutes, and 20 seconds after the app comes back to the foreground), not only when the map's screen opens. Each pending suggestion is its own item, « Nouvelle suggestion de {pseudo} sur « {map} » » with the place or the comment, with « Accepter » / « Refuser » on the item; a tap opens the map's screen at that suggestion (shown first, marked « Ouverte depuis les Nouveautés »). Join requests of visitors who made an account are items too (« {pseudo} demande à contribuer à « {map} » », « Accepter comme contributeur » / « Ignorer »). They count on the bell, the « Nouveautés » row and the app's icon, and leave when processed on any of my devices. Tests: a sync pass reads the guest inboxes of the maps I moderate (rate-limited, sooner after coming back to the foreground), items leave once refused here or processed on another device.
- **The Nextcloud notification « New content to moderate » now comes for suggestions dropped in a TrianguLair folder other than the Nextcloud app's setting** (the creator got no notification, and no Web Push, although the suggestion arrived): the Nextcloud app recognised a drop only under the folder named in its own setting, while the app's storage may name another one (settings typed as WebDAV, a folder chosen on a phone). Uploads to such a drop still worked from a page served by the same Nextcloud or from a phone (no CORS needed), so the drop said « prête », but the upload was not taken as a TrianguLair suggestion and notified nobody (and a page on another origin was refused). A TrianguLair folder is now the setting's or any folder holding the app's own files (`index.json`, `vault.bin`), for drops and read links alike; the user notified is the one who made the drop's link. Also: the folder setting learns the folder again when it was deleted and made again at the same address, and opening What's new always clears the notification. The Nextcloud CI job reproduces the report with the app's code (drop made by the self-healing path, the page's upload from the same origin) and checks the notification in Nextcloud's notifications API and table, and the Web Push, for both folders. **Upgrade the TrianguLair app in Nextcloud** (Apps, or `occ app:update triangulair`) to get it.
- **Everyone's comments together at the top of the card, and my own comment only once** (user report on a place of mine that is also in a community map I created: « je veux voir les commentaires à la suite en haut, agrégés. Et par ailleurs je vois deux fois mon commentaire »): the top of the card lists my comment, then my friends', then the community maps' contributors' (accepted suggestions « (sans compte) » included, also on my own places now), each under its author with its coup de cœur / à tester bubble, translatable and with clickable links as before. « N amis » only says who saved it (avatars, dates, status, tags) and no longer repeats the comments. My own contributions to a community map are never shown as another person: my reviews there (my member key, the same on all my devices), the suggestions I sent without an account and claimed, and accepted suggestions whose token this browser still holds (the review's claim key is now kept in the merged map). The same text as my comment shows once; a different one (I changed my review in the map) shows discreetly under my comment, « Dans la carte « M » : … ». The community map itself is no longer counted or listed as a friend (« Carte « M » » in « N amis »): its tags and information stay in « Aussi dans la carte ». One contributor key is one person, whatever the pseudonym (even a single letter). Tests: the comments model (my place and my review in the map with the same and a different text, a claimed suggestion, a suggestion from this browser and a stranger with the same one-letter pseudonym, a friend and a contributor), and on a card (one comment, then my changed review in the map under it, no « 1 ami » for the map).

## [0.9.0-beta.57] - 2026-12-24

Fixed: a confirmed closure came back in "To handle", and a cancelled invitation link came back in Friends.

### Fixed

- **A confirmed closure no longer comes back in What's new › « À traiter »** (« Votre lieu « X » n'existe peut-être plus d'après OpenStreetMap », dated again after each check, while the card said « Fermé (vous l'avez confirmé) »): an entry recorded by a check that read my answers before they arrived (the card's check while I answered, or another device before the sync) was dated after the answer, so it never counted as answered, and such a check could write « maybe closed » over the confirmed closure. A check now applies my answers as they are when its result is written; a confirmed closure never makes a new entry (until « Il a rouvert »), counts on all my devices whatever OSM data they have, and settles every entry of the place; entries of places that need nothing any more (closed, answered, or no longer flagged in the place cache) leave « À traiter » on the next load. « Toujours ouvert » keeps the place quiet while the OSM closure tags stay the same; a material OSM change flags it again. Tests: confirmed closure then repeated checks (including a late answer), stale entries, synced closure with different OSM data, « Toujours ouvert » with an unchanged then changed OSM state, « Il a rouvert ».
- **A cancelled invitation link no longer comes back in Friends** (« Invitation du … — Invitation envoyée — en attente », after « Annuler le lien » several times): the cancel removed the invitation from my vault, but the vault merge keeps the union of invitation records, so another device of mine that still had it brought it back. « Annuler le lien » now writes a tombstone in my vault (`icancel`, synced to all my devices, kept 30 days, past the longest an invitation lasts with its answer grace period): every merge drops the cancelled invitation, it is never listed or published again, and copies already brought back are hidden on the next load. A drop that could not be removed at the cancel is removed again at the next pass. An invitation expired without an answer leaves « Invitations en attente » by itself (an answer that arrives in the grace period brings it back as answered). Tests: cancel on one device while another still has it (merge both ways, two devices syncing), a resurrected copy hidden, expired invitations.

## [0.9.0-beta.56] - 2026-12-24

A Nextcloud reached as plain WebDAV is recognised and connected as Nextcloud (drops work); the TrianguLair folder can be moved or renamed in Nextcloud or from the app.

### Added

- **Move or rename the TrianguLair folder in Nextcloud after it was made**: the settings keep the folder's Nextcloud file id; moved or renamed in Nextcloud Files, the folder is found again by that id (WebDAV SEARCH) and each device's settings follow it (a write no longer recreates an empty folder at the old address: the WebDAV adapter asks first, `beforeCreateRoot`). Its public read link and the drops are shares of the folder: they follow it, so the certified read address stays valid. Settings › Stockage › « Déplacer ou renommer le dossier » does it from the app (a WebDAV MOVE, nothing copied). The Nextcloud app's folder setting follows the folder by its file id too (the page inside Nextcloud takes the new address when the public link is the same), and Nextcloud › Settings › TrianguLair gets « Move or rename » beside « Save ».

### Fixed

- **Drops on a Nextcloud set up as WebDAV** (« Suggestions sans compte » said « Votre stockage ne permet pas le dépôt direct » on the creator's own Nextcloud): any WebDAV settings whose address is a Nextcloud's (`/remote.php/dav/files/<user>/…`, or the legacy `/remote.php/webdav/…`, including a Nextcloud installed in a sub-folder) now get Nextcloud drops, the server taken from the address. Such settings are marked as Nextcloud ones once, silently, when `status.php` does not say otherwise (the old value is kept aside in the secret store), and a « WebDAV » copy of the same folder (from the vault, the form) no longer takes the Nextcloud fields away. « Use my Nextcloud account » keeps its Nextcloud settings even when a sync pass refused with the old credentials, and new storage settings check the drops again at once.
- **A Nextcloud typed as WebDAV is connected as Nextcloud**: the « WebDAV » form saves a Nextcloud's TrianguLair folder (`…/remote.php/dav/files/<user>/TrianguLair/`) as Nextcloud settings and offers « Utiliser mon compte Nextcloud » (the Nextcloud form, Login Flow) for it; settings taken from the vault (pairing, restore, another device's change) get the same treatment.
- **No misleading status while unknown**: « Vérification de la boîte de dépôt… » while the first check runs on opening the map screen; « Votre stockage (WebDAV simple) ne permet pas le dépôt direct… » only for a WebDAV storage that is not a Nextcloud, with the reason as a detail (« stockage non reconnu comme Nextcloud »). Tests: detection (sub-path install, legacy address, generic flavor upgraded, plain WebDAV unsupported), the status line, the reconnect path; the Nextcloud CI job makes a working drop from settings stored as generic WebDAV.

## [0.9.0-beta.55] - 2026-12-23

Fixed: suggestions without an account (and personal-link suggestions, invitation answers, device transfers) could not be uploaded to Nextcloud drops; drops now repair themselves and report their status.

- **Suggestions without an account reach the creator's Nextcloud again** (« Le dépôt de la carte n'a pas répondu »): the public page's upload to the drop now sends `X-Requested-With`, without which Nextcloud's public WebDAV refuses every upload (HTTP 401) when its administrator turned off outgoing federated shares (Settings › Sharing › Federated Cloud Sharing). Uploads of personal links' suggestions, invitation answers and device transfers get the same fix.
- **A guest inbox without a working drop heals itself**: when the drop could not be made (no answer, e.g. the web app opened on another origin than the Nextcloud), it is made again each time the map screen opens and at most once per sync pass, with a growing delay after failures, then published. A published drop is checked (its share still there and upload-only, an upload test that notifies nobody) on opening and every 12 hours, and made again when its share was deleted or expired.
- **Nextcloud sharing rules handled**: an enforced link password gets a random strong one, published with the drop in the sealed feed and sent by the page as Basic auth (the Nextcloud app accepts such drops, preflight included, on Nextcloud 31 and later; same origin and phones on 29 and 30); an enforced expiry is asked within its maximum and pushed back before it comes; the OCS error (HTTP status and message) is kept.
- **Clear status in « Suggestions sans compte »** (map screen): « Boîte de dépôt prête », « … impose un mot de passe… (géré automatiquement) », « Votre Nextcloud refuse les liens de dépôt publics (réglage Partage › Autoriser le téléversement public) », links disabled, Nextcloud 28 (no public WebDAV), or the HTTP status, with « Réessayer ». On the public page, the suggestion link comes with a detail line: no drop published, storage refused (HTTP n) or unreachable (no address shown).
- The share id of a guest inbox's drop is kept, so deleting a map removes its Nextcloud share too. Tests: a maximal suggestion seals within the drop's 8,192-byte cap (so size was not a cause); the Nextcloud CI job runs the whole flow against a real Nextcloud (creator's drop, visitor's maximal suggestion, creator reads it; federation off, enforced password and expiry, public uploads off, session mode).

## [0.9.0-beta.54] - 2026-12-23

Places of a tag and the Activity icon, moderation notifications (Nextcloud and Web Push), richer contributions on community maps (categories, coup de coeur / to test, link, status), deleting a community map, and turning an account-less contributor into an account with their contributions.

- **Keep the suggestions made without an account by creating one** (French « Créer un compte pour garder vos contributions et faire vos propres listes »): after a suggestion is sent on a community map's public page, and on each suggestion waiting, a discreet link leads to the account request on a server that takes them (pseudonym filled in; "Install and keep my data where I want" as the second choice), or to the app's first launch. An account made in the same browser then takes over what it kept: it contributes to the map under the pseudonym, the accepted suggestions become its own (a claim signed with the suggestion's token: nobody can claim someone else's), the waiting ones become its own contributions (edit and withdraw in the app), and its join request goes to the moderators. Community feed minor 3 (`gk`, `member.claims`).
- **One approval for an account and a map**: an account request made on a community map's public page names the map (sealed); an administrator who moderates that map can "Also accept as contributor of the map {name}" (checked by default), and the new account is admitted without a second validation. Moderators see the other new accounts' join requests among the suggestions without an account ("Admit as contributor" / "Ignore").
- **The account request and the invitation say that the administrator cannot read your data** (end-to-end encrypted) and that you can host TrianguLair yourself and move your data at any time, with "How to do it" (docs/self-host-web.md, new section "Move your data from a hosted space": Settings › Storage › Change storage).
- **Delete a community map** (creator only, the map's screen): one confirmation with the map's name typed ("Delete the map “…”? It will disappear for everyone. Places that people copied into their own places stay theirs."). The creator's feed of the map becomes a small **tombstone** signed through their index like the manifest (kept published as long as their document keeps it), and their guest inbox (pending suggestions without an account, its Nextcloud upload-only share) leaves their storage. Followers, contributors and moderators: at their next sync a verified tombstone removes the map from their app, with a What's new item "The map “…” was deleted by its creator"; places they copied stay theirs, and their app deletes their own feed of the map and their guest inbox from their storage. A contributor's feed claiming a deletion, an index not signed by the creator, or a manifest that is missing or does not answer is never taken for a deletion. The map's public page says "This map has been deleted." and offers no suggestions.
- **See a tag's places** (French « Lieux du tag »): in tag management, the "N places" of a tag's row opens the list of its places, sorted by name, with the places of its sub-tags labelled by sub-tag, their address or town when known, and a search field past 20 places (virtualized, for tags with hundreds of places). When OSM categories are linked to the tag, the places whose OpenStreetMap category is one of them are marked "OSM category". A tap on a place opens its card on the map; "Show on the map" (« Afficher sur la carte ») filters the map on the tag.
- **New tag icon "Activity"**: a person with raised arms (Material Design Icons `mdiHumanHandsup`), in the "Nature & sport" group before the ball; suggested for tags named like activité, activity, loisirs or leisure.
- **Community maps: contributors say what the app lets me say about my places** (French « Catégorie », « Coup de cœur », « À tester », « Plus de détails »): on a map's public page, "Add a place here" asks for the name and a **category** (required): the map's categories, i.e. the tags its places carry with their colours and icons as on the map, most used first (sub-tags as "Parent › Name"; several may be picked), or « Other » (short free text, proposed to the moderators). A place of the base map comes with its OpenStreetMap link and category, and its category is prefilled when the map already maps it to a tag. **Coup de cœur / To try**: two optional toggles, exclusive, with the pins' bubbles (red heart, "?"), on a new place and on a comment. Under "More details": the comment (public on the map), where it is, a **link** (website, Google Maps, OpenStreetMap…) and whether it is **open, temporarily closed or closed for good**; a comment may also report that. In the app, adding a place to a map I contribute to offers the map's categories (prefilled from the OSM category), ♥ / "Not tested yet" (published as my coup de cœur / to try), and the link and status under "More details"; a new place needs a category (one of mine or one of the map's); my review on the map's screen has the two toggles, and editing a place there its link and status; places added from my own (by hand or by a filter) carry my ♥ / "Not tested yet". No photos.
- **Each contributor's opinion**: a place's card shows how many said coup de cœur / to try ("2 coups de cœur"), and each comment its author's bubble, like friends' favourites in the app; the pin gets the heart bubble (else "?"), a temporarily closed place the "×", and a place closed for good leaves the public page's map. In the app, a contributor's coup de cœur / to try shows like a friend's ♥ / not tested.
- **Moderation** ("Suggestions without an account", « Accepter », « Modifier puis accepter »): each suggestion shows its category, « Other », opinion, link and status; "Edit then accept" edits them all (« Other » mapped to one of the map's categories, or kept as a new one), and accepting publishes them with the place or comment (tags with the map's looks, the opinion with the visitor's review).
- **Community feeds minor 2**: `url` and `status` on `add`, a new `info` operation (later changes of the link or status), `fav` on `review` (a review may be only an opinion). Earlier versions read these feeds and ignore what they do not know. The sealed suggestion carries the new details in `x`; an earlier moderator app accepts it without them.
- **Be notified when there is something to moderate** (French « Nouveau contenu à modérer dans TrianguLair »), with nothing to set up when TrianguLair is served by its Nextcloud app: a suggestion without an account on a community map I created or moderate, a suggestion through a personal link or a friend's answer to an invitation landing in my inbox, and (for the administrator who receives them) an account request, give a Nextcloud notification, so Nextcloud's bell, its desktop and phone apps and their push tell me. It carries no content (only the kind and how many are waiting), one at a time per kind with its count updated, a new alert at most every 10 minutes; a tap opens What's new (« À traiter »), and opening it clears the notification. A transfer to my own new device notifies nobody.
- **Notifications on the installed web app** (optional): one switch in Settings › Account, « Me prévenir quand il y a quelque chose à modérer », also offered once in What's new while something waits; the browser asks its permission on the tap (on iPhone and iPad, once TrianguLair is on the Home Screen). The Nextcloud app sends an empty Web Push (pure PHP, no dependency), so the push service learns nothing of the content.
- **The count to handle on the app's icon** (installed web app, where the system supports it). Without a Nextcloud server (WebDAV, S3), nobody can notify: Settings says so in one line.

## [0.9.0-beta.53] - 2026-12-23

Zooming with one finger (or double-tap) inside a zone no longer opens it; links in comments are clickable.

- **Zooming inside a zone no longer opens it** (web app, iPhone Safari and the installed web app too): a double-tap, a one-finger zoom (tap, then hold and slide) or a desktop double-click that starts inside one of my zones zooms the map without selecting the zone. A tap on a zone, or on an empty spot of the map, now waits out maplibre-gl's double-tap window (500 ms) and is dropped if a second tap, a second finger (pinch) or a map movement or zoom starts meanwhile. My pins and the places of the base map still open at once; drawing a zone still takes each tap at once.
- **Links in comments are clickable**: http(s) addresses and bare "www." ones (opened as https) in comments, on my place's card, friends' comments, community maps, the public pages of lists and community maps, What's new and suggestions, open in a new tab (the system browser on phones), with `rel="noopener noreferrer nofollow ugc"`. Only http and https become links (never `javascript:` or `data:`); punctuation that ends the sentence is not part of the link, brackets only when balanced; very long addresses are shown shortened (the link keeps all of it). A tap on a link does nothing else on the card; the edit field keeps plain text.

## [0.9.0-beta.52] - 2026-12-23

A fixed download address: the release `latest-beta` always holds the newest build under version-less file names.

- **A fixed download address**: each release also updates the release `latest-beta`, whose files have no version in their names (`TrianguLair-nextcloud-app.tar.gz`, `TrianguLair-web-root.zip`, `TrianguLair-web.zip`), so update scripts never change.

## [0.9.0-beta.51] - 2026-12-23

Community public page contributes inline like the app (pending suggestions dashed, map only), What's new always reachable with a "To handle" section.

- **What's new stays findable** (French « Nouveautés »): a permanent "What's new" row at the top of the Friends & lists tab opens What's new, with a badge when something waits. **Seen is no longer handled**: a new "To handle" section (« À traiter ») at the top keeps what asks for an action (friend requests, proposed translations, suggestions without an account on maps I moderate, my places that may be closed or may now be on OpenStreetMap) until it is handled or dismissed with "Ignore" (« Ignorer »); opening What's new no longer makes them disappear. Below it, the history (read items too, newest first), with the empty state « Rien de nouveau pour l’instant ». The map's bell and the row's badge count what is to handle plus unseen news; back returns where What's new was opened from (the map from the bell, Friends & lists from the row).
- **Community maps' public page, contributing inline like the app's map** (French « Ajouter un lieu ici », « Ajouter un commentaire »): the page is the map only (no "Map / List" toggle, no list), and the "Suggest a place", "Add a comment" and "Contribute" buttons are gone. A long press (or a right click) on an empty spot, or a tap on a named place of the base map, opens "Add a place here" at that spot; a place's card has "Add a comment". Both ask for the pseudonym (required, remembered in this browser). "Recent changes" is a discreet link, and "Contribute with the app" (install, identity, recovery kit) is in the footer's "Get TrianguLair".
- **Suggestions waiting, seen by their sender only**: a place this browser suggested shows as a lighter pin with a dashed outline, its card "Awaiting approval" with "Edit" and "Withdraw"; a comment waits in its place's card with the same label. Nothing of it reaches another browser. Once a moderator processed it, the page finds it in the published map: accepted, it shows like any community content (the dashed state goes); refused, the page says "Not accepted by the moderators" once, then forgets it.
- **Community maps in the app: contributions awaiting moderation**: until the creator or a moderator adds me, the places I add to a map (which only my app shows) have the same dashed pin on the main map, and a dashed row "Awaiting moderation" on the map's screen.
- **Fixed: a stray letter above comments on a community map's public page**: the line above each comment is its author's community pseudonym, and a one-letter pseudonym (an initial such as "N", the profile's first name or what was typed when the map was made) showed as a bare "N". Public pages now show a visitor's pseudonym as "Zoé (no account)" and a contributor's pseudonym only when it is a name: no initial, no "Not read yet" placeholder, and no author line otherwise.

## [0.9.0-beta.50] - 2026-12-23

Suggestions without an account on community maps, account requests on hosting instances, centred public page layout, no storage host on public pages, phone-app wording removed.

- **Community maps: suggestions without an account** (French « Suggestions sans compte »): on a map's public page, "Suggest a place" and "Add a comment" need no identity and no install, only a **pseudonym** (required; the browser remembers it). A place goes at the centre of the map as shown. The suggestion is sealed to the map's creator and moderators (only they can read it) and dropped in their inboxes on their own storage (the drops of personal links: Nextcloud upload-only share or S3 POST policy, size- and count-capped); without a drop, "Send my suggestion" gives a link for the creator. The visitor can **edit or withdraw** a pending suggestion while this browser remembers it (a token kept in the browser only; then, too bad). The creator and moderators see "Suggestions without an account (N)" on the map's screen: "Accept" (published by their own feed, shown as "Zoé (no account)"), "Edit then accept", "Refuse"; one moderator's decision clears the others' copies. The creator can turn the feature off (on by default). Contributing with an account (with the mandatory recovery kit) is unchanged. Community feeds are minor 1 (`member.guest`, `admin.guests`, `g`); earlier versions read them and ignore the new fields.
- **Nextcloud: account requests from public pages**: on a public page served by a Nextcloud that hosts guests, "Get TrianguLair" offers "Install and keep my data where I want" or "Ask for an account on this server" (« L’administrateur héberge vos fichiers mais ne peut pas lire vos lieux : ils sont chiffrés de bout en bout. »). The request (pseudonym, optional message) is sealed in the browser to the administrator's requests key; the administrator sees "Account requests (N)" in "Invite someone on my server" and accepts (a single-use invitation sealed to the visitor's browser, which continues by itself into the invitation and the mandatory recovery kit) or refuses. New public routes `request/open`, `request`, `request/status`, `request/forget` (rate limited, at most 50 pending, 14 days kept) and administrator routes under `hosting/requests`.
- **Public pages on large screens**: the header, lists, buttons and a compact "Map / List" control are centred and at most 960 px wide; the map stays full width. The line "Published on <host>" is gone, and no public page shows the storage's address any more (not even when the file cannot be read). "Get TrianguLair" now says "The private app to keep and share your favourite places."
- **No more mention of phone apps**: the first launch now says "Your keys stay in this browser. Keep your recovery kit: it brings everything back if this browser loses its data."; the same fix in Settings (where keys are kept), My content, the storage CORS hints and the import of photos.

## [0.9.0-beta.49] - 2026-12-23

Public lists: one file per list, without your name or your other lists; comments on public pages; community maps viewable without an account; community places shown like a friend's; star ratings removed.

- **Public lists: one file per list, no name, no other list** (privacy): each public list is now published in its own file, under a name derived from the list's random id (it cannot be guessed from the storage address), holding that list only. Until now the public file (`public/lists.geojson`) held **every** public list of mine (each list's id, name, description, date and place count, and all their places) and **my profile name** (`"author"`), and every public page, uMap and "Follow" link pointed at it, so one list's link showed all my public lists and my name. Now a list's page, its uMap link and its "Follow" link show that list only, under its own title; my name appears nowhere (page header, page title, file, uMap) unless I switch on **"Show my first name"** (French « Afficher mon prénom ») for that list, off by default. `public/lists.geojson` stays in my signed index as a manifest (the hashes of the per-list files, padded, no list names); the app checks a followed list's file against it. Compatibility: "Follow" links of earlier versions keep working (their list only); page and uMap links of earlier versions keep working while I have one public list (without my name), and say they are out of date when I have several. Files of lists that stop being public are deleted. Report targets point at the list's own file.
- **Comments on public pages**: tapping a place shows the list owner's comment when it is marked "Public" (never a "Friends" or "Only me" one).
- **Community maps without the app**: a map's link opened in a browser without TrianguLair shows the map's public, read-only page (its places, their contributors' comments, its recent changes), with no account and nothing saved. "Contribute" explains the steps: install the web app, create an identity, save the recovery kit (mandatory: without it, contributions are lost when changing devices); in the app, contributing to a map is blocked until the kit is saved.
- **Community map screen shows only the map**: its places with their contributors' comments (a place opens its details: my review, editing, tags, history), recent changes, what I contribute, contributing, its link and moderation. On the main map's card, a map's place shows only its contributors' comments (with the others at the top) and one line "In the community map …" with "Open the map"; tags, history and editing moved to the map's screen.
- **A place of mine in a community map is shown once, as mine**: no second copy on the map, no map reviews on its card, only "Also in the map …". Other places of a map show like a friend's.
- **My own pins carry no dot**: the friends' / community dot is only on pins of places that are not mine.
- **Removed: star ratings.** No rating is stored, shown, asked or published any more: place cards and editor (simple and detailed form), friends' and community reviews, the community review editor, public pages, imports (Mapstr and earlier TrianguLair exports: the rating column is left out), exports and the spreadsheet (no `rating` column; one in an older file is ignored), the device history. Existing ratings are removed from my document once (synced to my devices) and the database column is emptied. Packs, community feeds and files of earlier versions that carry a rating are still read, the rating ignored. The price level shows on the card only in the detailed form.

## [0.9.0-beta.48] - 2026-12-23

Filters only filter (lists in Friends & lists, bulk edit and tags in Settings), attribution bottom-right, comment first in the place editor, discreet Google check for unlinked places, red heart and yellow warning bubbles, closure answers shared across your devices.

- **The map's Filters panel only filters what the map shows**: "Create a list with these N places…", "Edit these N places…" and "Manage tags" are gone from it (and "Manage tags" from the place card). The panel is simpler: no second text field (the "Search" field at the top already finds my places by name, tag or comment), no "No status" chip (a place of mine with no status is "Tested"; an older saved filter on "No status" now means "Tested"), "Visibility" instead of "Mine: visibility", "Search in all tags" only when the tags take more than two rows, and the count ("19 places") is what the map displays in the visible area. Tag data is unchanged.
- **Lists and community maps from filtered places: Friends & lists › My lists › "New list"**: a selection by hand now has "Choose with filters" (French « Choisir avec des filtres »), the map's filters on a filter of its own, then "Add these N places"; the output is still "List" or "Community map". Also when adding places to a community map.
- **Bulk edit: Settings › Advanced › "Edit several places"** (French « Modifier plusieurs lieux »): its own filter (the map's filters, with a text search; it does not change the map's filter), the places of mine it shows, and the bulk actions (delete, tag, add to a list, status, OpenStreetMap, spreadsheet). Friends' places are never in it.
- **Tags are managed only in Settings › Tags** (editor, colours and icons, "Tidy my tags"); picking tags in the place editor, and creating one while picking, stay.
- **Map attribution in the bottom-right corner**: under the "+" button (right edges lined up) and under the floating dock, small, still readable and clickable, never covered (390 px and 1280 px tested).
- **Place editor (add and edit)**: the comment comes right under the name, multi-line, editable at once (highlighted while typing); then "Not tested yet", "⚠ Read first" and "Favourite"; then the tags; then the rest.
- **"Check on Google Maps" on my places not linked to OpenStreetMap**: a small muted text link next to "Directions", anchored at the place's position; never on a place marked "Personal place".
- **Pin bubbles**: "Favourite" is a red heart in a white bubble with a thin dark ring, and "⚠ Read before going" a yellow bubble (white ring) with a dark triangle and a yellow "!", both the same in the light and dark themes; "?" (not tested) and "×" (closed) stay neutral (inverted in the dark theme).
- **Closure answers count on all my devices**: "Got it", "Still open", "Confirmed closed", "Moved" and "I saw it open" are stored in my synced document (a new root `closureAnswers`, the latest answer wins; older versions keep it untouched; never published to friends) instead of on each device. Another device of mine settles the same flag in its place cache when the answer arrives, and the flag's What's new entry is no longer unread there (it stays in the history). Answers kept on a device by older versions move into the document once, at the first start.

## [0.9.0-beta.47] - 2026-12-23

The "Read comment" tag conversion is undone (tag restored); "⚠ Read before going" is an option you turn on, next to "Not tested yet" and "Favourite"; community maps get "What I contribute" (my places by filter or by hand).

- **"⚠ Read before going" is an option again, never set by itself**: the one-time migration of 0.9.0-beta.46 is removed and undone, once, on one of my devices (synced, no conflict if two do it): the tag "Lire commentaire" / "Read comment" comes back from the trash, is set again on exactly the places that had it (and is their main tag again where it was), and the "⚠" flag is cleared where the migration set it; a flag I set again by hand since stays. The places are found from my document's history (the migration recorded no list), a marker on the tag keeps it from running twice, and the device that did it shows one line: "The tag "Lire commentaire" was restored". The option is a switch "⚠ Read first" (French « ⚠ À lire », "Read before going" under it) in the add form and the place editor, simple form too, between ♥ "Favourite" and "Not tested yet"; the checkbox under the comment is gone.
- **Community maps: "What I contribute"** (French « Ce que je contribue »): on any map I contribute to, created by me or not, I choose which of my places go into it: "My places matching a filter" (edit it, or take one of my saved filters) or "Selected by hand". With a filter, the map offers "N of your places match and are not in the map yet", with their names, and adds them only when I tap "Add". The choice is mine only, never published, and now kept in my document, so it is the same on all my devices (the filter 0.9.0-beta.46 kept on one device is still read, then moved). Creating a map from the list editor only pre-fills it.

## [0.9.0-beta.46] - 2026-12-23

Map only (bulk actions from the filters), attribution below the dock, community maps created like lists, existence buttons only when relevant, personal places, Google check at the place's position, pin bubbles for temporarily closed and "read before going", paste banner only when a link is expected.

The map is the only view of my places; community maps are made like lists; the map attribution sits at the very bottom, under the dock.

- **No more list view**: the "Map / List" toggle is gone and the map is the only view (`/list` opens the map). The map's search still lists the places that match. **The places the filters show are the selection**: the Filters panel ends with "Create a list with these N places…" (French: « Créer une liste avec ces N lieux… ») and "Edit these N places…" (delete, add to a list, tag, status, OpenStreetMap, spreadsheet; friends' places are skipped). Import, export and the spreadsheet are in Settings › Advanced; with no place yet, the map and Settings › Advanced offer to import or to try the example places. "OpenStreetMap: N places to check" moved to Settings › Advanced › My places.
- **Community maps made like lists**: the list editor (saved filter or selection) offers the output "List" or "Community map": a new map, or one I contribute to, gets a copy of the places once (name, position or shape, category, OpenStreetMap link, tags; my comment as my review, never an "Only me" one; private places never go). Made from a saved filter, the filter is remembered for that map on this device, for me only: opening the map later offers "Add N new places to the map" with their names first, never automatically ("Forget the filter" stops it). A map I contribute to has "Add places to this map" (by filter or selection). The "Add to a community map…" action is gone from place cards; "Also in the map …", "Update in the map", "Replace my review…" and "Remove from the map" stay for places already in one.
- **No existence UI on places not linked to OpenStreetMap**: a personal place (a home, a friend's flat) no longer shows "I saw it open", "Add to OpenStreetMap" or "Check on Google Maps". Fixed: a place with no existence status counted as "in doubt" (`isDoubtful`), so every unlinked place offered them. Existence UI now appears only for a linked place with a closure or temporary-closure sign, or an unlinked place the OpenStreetMap review found nothing for (and not marked personal); "To check on site" follows the same rule. "Add to OpenStreetMap" moved to the card's "⋯ More" (manage mode) and the review screen for places not found. New in "⋯ More": "Personal place (not a public place)" (French: « Lieu personnel (pas un lieu public) »), which keeps it out of OpenStreetMap linking, re-checks and existence for good (the "Not on OpenStreetMap" flag; "It is a public place" undoes it).
- Fixed: "Check on Google Maps" searched around where I am for a place without an address; it is now anchored at the place's saved position.
- **"⚠ Read before going"** (French « À lire avant d'y aller »): a checkbox right under my comment in the place editor (simple form too). The comment then comes first on the card, highlighted, and the pin gets a "⚠" bubble (a filled triangle with the "!" cut out). Synced to my devices and shared with friends (they see it too; places pack minor 8, read without it by older versions). One-time migration: places tagged "Lire commentaire" / "Read comment" get the flag and lose the tag, which goes to the trash (restorable), with a one-line notice.
- **Closure on pins**: a temporarily closed place stays on the map with a "×" bubble in the same style as the heart and "?" bubbles (a place maybe closed gets a lighter, dashed "×"; the grey cross is gone). At most two bubbles per pin: "×" and "⚠" first, then heart or "?" (moved to the top left). Places closed for good stay off the map by default; the Filters' "Show closed places" and the search bring them back.
- Installed iPhone web app: "Copied a TrianguLair link? Paste it to open it here" no longer shows on the map at every opening; it shows only where a link is expected (the first-launch and "I already have a device" screens, and while an invitation or a pairing I started waits for an answer). "I have a link" in Friends & lists is always there.
- **Map attribution at the very bottom**: "OpenFreeMap © OpenMapTiles, data © OpenStreetMap contributors · Report an error" is the last line, centered under the floating dock (above the iPhone home indicator), small but readable and clickable; the dock, "Center on me" and "+" sit above it and never cover it.

## [0.9.0-beta.45] - 2026-12-22

Floating dock with three tabs (Map, Friends & lists, Settings), Map / List toggle, What's new bell shown only when something is new, Tags in Settings, and a Friends & lists screen that lists friends, community maps and followed lists directly.

- **Floating dock instead of the bottom tab bar**: three tabs (Map, Friends & lists, Settings; French: Carte, Amis et listes, Réglages) in a rounded dock centered at the bottom, as wide as its tabs, floating over the map above the iPhone home indicator; the active tab is tinted with the accent colour. Icon over a small label on phones, icon and label side by side on wider screens. Map has a real folded-map icon. The dock steps aside while a place sheet is open on a phone and while selecting places in the list.
- **"Map / List" on the map screen**: the former Places tab is now a list view of the map screen, under the search field, with the same filters (and the same "Whose places" choice, in Filters) for both views. `/list` still opens it. Import / export and Select stay in the list; managing friends is in Friends & lists.
- **What's new bell**: next to the search field, shown only while something is unread, with the count; it opens What's new (`/whatsnew` unchanged, now with a Back button). Friend requests stay as banners on the map until answered. The full history is in Settings › My account › What's new.
- **Friends & lists lists everything directly**: my friends inline (friend requests first, then each friend with their state in plain words; a tap opens their details) with a compact "Invite a friend"; the community maps I created or follow inline (my role, places) with "Create" and "Follow by link"; my shared lists, then the lists I follow (by link or shared by friends) under "Followed lists". One "I have a link" action in the header opens any link (invitation, list, community map, device). The separate "My friends", "Community maps", "Followed lists", "Follow a list by link" and "I received a link" buttons are gone; empty sections say so in one sentence.
- Fixed: on the web, the map's notices could stay over "Center on me" when a place sheet opened (the slot under the search bar is now measured from the search bar's own size).
- **Settings › Tags**: a section of its own with the tag editor and "Tidy my tags" (French: « Ranger mes tags »), moved out of Advanced. Settings now has seven sections.
- "+" stays at the bottom right and "Center on me" at the bottom left, both above the dock.

## [0.9.0-beta.44] - 2026-12-22

Simpler app: bottom tab bar, cleaner map and settings, shorter first launch with Nextcloud quick connect, one-scan device pairing with a Yes/No check, friend requests that arrive by themselves with a banner, subtler zones and clearer "not tested" and favourite badges.

Shorter first launch (UX audit, journeys A and C): first name, then "Where to keep your places?" with Nextcloud in one field, then the map; inside Nextcloud, one welcome screen.

Add a device with one scan and no field; friends' answers arrive by themselves as a request to accept.

- **Subtler zones on the map**: a faint fill in the tag colour (8 % in the light theme, 10 % in the dark one) that fades further when zoomed in close, a thin 1.25 px outline at half opacity and thin street lines; the fill sits under the base map's names and places. The selected zone (and, on the web, the zone under the mouse) keeps the stronger look.
- **Clearer pin badges for my status**: "Not tested yet" is now a bold "?" and "Favourite" a heart, in one contrasting bubble at the pin's top right (white with a dark ring, inverted in the dark theme), also in the Places list; favourites draw above other pins.
- **New navigation: a bottom tab bar** (web, installed web app and native apps): Map, Places (the list of my places, formerly "List"), Friends & lists (my friends, community maps and my shared lists, formerly "Lists"), What's new (with its unseen count) and Settings (French: Carte, Lieux, Amis et listes, Nouveautés, Réglages). The bar sits above the iPhone home indicator. Addresses are unchanged (`/list`, `/lists`, `/whatsnew`, `/settings`); the tab screens no longer have a Back button.
- **Uncluttered map**: at the top, one search field ("Search") with a "Filters" button ("Filters (2)" when filters are on); at the bottom, locate and "+". "+" offers "Add a place" or "Draw a zone" (the Zone button moved there). The filters start closed and their empty sections are hidden. The theme button left the map (Settings › Map & display). The List, Lists, Settings and What's new buttons became tabs.
- **Notices never hide the map's buttons**: notices stack in a slot under the search field, capped to the room left above locate and "+" (it scrolls past that). Fixed: "+" and "List" could disappear when several notices were shown.
- **Settings in six sections** on one screen: My account (name, recovery kit, passkeys, devices, app lock), Storage, Sharing & friends, Map & display (theme, language, detailed form, base map, photos), Translation and Advanced (import and export, spreadsheet, tags, OpenStreetMap, trash, this device's keys, lock without sync, version). Nothing was removed; a line at the top reminds to save the recovery kit (the dot moved to the Settings tab).
- **One name for the recovery kit** in French ("kit de récupération", no more "kit de secours"); a new device's default name follows the app language (French: "Navigateur web", "Téléphone (web)").
- **First launch: 3 screens to the map** (was 6): welcome, first name ("Step 1 of 2"), "Where to keep your places?" ("Step 2 of 2"), map. The app lock, location and import steps are gone: the lock stays in Settings, now off by default (a setting already saved is kept); the location is asked once on the first map view (the system prompt only, nothing shown if refused); import and the example places are offered under the empty list ("Import from Mapstr, Google…") and in Settings › Import places. A first launch left on a removed step is finished as it is.
- **Nextcloud at account creation, in one field**: "Your Nextcloud address" (a bare domain is fine), "Connect", allow access on the Nextcloud page (Login Flow v2); the TrianguLair folder, its read-only public link, the connection test and the certificate then follow by themselves, with details only when something fails (a folder that already holds TrianguLair content, or a device without the master key, still asks). "Later (on this device only)" keeps the places local; "Other storage (advanced)" opens the full wizard. Settings › Storage shows the same Nextcloud field first when no storage is set, the other storages under "Other storage (advanced)"; the manual Nextcloud form makes the public link and runs the test right after Login Flow (no more three buttons in a row).
- **Inside the Nextcloud app: 2 screens**: "Welcome, Camille" with the first name taken from the Nextcloud account (editable), "Your places are kept encrypted in Files › TrianguLair." and the keys note (administrator: on, changeable in Settings; another user: a switch, off unless chosen), then the map. The "Keys kept in Nextcloud" card no longer covers the map's buttons: it is not shown after this screen, and otherwise opens as a dialog.
- **Device names in the app's language**: "Safari sur Mac", "Chrome on Android", "Navigateur web" instead of "Web browser".
- Tests: unit (steps, the chained Nextcloud connection, names), end to end with a mocked Nextcloud (`e2e/ncmock.ts`: first launch, Settings › Storage) and the web app built for Nextcloud in the Nextcloud page's frame (`e2e/nc-embed.spec.ts`, new "nextcloud" Playwright project, on in CI).
- **Add a device with one scan** ("I already have an account", French "J'ai déjà un compte"): one screen that tries the passkey first (when the browser has one), then shows this device's code; "Other ways" holds the recovery kit and link + code. On the old device, "Add a device" shows its own code: whichever device has a camera scans the other once, the rest goes through the storage (a per-transfer drop on Nextcloud or S3 for the new device's request; or, when the new device is the web app of my Nextcloud, it fetches its keys itself). Instead of typing 4 digits, the approver answers "Do the digits match? 1234 5678" with Yes or No; a second device answering the same code stops the transfer. No device name to type (the automatic name, e.g. "Safari sur Mac"). The recovery kit's address is filled from the kit or known on Nextcloud, asked only when missing. Threat model: docs/SPEC.md (approval by a Yes tap is weaker than typing digits). (`apps/mobile/src/devices/channel.ts`, `sessions.ts`, `app/devices/add.tsx`, `app/welcome/device.tsx`)
- **Friend requests arrive by themselves**: when my storage can make a drop (Nextcloud file drop, S3 POST policy), my invitation tells my friend's app where to drop its answer (sealed to the invitation key, at most 8 KB); no link to send back. On my side, "Sam wants to be your friend — Accept / Refuse" stays at the top of the map and in What's new until I answer, on all my devices (kept in my vault). Answers from afar are no longer accepted automatically; face to face stays immediate. Without a drop, the return link as before. (`packages/sync/src/invite-inbox.ts`, `apps/mobile/src/contacts/service.ts`, `contacts/FriendRequestBanner.tsx`; Nextcloud smoke test of the invite drop.)

## [0.9.0-beta.43] - 2026-12-23

Fix: a restore (12 words or passkey) could come back without storage access when an earlier vault write was lost.

## [0.9.0-beta.42] - 2026-12-22

Use TrianguLair from any browser logged into your Nextcloud (keys kept in Nextcloud: on by default for admins, opt-in for others), public computer mode, passkey sign-in, recovery kit prompt for hosted guests.

- **Keys kept in Nextcloud** (Nextcloud app): TrianguLair opens from any browser logged in to your Nextcloud, without adding the device, without the 12 words and without installing the web app. The browser wraps your identity secret with a random key (XChaCha20-Poly1305, bound to your account and owner id); the server keeps the blob in the app's own table and the key encrypted with its own secret, and serves them only to you (session with CSRF token or app password; never public, never a hosted guest). On by default for Nextcloud administrators ("Your keys are kept on your server. Someone who hacks this server or gets one of its backups could recover your decryption keys and access your places.", shown once with a switch), off by default for other users ("The administrator of this server could recover your decryption keys and access your places.", opt-in), never for hosted guests. Settings › Keys kept in Nextcloud; turning it off deletes the server copy; refreshed after a key change; deleted with the account or the app. Docs: docs/nextcloud-app.md, threat model in docs/SPEC.md.
- **Public or shared computer**: a browser opened with the copy kept in Nextcloud first asks "Is this a public or shared computer?". If so, a memory-only session: nothing written to the browser (no database, keys, settings, service worker or stored credentials), changes go straight to your storage, a band with "Log out", and the session ends after 10 minutes without activity or when the tab closes (also logging out of Nextcloud). The app warns that a compromised public computer could still see your data while it is open.
- **Hosted guests: the recovery kit at setup**: right after accepting an invitation, the app asks for the recovery kit (the server never keeps a guest's keys); "Later" only after confirming, and a reminder stays on the map until the kit is saved.
- **Passkeys: sign in on a new browser without the 12 words** (web app): Settings › Passkeys › "Create a passkey" (French: "Créer une clé d'accès") on a device that has my identity registers a discoverable passkey with the WebAuthn PRF extension; its PRF output (HKDF-SHA-256) seals my master identity (XChaCha20-Poly1305) into `keys/passkey-<locator>.bin` in my storage folder. On a new browser, "Sign in with my passkey" ("Se connecter avec ma clé d'accès"), the read address from the kit, one passkey prompt (this device or a phone by QR code), and the app restores like the 12 words. No server, the storage host included, can unwrap it. Several passkeys (listed on every device, rename, remove: the blob is deleted); after an identity change they are marked "to confirm again" and their old blobs replaced. A passkey works only on the site where it was made; hidden where the browser cannot use PRF, with the reason. Docs: docs/SPEC.md "Passkeys" and threat model. (`apps/mobile/src/identity/passkey.ts`, `PasskeySettings.tsx`, `PasskeySignIn.tsx`.)
- **Fixed: a restore (12 words or passkey) sometimes came back "local only"**: the storage access, first name and device entry were marked as written in the vault before any publication carried them, so a failed vault write followed by an app restart never sent them. They are now marked only once signed, the vault is sent at every pass until a publication succeeds, and a value missing from the vault is written again. (`apps/mobile/src/sync/controller.ts`)

## [0.9.0-beta.41] - 2026-12-22

Device pairing code on one line with a copy button; pasted word lists are cleaned (numbers, bullets, line breaks).

- **Device code easy to copy and paste**: "Add a device" shows the 6-word code on one line without numbers, with "Copy the code" (copies exactly the 6 words); the code and 12-word fields turn a pasted numbered or bulleted list ("1.", "1)", "•", one word per line, commas, capitals) into the plain words.

## [0.9.0-beta.40] - 2026-12-22

Translation: automatic translation for readers, proposals sent to the author, background translation of your comments, faster Ollama (no thinking, streaming), and your Nextcloud's Ollama shared with friends for your comments.

- **Comments translated automatically for the reader**: a friend's or public comment in another language than mine, with no version of the author in it, is translated on my side by the browser's on-device translator, else my own Ollama server: "Translated automatically · Show original". One comment at a time, only while it is on screen, kept in a cache on this device (never published). Settings › Translation › "Translate comments automatically" (on by default). A comment is only ever sent to my own translators, or, for a friend's comment, to that friend's own server when they share it with me (Nextcloud app: "Translated by Léa's server"), after mine.
- **Propose a translation to the author**: on a friend's translated comment, "Propose this translation to the author" (corrected first if needed) sends it to that friend only (a small record in my storage, sealed to them; older apps ignore it). The author sees "Proposed translations (N)" in What's new and on the place card: accept, edit then accept, or refuse. Proposals for a comment that changed since are dropped.
- **My comments translated in the background**: Settings › Translation › "Translate my comments automatically" (per device, with my Ollama server; target languages, by default the other app language): while the app is open, my comments without a version get one, one at a time ("N comments left"), marked "Translated automatically" and editable; translated again when the comment changes. My own versions are never replaced.
- **Ollama, faster and clearer**: answers stream in as they come; thinking is turned off (`think: false`, "low" for gpt-oss, retried without it on older servers), `<think>` blocks removed, the model kept loaded for 10 minutes; a request stops after 30 s without data (90 s in all); the time taken is shown, with a hint to try a lighter model after 15 s; "Test" says when the model is a "thinking" one.
- **Safari and a local Ollama**: Safari blocks `http://localhost` from an https page; the app now says so, with the help (Chrome or Firefox, or a local https proxy with Caddy, docs/self-host-web.md).
- **Share my Ollama with my friends to translate my comments** (Nextcloud app): the owner of a Nextcloud with the TrianguLair app sets, in Nextcloud › Settings › TrianguLair, an Ollama server that only the server reaches (for example `http://127.0.0.1:11434`; by default only loopback and private-network addresses, never link-local; the administrator can restrict it to loopback, allow any address or turn it off with `occ config:app:set triangulair translate_proxy`), a model, a daily limit (200 by default, for all friends) and a longest text (2,000 characters by default). Friends call `POST /index.php/apps/triangulair/translate` with the owner's translation token (random, stored as its SHA-256 only, rate limited per address, wrong tokens throttled); the server asks Ollama (`think: false`, no streaming, timeout) and returns only the translated text. Nothing is stored or logged. CORS: any origin, no credentials.
- **The token reaches friends encrypted**: in the web app served by that Nextcloud, Settings › Translation › "Share with my friends" asks the server for a new token and keeps `{url, token}` in the vault, so every device of the owner publishes it in one extra places pack with no place, sealed to the full-friends audience (places pack minor 6, `triangulair.translate`; never in lists packs, link-only lists or the public file; older apps ignore it). "Make a new key" makes the old one stop working; turning sharing off revokes the token and removes it from the next publication.
- **Friends' apps**: a translation provider for the comments a friend WROTE, with that friend's server ("Translated by Léa's server"); never for my comments or a third party's. Errors (key revoked, sharing off, daily limit, too long, server down) have their own messages. (`apps/mobile/src/translation/ownerServer.ts`; it plugs into the reader auto-translation's provider list, a stand-in `TranslationProvider` interface in `provider.ts` until that lands.)

## [0.9.0-beta.39] - 2026-12-21

Fix: storage refused (HTTP 401) in the web app served by Nextcloud; reconnect with "Use my Nextcloud account"; a paired device is listed as soon as it is approved.

- **Nextcloud: "HTTP 401" with a right app password**: on the Nextcloud origin, WebDAV with an app password is now always sent without cookies, whatever the storage type chosen. A folder of the same Nextcloud set up as plain WebDAV used to send the browser's Nextcloud (or YunoHost SSO) session cookie too; Nextcloud then authenticates by the session, ignores the password and refuses writes without the session's CSRF token, so a device paired inside Nextcloud showed "Reconnect your storage" and refused every new app password.
- **Nextcloud: "Use my Nextcloud account"**: when credentials are missing or refused in the web app served by the Nextcloud app, the storage form offers first to connect with the Nextcloud account (Login Flow in the same browser, one click "Grant access", an app password for this device). It keeps the folder and read address of the account (from the pairing); when the Nextcloud app's folder setting names another folder, it offers to point the setting at the account's folder. User name and app password stay as an advanced fallback.
- **Refused login, clearer**: the connection test shows the user name and the exact address used (never the password), and offers "Use my Nextcloud account" on the Nextcloud origin.
- **New device listed at the approval**: the device that approves a pairing lists the new device in the vault at once, on every device, as "Paired — not connected to the storage yet" until it syncs; it can be removed like any device. Key deliveries by later publications go only to devices that signed their own entry, so a transfer cancelled before pickup still hands nothing.
- **Docs**: Safari's "Manage Website Data" groups the sites of a domain (a Nextcloud and its subdomains): removing the entry erases TrianguLair's data on that device.

## [0.9.0-beta.38] - 2026-12-21

Personal, revocable links for shared lists with encrypted suggestions from viewers; comment languages and translations in the spreadsheet.

- **Personal links of a list**: in a link-only list's sharing, "New link for…" makes a link for one person ("Léa's link"), who views the list on the web page without an account. Each link has its own key, wrapped in every pack of the list next to the others; the owner sees each link with its date. "Revoke" re-encrypts the list (new content key) for the remaining links, which keep working with nothing to do; the revoked link keeps only what was already seen. The single link of a list keeps working as before.
- **Suggestions through a personal link**: on the page, "Suggest a place or a comment" (no account): sealed to the owner's inbox key for that link (only the owner's devices can read it), at most 4 KB. It goes to the link's drop when there is one (Nextcloud: an upload-only share of the link's inbox folder; S3: a presigned POST policy limited to the inbox prefix and size), else the page gives a suggestion link to send ("Send my suggestion"), which the owner opens or pastes. The owner's app reads the inboxes at each sync and shows "Suggestions (N) — via Léa's link" on the list: "Add to my list" (a place through the usual add screen with its "already in my places" marks, a comment into my comment after editing) or "Refuse"; processed files are deleted, nothing enters the list without the owner.
- **Nextcloud app**: PUT and its preflight are allowed from other origins only on TrianguLair file drops (upload-only links of `<folder>/inbox/<link id>/`), for files named like a suggestion, at most 8 KB, at most 50 per inbox; never on other links or on the read link.
- **Spreadsheet: comment languages**: the export has a `comment_lang` column (the comment's language code: fr, en…) and one `comment (xx)` column per language of my versions of the comment, plus the app's languages, empty to fill. Re-importing sets the language and sets, replaces or clears each version, shown per field in the preview; a version left unchanged while the comment changed is marked "possibly outdated" (a new, backward-compatible mark on the version). Invalid language codes are ignored with a warning.
- **iPhone link card**: while the "Already installed TrianguLair?" card is shown, the secret part of the link (after "#") is no longer in the address bar; "Copy the link" still copies the full link and "continue here" still opens it.

## [0.9.0-beta.37] - 2026-12-21

The installable web app is now the reference version (no native builds). Host guests on your Nextcloud, install full screen on a computer, simpler place form, spreadsheet export/re-import, bilingual tags with a tidy-up assistant, fewer false closures, check links to Google Maps and OpenStreetMap.

- **No false "maybe closed" for a former use**: a lifecycle-prefixed key (`was:`, `disused:`, `abandoned:`, `demolished:`, `razed:`, `closed:`…) only signals a closure when the object has no active main feature (amenity, shop, tourism, leisure, craft, office, healthcare…); an active café tagged `was:shop=pastry` is no longer flagged. Flags stored by earlier versions are re-evaluated when the app opens: false ones are cleared with their What's new entries. A place whose opening hours say "open now" shows "Exists" unless a strong sign (deleted, not found, a report, a confirmation) says otherwise.
- **My place's card, everywhere**: a What's new entry about one of my places opens my place's card (by my save, then by the place or its OpenStreetMap object, then by name close by when my save moved since); a card, a base-map place or a search result for an OpenStreetMap object that is already one of my places shows "In my places" and opens my card, never "Add to my places".
- **Check before answering**: on a place whose existence is in doubt, "Check on Google Maps" and "Check on OpenStreetMap" links next to "I saw it open" / "Still open" (plain links: no automatic check, nothing sent beyond opening them).
- **Map buttons never cover What's new**: on phones, with a place sheet open or a tall stack of notices, the floating buttons fold into one row (locate, list, +), then step aside until there is room.
- **Card chips in the app's language**: cuisine chips such as cake, tea or coffee shop read "Gâteaux", "Thé", "Café" in French (app labels, then the cuisine table, then the tag dictionary).
- **Nextcloud: invite someone on my server** ("Hosted guests"): a Nextcloud user creates a single-use invitation (link and QR code, 7 days, optional label) for someone without storage. The guest opens it, types a first name and taps Accept: their identity is made on their device and their storage is a space in the inviting user's files (`.triangulair-guests/<id>/`), with a token of its own, no Nextcloud account, nothing to set up and no friendship implied. The owner lists their guests (label, space used, last activity), changes their quota or deletes their space. The administrator allows hosting (off by default) and sets the default and largest quota. Files stay end-to-end encrypted (the owner sees sizes only); recognisable photos and media are refused by the server, and the guest's app keeps its photos on the device. Friends read the guest's places at a read-only public address with CORS. "Change storage" moves the guest to another storage later.
- **Nextcloud: "Open full screen on this computer"**: from the page inside Nextcloud, TrianguLair opens in its own tab, gets its own app password in one click (Login Flow, revocable in Devices & sessions) so it works without the Nextcloud page or session, then offers to install it as an app (the browser's prompt on Chrome and Edge, File › Add to Dock on Safari, a note on Firefox).
- **Marker icon from the sub-tag**: a place whose main tag is a sub-tag (Café › Brunch, Restaurant › Pizza) shows the sub-tag's icon and colour on its pin and in the list, and its parent's when the sub-tag has none; filtering on the parent keeps the sub-tag's look.
- **Bilingual tags**: a tag is one concept with a label per language (French, English), shown in the app's language. The other language is filled from a built-in dictionary of common categories, cuisines and OpenStreetMap values, and can be edited in the tag editor. Older tags keep working (their name is their label); labels sync and go to friends with my places, so they read my tags in their language. Friends' tags and OpenStreetMap categories attach to my tag of the same concept instead of showing as another tag.
- **Tidy my tags** (Settings › Tags): proposes merging duplicates (two languages, plurals, accents, sub-tags under several parents), moving tags under their usual parent, renaming and translating, with a preview; accept, reject or edit each one, apply in one batch, undo it in full. Merging gives every place of the merged tags the kept one, never losing an assignment. Also by hand: merge a tag into another, move a tag.
- **Spreadsheet re-import**: a tag in a cell also finds my tag by any of its labels per language, at every level of its path.
- **Simple place form**: name, tags, comment, ♥ "Favourite", "Not tested yet" (a place is tested by default), sharing and "Add a photo"; the rating, price level, status, comment visibility, lists and community maps show only when filled, with "More details" on a place, or everywhere with Settings › Place form › "Detailed form". Same stored statuses as before ("to try" is "Not tested yet", favourite is ♥): older versions and friends are unaffected. The card shows only what exists (♥, a "Not tested yet" badge, rating and price when set) and a hotel's official stars from OpenStreetMap; a small badge marks places not tested yet on the map, and the filter is named "Not tested yet".
- **Spreadsheet export and re-import**: my places (all, the current filter or a selection; optionally only those without a comment) to Excel (.xlsx) or CSV, with tags as "Parent › Child" paths; edit the file, pick it again, see per place only what changed (comment, tags, name, favourite, not tested, rating, price, status, position), choose the rows, apply, and undo the whole batch. Rows are matched by id; no place is ever deleted; unknown rows can become new places and missing tags are created under their parent.
- **The installable web app is the reference version**: releases publish the web app (two zips) and the Nextcloud app only; no Android APK or iPhone .ipa is built any more (the code stays one Expo app). On an iPhone, an invitation, device, list or community link opened in Safari first says "Already installed TrianguLair on your home screen?" with "Copy the link" (Safari does not share the home-screen app's storage); the home-screen app offers to paste a copied link, Settings has "I have a link", and shared links carry a one-line note for iPhone recipients.

## [0.9.0-beta.36] - 2026-12-20

Dependencies updated (Expo 57 patches, maplibre-gl 6.22, security fixes).

- Dependencies updated.

## [0.9.0-beta.35] - 2026-12-20

Fix: sync error with community maps after reload; a filter can no longer hide every place silently (banner to clear it); base-map places inside a zone can be tapped; safety check against publishing mass deletions.

- **Fix: "lists: call `await listsReady()` first" in "read my storage"** after reloading the web app: the first sync failed when another device of mine had published to a community map. The lists module now accepts a libsodium readied by the crypto package, and every sync pass readies it first.
- **Fix: all places hidden by "Whose places" ("0 friends")**: a remembered selection that shows nobody (my places hidden while none of the people or maps chosen has places any more, e.g. "Show only this map" on a map left or still empty) is no filter: everyone shows and the selection is forgotten. When a filter hides every place, the map and the list say so with one "Clear" button.
- **Taps inside my zones**: a tap on a restaurant or shop of the base map inside one of my zones (areas and lines) opens its add form; the zone takes the tap on an empty spot or on its outline. My own places still come first.
- **Safety**: a sync never publishes a document that lost places without a trace. Moving to the trash, purging, relinking and "Delete all my content" always leave one. A loss without a trace (a bug or a local reset) stops the publication instead of reaching the storage and my other devices.

## [0.9.0-beta.34] - 2026-12-20

Simpler friend adding (one "Add a friend" screen, one "Accept" button, automatic acceptance); add your existing places to a community map with a separate review; community recent changes.

- **My places in community maps**: "Add to a community map…" on my own places and zones (and for a selection in the list), with its own editable review, private places confirmed and "Only me" comments only on request, no duplicates (merged as my review), then "Also in the map …" with Update / Replace my review / Remove; the map's screen gets Recent changes from the map's feeds only, and "Show only this map" no longer shows my own name, tags or comment.
- **"Add a friend", in one screen**: my QR code, big, and "Send the link" right under it (the same invitation); the friend taps the link or scans the code and gets "Sam invites you to see their places" with one "Accept" (mutual sharing of everything shared with friends, never private places), then shows their answer as a code or sends it by message. The answer is accepted automatically when it is the only one to a valid link (single use) or scanned face to face (both marked verified); only a forwarded link (several answers), an expired link or a late answer asks who to accept. "Sam accepted — see their places" in Friends, statuses in plain words, safety code under "Verify (optional)" in the friend's details, list restriction as an advanced option, "Paste a link received" as a fallback, a one-screen first launch from a link on the web. Links and checks are unchanged: friends on older versions keep working both ways.

## [0.9.0-beta.33] - 2026-12-18

Community maps (follow like a friend, contribute under a pseudonym, signed history, moderation); new zones as an area or a line; "I saw it open" only when a place is doubtful.

- **"New zone": Area or Line**: in Line mode, tap points along a street; the path stays open (at least 2 points) and is saved as a line, editable like other line zones.
- **"I saw it open" only when in doubt**: the button and the "Seen on site on …" line show only for places closed or gone, temporarily closed, to check or not on OpenStreetMap; a linked place that exists with no closure sign simply reads "Exists".
- **Community maps** ("cartes communautaires"), Wikipedia-style: "New community map" (Friends › Community maps) gives a link and QR code; anyone with it can follow the map (its places show like friends' places, with every contributor's review under their pseudonym, the map's tags in my filters, a ring on the pins, "Add to my places") and contribute under a pseudonym once the creator or a moderator opens their request: add places ("In the map …" when adding, with "Add my review" instead of a duplicate), edit name, position, tags and OpenStreetMap link, review. Every change is signed by its author (their own feed on their own storage, sealed to the map key) and listed in each place's history; the creator and moderators can undo someone's contributions (all, or since a date), exclude them, restore, and make a new invitation link that stops the old one. Nothing is deleted; no real time (changes and moderation arrive at the next sync).

## [0.9.0-beta.32] - 2026-12-18

Fix: sync no longer fails on another device after editing a zone shape; an unreadable place never blocks sync again; version and update check in Settings.

- **Fix: sync failing every time after zone shape edits on another device** ("null is not an object (evaluating 't.type')"): my other devices' changes are now merged all at once (they were applied in hash order, and a later shape edit applied first left the zone without a place); an unreadable place no longer blocks the sync (skipped, restored from its last known shape or hidden and reported as "N unreadable places ignored"); sync error details name the failed stage and the app version; Settings shows the full version, the web app's build and "Check for an update".

## [0.9.0-beta.31] - 2026-12-17

Edit the shape of your zones (areas and lines); temporary closures shown with their reopening date, and a closure you acknowledged is not flagged again unless OpenStreetMap changes.

- **Edit the shape of a zone**: "Edit shape" on the card of a zone of mine opens the zone editor on its current outline: move a point, tap an edge to add one, remove one, undo, move the whole zone; a multi-part zone one part at a time (others kept), a street as an open path (or converted to an area); saved and synced like other fields (friends' and OpenStreetMap zones stay read-only).
- **Temporarily closed places, and closure flags that stay answered**: hours `off`, an `opening_date` ahead, construction tags or a `disused:` tag with a works note read "Temporarily closed — reopening planned on <date>" (not "closed or gone"); "Got it", "Still open" and "I saw it open" are stored with a fingerprint of the closure-related OSM tags, so the same flag never comes back until those tags change.

## [0.9.0-beta.30] - 2026-12-17

Unnamed map places can be tapped; delete a place or mark it "not on OpenStreetMap" from the review; add it to OpenStreetMap; existence status (exists, closed, to check, seen on site) with a filter and a weekly re-check.

- **Every base map icon is tappable when linking to OpenStreetMap**: on the one-by-one review's small map and in "Pick on the map", an icon drawn without a label (no name on OpenStreetMap, or its label hidden by another) is tappable too: the nearest icon within 12 px, on every places layer; an unnamed one shows as "Unnamed café" with its distance, is found on OpenStreetMap by its position and category (not by name), and keeps my name once linked.
- **Delete a place from the review and the picker**: "Delete this place" in the one-by-one review and in "Link to OpenStreetMap…" (confirmed; the usual trash, with its undo).
- **"Not on OpenStreetMap", remembered on all my devices**: the mark is stored on my save and synced; the automatic matching never proposes the place again (until "Propose again"), and it shows "Not found — to check".
- **Add a missing place to OpenStreetMap**: on the card of a place of mine not linked, an anonymous OSM note at its position (the exact text shown before it is sent) or the iD editor opened there, with a reminder never to copy from Google Maps or other proprietary maps.
- **Existence of a place, "I saw it open" and "To check on site"**: the card says whether a place exists, is closed or gone, is not found (to check), or was seen on site on a date ("I saw it open", shared with my friends); a new "To check on site" filter; once a week, my places not linked are searched again and those now on OpenStreetMap are listed in What's new.

## [0.9.0-beta.29] - 2026-12-17

Link a place to OpenStreetMap by hand: tap a place on the map or search another name, from the card and the one-by-one review.

- **Link a place to OpenStreetMap by hand**: when the automatic matching missed it, "Link to OpenStreetMap…" on the card ("Change the OpenStreetMap place" when linked) and in the one-by-one review: pick a place on the map (tap the base map, or one of the places within 150 m) or search another name around the place (accents ignored); my name can be kept; such links are never questioned by the link check, and "Unlink" works. The review's small map also takes a tap on a base map place, and the matching compares my name with the base map's names in other languages (`name:fr`, `name:en`…), with a boost within 50 m.

## [0.9.0-beta.28] - 2026-12-13

Nextcloud app: friends on other servers read your shared places with nothing to set up (automatic CORS), French translation, app store listing.

- **Nextcloud app: automatic CORS for friends**: friends whose TrianguLair runs on another address read the TrianguLair folder's public link with no server rule; only that link, only reads (GET, HEAD, PROPFIND and their preflight), never other links or writes. Remove any manual `/public.php/dav/` CORS rule from your web server.
- **Nextcloud app in your language**: the settings page and messages use Nextcloud's translations (English, French), and the web app inside Nextcloud follows the Nextcloud language when its own is "Automatic".
- **Nextcloud app ready for the app store**: English and French listing with a privacy section, links, screenshots, `info.xml` validated against the store's schema in CI, release notes in the archive, no tests in it.

## [0.9.0-beta.27] - 2026-12-13

Friends' places look like mine: same card, comments together at the top, full-colour pins, tags merged without names, "Add to my places" copies everything shared.

### Changed

- **A friend's place card looks like mine**: "Place · Saved by Alex", everyone's comments together at the top under their author ("Alex's comment", rating, long ones folded), their tags in their colours with their path ("Restaurant › Thaï"), practical details, website and phone; several friends: each one's tags under their comment.
- **Friends' pins in full colour** with the tag colours and icons, like mine (no longer faded); the friend's dot tells them apart.
- **"Add to my places" copies what the friend shared**: their comment (quoted, signed, only me), their tags (matched to mine by name and path, missing ones created in their colour), rating, price level and shared photos (as "Only me" copies).
- **Friends' tags in the filter panel**: one chip per tag across friends, without their names, among my tags; a sub-tag only inside its parent (their path, or Restaurant for a cuisine).
- **Friends' sub-tags keep their parent**: the parent's name already published with a tag is now kept by the reader (saves cached before show it once the friend's place changes).
- **Storage in this browser, with a storage connected**: says it is a local copy (places are on your storage, encrypted) and that only this device's keys are here, kept by the recovery kit or another device; the "not guaranteed" warning stays when no storage is connected.
- **The Nextcloud app's release file is now `TrianguLair-nextcloud-app-<version>.tar.gz`** (its folder is still `triangulair`).

## [0.9.0-beta.26] - 2026-12-13

TrianguLair as a Nextcloud app: from the Nextcloud menu, storage with nothing to set up, phone added by QR code.

### Added

- **TrianguLair as a Nextcloud app (Nextcloud 28 to 35)**: opens from the Nextcloud menu, keeps your places in a folder of your files with nothing to set up, and adds your phone with a QR code and its own revocable app password ([docs/nextcloud-app.md](docs/nextcloud-app.md)).

## [0.9.0-beta.25] - 2026-12-07

Tags chosen level by level (Restaurant, then a cuisine). OpenStreetMap linking: an unanswered place is "not checked", never "not found"; retry only those; base-map places as candidates; tappable summary lists; cuisines always under Restaurant.

### Changed

- **Tags are chosen level by level: first "Restaurant", then a cuisine.** Wherever tags are chosen (the place card's
  edit mode, the add form, zones, the filter panel, tagging several places, the import's tag mapping, a tag's parent
  in tag management), only the top-level tags are shown at first, with their colour and icon. A tag with sub-tags
  has a second tap area, "12 ›", that opens them with a breadcrumb ("All tags › Restaurant") and a back button.
  Tapping a tag still adds or removes it at any level; a sub-tag can be chosen without its parent, which then shows
  as partly chosen, and the place shows "Restaurant › Italian". A search field looks through every level and lists
  the matches with their path. "+ New tag" creates one at the level shown: a sub-tag of that tag (in a shade of its
  colour) or a top-level tag, chosen at once. The main tag (★, long press) is unchanged, and filtering by a tag still
  includes its sub-tags. Screen readers hear "Restaurant, 12 sub-tags, open"; on the web, the keyboard works too.
- **Link to OpenStreetMap: run it again, only the places not checked are asked again.** Each place's outcome is
  kept on the device with when it was found. Opened again, the tool shows the last search's summary at once;
  "Retry the N not checked" asks only for the places that could not be checked (and those moved, renamed, new, or
  whose result is more than 30 days old), keeping the confident, to-check and not-found results; "Search again the
  N not found" adds those; "Re-check everything" asks for all (the cells kept on the device still spare the
  servers). The places still not checked at the end of a search get a second, patient try: one request at a time, a
  few cells each, a longer timeout, and a search by name (Photon) per place.
- **The summary's lines open their places.** "N to check", "N not found", "N confident matches" and "N not checked"
  open the review showing only those places (filters on top, "Review one by one" through them). The places not found
  each have "Search by name" (farther around, also in the base map's places on the device) and "Keep as my point",
  and "Keep all as my points" keeps them at once (undo). The list of my places links to the places to check.
- **Cuisine sub-tags always go under my restaurant tag.** A café's or a bar's cuisine ("Spanish") was added under
  its own tag ("Café › Espagnole"); it now goes under my restaurant tag (the one mapped to restaurants, else the one
  named "Restaurant"; created with its colour and icon when I have none), and the place gets that tag too, its main
  tag kept. The tags screen offers once to move the cuisine sub-tags made under other tags under the restaurant one
  (merged with the same one there), undoable.

### Fixed

- **"Not found" when OpenStreetMap was never asked.** When the Overpass query of a place failed and the search by
  name answered with nothing, the place was reported "not found" (and the base map's places were not even
  consulted): it is "not checked" now, to retry, and a place of the base map loaded on the device next to it (e.g.
  my "Fiorito" and the map's "Fiorito - Argentine Restaurant") makes it a match.
- **The one-by-one review uses the base map.** For a place not found or not checked, the places of the base map
  its small map loads around it are matched too (no network): a restaurant shown on the map next to my place is
  offered as its candidate.
- **Why places could not be checked: the technical log says.** Each search writes one line to the technical log:
  the places kept, asked and not checked (after each try), and per server the answers by status (200, 429, 504…),
  timeouts, and network errors (on the web, a server the browser refuses to read, CORS, looks the same).

## [0.9.0-beta.24] - 2026-12-07

One-by-one OpenStreetMap review: clear markers, details of both places, the map follows each place.

### Changed

- **Places not linked, one by one: which point is which, and the details of both.** On the small map, my place is
  my own pin (my tag's colour and icon) captioned "Mine"; each candidate is a numbered round marker (1, 2…) in a
  neutral grey, the one shown darker and bigger, joined to my place by a thin dashed line with the distance on it
  (when the line is long enough to hold it); a legend says so. Tapping a number shows that candidate; "Another
  candidate" goes round and the map follows. Under the map, side by side (stacked on a phone): my place (name, my
  tags, an excerpt of my comment, position and address, where it comes from: the last import, e.g. "Mapstr
  export", or the day I added it) and the candidate shown (name in the Latin alphabet with the original, category,
  address, opening hours and website domain when known, "View on openstreetmap.org", distance, score and the words
  in common). The review now keeps a candidate's opening hours, website and a few Latin names on the device (public
  OpenStreetMap data; candidates found before keep showing without them). In the list, "Review" opens a place in
  the one-by-one view.

### Fixed

- **The review's map now moves to the next place.** After Link, Keep as my point, Skip or Next, the map stayed where
  it was: the camera's key was only the map's width plus the candidate's number, the same for the next place, so
  the map never applied the new camera. The key now covers the place, its candidates, the candidate shown and the
  map's size; the camera fits my place and every candidate with padding (zoom 18 at most), the former place's
  markers are removed, and the same happens when a row of the list is opened.
- **A flaky end-to-end test** (`latin.spec.ts`, OSM names): it reloaded the page right after saving a place, before
  the debounced save had reached IndexedDB, so the place was sometimes gone for the second search. The search is
  now closed and opened again instead of reloading, and the test waits for the save (a test hook) before its
  later reload.

## [0.9.0-beta.23] - 2026-12-07

Private photos, sturdier photo import on iPhone with a Details line when a photo fails, and pre-link memory kept 30 days on the device.

### Added

- **Private photos ("Only me").** A photo of mine can be kept for my own devices only, even on a shared place: it is
  encrypted to my own key like a private comment, uploaded to my storage for my other devices, and never put in a
  friend's places pack (nor in lists or public pages, which carry no photos). Choose "Shared with the place" or
  "Only me" before adding a photo; a lock badge marks private photos on the card and in the viewer, where "Make
  private" / "Share with the place" changes it later. Made private, a shared photo leaves friends at the next
  sync: it is re-sealed under a new key, its old files are deleted, and a friend's app erases its copy at its next
  read (a friend who already saw it may have kept it otherwise). Settings › Photos: "New photos are private by
  default" (off). Data: an optional `private` field of the photo's record (data schema 8, projection 8; an older
  version reads such a photo as shared, and keeps the field); export minor 6 (`private: true`), re-imported as
  private.
- **"Details" under a photo that could not be added**: the file's type, extension, size and first 16 bytes, the
  step that failed (read, sniff, createImageBitmap, img decode, canvas draw, toBlob, encode, EXIF parse,
  encryption, storage) and the error, copyable and written to the technical log (Sync status). Never the file
  name, the image or its position.

### Fixed

- **iPhone photos in the web app, round 2.** The photo pipeline is hardened step by step for iOS Safari and the
  Home Screen web app: a photo above the 16.7 MP canvas limit (24 and 48 MP) is decoded straight at 2,048 px
  (`createImageBitmap` with `resizeWidth`, retried without the options Safari does not know), then by an `<img>`
  element; each decoder is tried together with the drawing that follows it, so a picture iOS draws blank (canvas
  memory exhausted) or a missing 2D context gives way to the next decoder; a decoder that does not answer is given
  up after 30 s; the encoder types are probed once (Safari writes neither WebP nor AVIF: JPEG directly), and
  `toBlob` giving nothing is retried through `toDataURL`; the file is read once; bitmaps, object URLs and canvases
  are freed as soon as possible. Reading the EXIF is never fatal.
- **Each failure has its own message.** A file that cannot be opened (an iCloud photo not downloaded yet), a photo
  the browser read but could not convert, and a photo that could not be kept on this device are no longer "This
  image cannot be read".
- **Last resort**: when the browser can decode or convert nothing, a JPEG or WebP already within the format caps
  is stored as it is, its metadata removed at the byte level (a JPEG keeps only its orientation, as a bare
  orientation block, the one Exif the sync layer now keeps; its thumbnail is the camera's preview). A HEIC that
  cannot be decoded still gets the precise HEIC message.

### Changed

- My place before an OpenStreetMap link (name, position) stays on this device only and is forgotten after 30 days.

## [0.9.0-beta.22] - 2026-12-07

Names in the Latin alphabet; OpenStreetMap linking no longer matches on city names, every link is reviewable, and wrong links can be checked and undone.

### Fixed

- **A city's name in common is no longer a match when linking to OpenStreetMap.** "Black Swan Budapest" was linked
  automatically to "Budapest Kebab" 100 m away. The names of the places around (my address after the street, the
  `addr:city`, `addr:suburb`, `addr:district`, `is_in`… of the OpenStreetMap places nearby, the localities the text
  search finds) are set aside on both sides, and generic words ("restaurant", "bar", "kebab", "pizza", "burger",
  "hotel", cuisines… in several languages) are no evidence: a candidate needs a distinctive word in common, else it
  is only listed as a place nearby ("Places nearby, no name in common"), never proposed as the match nor linked by
  "Link to the suggestions". An automatic match also needs the words in common to cover most of the shorter name,
  within the plausible distance of its category (350 m for a café, a bar or a shop, 400 m for a hotel, 600 m for a
  park or a museum); anything else is to check. The benchmark gains 40 such cases (city or district name at the
  end or in the middle): none matched wrongly (11 of 20 before), the right place still found.
- **Confident matches can be checked before linking.** The bulk tool lists them with my name → the OpenStreetMap
  name, the distance and the words in common, each ticked: untick a wrong one, "Not this one" (that candidate is
  never proposed again for that place) or "Keep as my point"; "Link the N selected". The links just made are listed,
  each with "Undo", besides "Undo all". The review shows the words in common too.

### Added

- **Check my OpenStreetMap links** (Settings › My places, and the bulk tool): every place linked to OpenStreetMap is
  checked again with these rules, suspicious links first (only a place name or a generic word in common, part of
  the name only, too far), each with my name → the OpenStreetMap name, the distance and the reason; "Unlink" (back to
  my own point, at its former position when known; tags, comment, status, rating, photos and lists stay) or "Keep",
  several at once, undoable; a filter for the links made automatically. From now on this device remembers my name
  and position before each link (bulk tool, review, card, import), on the device only (not in my document, not
  shared). Older links are checked by my own name for the place when I gave one (or the import's); else they are
  listed as "cannot be checked".
- **Unlink from OpenStreetMap** on a linked place's card (manage mode): back to my own point, with everything I
  added.
- **Names in the Latin alphabet** (Settings › Map, "Show names in the Latin alphabet", on by default). On every base
  map (ours, OpenFreeMap Positron, Liberty and Bright, a custom style, and our shops, places and stations), a name
  is shown in the app's language when the tiles have it, else in the Latin alphabet (`name:latin`, `name_int`,
  `name:en`): in Greece, Russia, Japan… the map reads in Latin letters. A label that showed both forms shows one;
  country and city names follow the app's language too ("Espagne" in French). In the app (the card, the add form,
  the places around, search results, the OpenStreetMap linking tools, my linked and imported places), an OSM name
  in another script is shown by its `name:<language>`, `int_name`, `name:en`, `name:latin` or `name:xx-Latn` tag,
  else transliterated (Greek and Cyrillic), with the original under it on the card ("Mirmitzeli" over
  "Μιρμιτζέλι"). Names already in Latin letters (Polish, Czech, Vietnamese…) and my own names are shown as they
  are; nothing stored changes. Search finds a place by either form. Off: every name in its own script, and the
  styles' own labels.

## [0.9.0-beta.21] - 2026-12-06

OpenStreetMap linking finds far more places, faster and progressively; busy servers are no longer reported as offline; cuisine sub-tags case by case.

### Changed

- **Linking my places to OpenStreetMap finds many more of them.** Names are compared word by word over every name
  OpenStreetMap has for the place (`name:fr`, `name:en`, `alt_name`, `official_name`, and `old_name` and `brand` a
  little less): category words ("Restaurant", "Café", "Bar", "Chez"…), articles, punctuation, case, accents, Polish
  and Turkish letters and word order no longer count, Greek and Cyrillic names are compared in Latin letters, a
  description or city appended to my name ("X - Restaurant Méditerranéen Montpellier") is set aside, and small
  typos are tolerated. A way or relation (a park, a museum) counts by its edge rather than its center, a strong name
  is still considered up to 600 m, the house number and street count when both sides have them, and the kind of
  place breaks ties. A pin without a name ("Dropped pin", "Untitled") is never linked automatically; a chain's
  branch only when it is right there. On an invented benchmark of 400 places with realistic differences
  (`packages/import/test/match-benchmark.test.ts`) the confident and correct matches go from 41 % to 95 %, the right
  place is offered for 99 % (88 % before), and wrong automatic matches stay under 1 %.
- **Second pass by name.** A place not matched confidently, or whose Overpass query failed, is searched by its name
  near its position with Photon (no Overpass), beside the other queries; the base map's places loaded on the device
  still answer too. When Overpass is unavailable, places are still found this way instead of failing.
- **Much faster, and results as they come.** Smaller Overpass queries (only named amenity, shop, tourism, leisure,
  historic, craft and office places, `out center tags`, a 200 m first radius, 25 bboxes and about 6 km² per query),
  three at a time on three servers, 15 s each instead of 30 s. The confident matches appear per batch, "Link the N
  confident matches" works while the search goes on, and so does the review (the run goes on in the background and
  fills it). The places of every grid cell asked are kept on the device for 5 days: searching again is instant.
- **Busy servers are not "offline".** A 429, a 5xx, a timeout or a race given up is now "busy"; a server the browser
  cannot reach (refused CORS answer, server gone) while others answer is "unavailable" and set aside for 30 minutes;
  "offline" only when the device really is (the browser says so, or no OpenStreetMap service answered lately). The
  bulk tool says "OpenStreetMap servers are busy, retrying…" while it retries. On a 429 the server's `/api/status`
  is asked when its next slot frees and its queries wait until then; a server paused that way is skipped rather than
  waited for, and one race never asks the same server twice. overpass.kumi.systems, no longer on the OSM wiki's list
  of public instances, is replaced by ovp.dresel.systems.
- **Cuisine sub-tags case by case.** In the bulk tool each restaurant has a check box, and so does each of its
  cuisines ("italian;pizza": tick only Pizza); on the card, a check box per cuisine. Nothing is ticked until you tick
  it; "Select all" ticks everything.

## [0.9.0-beta.20] - 2026-12-06

iPhone photos can be added from the web app; a photo taken at the place keeps its position.

### Fixed

- **Photos from an iPhone in the web app.** Choosing a photo in Safari or the Home Screen web app said "This image
  cannot be read": iOS Safari refuses an ImageBitmap (and a canvas) above 16.7 MP, and recent iPhones take 24 MP and
  48 MP photos, so decoding them with `createImageBitmap` failed. The photo is now decoded by an `<img>` element when
  it is that large or when ImageBitmap fails, and drawn down in halving steps, each canvas within the limit; its EXIF
  orientation is still applied. The format is read from the file's bytes (iOS may give an empty type), HEIC / HEIF is
  read where the browser can (Safari 17 and later), and only a HEIC photo the browser truly cannot read gets its own
  message: "HEIC photos can't be read by this browser: in Settings › Camera › Formats choose Most Compatible, or share
  the photo as JPEG." On the phone app, the picker hands over the most compatible representation (JPEG for a HEIC
  photo).

### Changed

- **A photo keeps its position when it was taken at the place.** Its GPS position and the date it was taken are read
  from the original before re-encoding and kept on the photo when it was taken within 300 m of the place (of a
  zone's outline): the viewer shows "Taken here · 12 Mar 2025". A photo taken elsewhere loses its position, and the
  card says why ("This photo was taken 2.4 km from this place: its position was not kept"). Device details (make,
  model, serial, software) and every other EXIF field are still always removed, and the images still carry no
  metadata. The card's note now reads "Device details are removed; the photo's position is kept when it was taken at
  this place." Data: optional `lat`, `lon` and `takenAt` on a photo's value in my document (absent = none; older
  versions ignore them and keep them), SQLite schema 7 (`media.lat`, `media.lon`, `media.taken_at`), projection
  version 7; TrianguLair export minor 5 (`lat`, `lon`, `taken_at` on a photo, read back on import). Friends' packs
  are unchanged: the position stays on my devices.

## [0.9.0-beta.19] - 2026-12-06

Link places to OpenStreetMap in bulk and review the rest, rename a place, cuisine sub-tags, suggested tag colours and new icons, and one simple way to open any link.

### Added

- **One "I received a link" for every link.** Paste any TrianguLair link, or the whole message holding it, in
  "Open a link" (from the first launch, Friends, Devices and Lists): the app recognizes an invitation, a friend's
  answer, a list, a link or code for adding a device, a public page, and the plain address of a public lists file
  (`….geojson`), and opens the right screen. Every field that used to want one kind of link ("paste the invitation
  link", "paste their answer", "follow a list by link", the device link) now does the same instead of answering
  "another kind of link"; only text without any TrianguLair link gets an error, which says what such a link looks
  like. Deep links opened under the wrong route (an invitation sent as `/r#…`) go where they belong, and adding a
  device has a `/d#…` deep link too. On the web, your new device's answer opened in another tab reaches the "Add a
  device" screen waiting for it.
- **Open the link from the clipboard.** When the browser already allows reading the clipboard, a link found there
  is offered at once ("Your clipboard holds a friend's answer"); elsewhere "Paste from the clipboard" reads it only
  when tapped, so the system's own prompt shows. The app never offers back a link it copied itself.
- **Link to OpenStreetMap in bulk.** From the list's selection ("OpenStreetMap") or Settings › My places, my places
  not linked to OpenStreetMap are matched with the import's engine (batched Overpass queries on raced servers, name
  similarity and distance, completed by the base map's places already loaded). A summary (confident, to check, not
  found), then "Link the N confident matches" in one action, undone in one: tags, comment, status, rating, photos
  and lists stay; the position and the name become OpenStreetMap's. An OpenStreetMap place already in my places is
  never merged automatically.
- **Review of the places not linked**, as a list (tick, link to the suggestion, skip, keep as my point) or one by one
  (my place and its candidates on a small map, distance and name similarity: Link, Another candidate, Keep as my
  point, Next). A place kept as my point is not proposed again. The review is kept on this device.
- **My name for a place.** The card's Edit has a name field: an OpenStreetMap place keeps its OSM name and shows mine
  everywhere (card, pins, list, search, lists, export), and my friends see it for my save; "Use the OpenStreetMap
  name" goes back. My own point is renamed itself. Data: optional `customName` on a save (Yjs key, absent = none;
  older versions keep it as an unknown field), SQLite schema 6 (`saves.custom_name`), projection version 6. Shared
  as the plain `name` of my place (no format change). TrianguLair export minor 4 (`custom_name`, `osm_name`).
- **Cuisine as sub-tags.** When OpenStreetMap gives a restaurant's `cuisine` (`italian;pizza`), Edit offers to add it
  as sub-tags of my tag for its category ("Restaurant › Italian", "Italienne" in French), reusing a sub-tag I have and
  never adding one twice; the bulk tool offers "Add cuisines to N restaurants", listed before anything is added.
- **Suggest colors for my tags.** In My tags, "Suggest colors" previews a default color for each tag (current →
  suggested, and an icon for a tag without one), each ticked; untick the ones to leave as they are, and the other
  suggestions move away from their colors. "Apply" changes them in one go, and one Undo puts them all back.
- **A default color logic for tags.** The palette grows to 24 colors spread around the color wheel (rose, wine,
  purple, navy, emerald, olive and brown added; the 17 existing colors keep their values), readable on the light and
  the dark map. Each kind of place has its hues (food warm, drinks violet and purple, culture blue, nature green,
  shopping pink, services grey…), and tags often on the same places are pushed apart, even within a family:
  Restaurant red and Bar violet, Café orange and Bakery no longer two close oranges. Distances are perceptual
  (CIEDE2000) and also checked as seen with a red/green color deficiency. A sub-tag gets a shade of its parent's
  color.
- **New tags get a little-used color.** A new tag (in My tags, from an import, or a cuisine sub-tag) gets the palette color least used
  among my tags, preferring its kind’s hues and avoiding the colors of the tags it shares places with; a new
  sub-tag gets the least used shade of its parent's color, away from its siblings. A shade of the parent is offered
  next to the palette in the tag editor.
- **New icons**: a lotus for spa, massage and wellness, and a washing machine for laundries and dry cleaners, plus
  the categories other place apps have: rice bowl, pasta, taco, steak, fried egg (breakfast), cake, tea, microphone,
  dance hall, funfair, monument, lighthouse, mosque, synagogue, Buddhist temple, mountain, island, kayak, ski,
  sport, hairdresser, beauty, pharmacy, hospital, furniture, repair, bank, fuel, pets, children, school, car,
  parking, bus, airplane, boat and friends (Material Design Icons, like the others). The icon picker has two new
  groups, "Wellness & care" and "Services", and tag names suggest them ("Spa", "Laverie"…).

### Changed

- **Inviting a friend is three plain steps**: share the link (share, copy or QR code), wait for their answer (what
  happens next is explained, with the field for their answer right there), accept: "You're now friends", saying who
  sees what. Receiving one says what accepting does, has one "Accept" button, then "Last step: send this answer to
  …" with share, copy and QR code, and a clear "Done". The safety code and every check are unchanged.
- **Place photos no longer show the street.** The card's photos are mine and my friends' first, then only Wikimedia
  Commons files explicitly tied to the OpenStreetMap object (`wikimedia_commons=File:…`, or the image of its Wikidata
  item), each credited with how it is tied to the place. Panoramax street views are gone, and `image=` links
  (often Mapillary or other street-level pictures) and Commons categories are no longer read: a place without such a
  tag fetches no photo at all.
- Pins without a tag icon take a more precise icon from their OpenStreetMap category (spa, sauna, massage and
  beauty salons: lotus; laundries and dry cleaners: washing machine; pharmacies, hospitals, parkings, stations,
  airports, peaks, pubs, ice cream…). The Mapstr and Pin Drop imports know more of their icons (spa, massage,
  laundry, pharmacy, parking, camping…) and give those places their category.

## [0.9.0-beta.18] - 2026-12-01

Security hardening adopted from a contribution by Phyks (Lucas Verney): import limits, visible web storage failures, no storage passwords in clear outside the local network.

Security hardening adopted from the contribution of Phyks (Lucas Verney) in #56: thank you!

### Changed

- **Imports have safety limits.** A picked file, a ZIP archive (its members, declared and actual sizes, total
  expansion), the nesting of a JSON or KML document and its number of places are checked before anything is read
  into memory, matched or written; a file beyond them gets a clear message and nothing is imported. The limits are
  far above real exports (1 GB file, 1.5 GB once decompressed, 50,000 archive members, 500,000 places and tags,
  64 levels of nesting): a TrianguLair archive of thousands of places with their photos, a Mapstr, Pin Drop or
  Google Takeout export import as before. Reading a picked file can be cancelled.
- **Storage credentials are never sent in clear outside the local network.** A WebDAV or Nextcloud password or
  S3 keys over `http://` to an internet address are refused before anything is sent (use `https://`); the storage
  setup says so. Plain http keeps working on this device and the local network (a NAS, a Tailscale address).

### Fixed

- Web: saved places that could not be read from the browser's storage are no longer replaced by an empty
  database: an error with Retry shows instead, and the data is left untouched. A corrupt saved file is kept aside
  before starting empty.
- Web: a save that fails (storage full or blocked) is no longer silent: a prompt offers Retry and a download of
  the changes kept in memory, and the next edit tries again. A save counts once the browser has committed it; the
  "Reload" for a new version waits for it and does not reload when it fails.
- Merging a place whose comment is private into one of my places shared with friends kept the joined comment
  visible to friends; it now stays private.
- Moving a save with photos back to its former place could fail ("UNIQUE constraint failed: media.id").

### Security

- Updated `cross-spawn` to 7.1.2 in the mobile build tools (GHSA-ghv9-86vm-4v8m).

## [0.9.0-beta.17] - 2026-11-30

### Fixed

- Safari and the iPhone Home Screen app: the page background is the theme's again from the first frame (beta.16
  lost this fix by mistake), so iOS no longer shows white bands at the top and bottom; the Home Screen app fills
  the whole screen.

## [0.9.0-beta.16] - 2026-11-30

Instant "places around this spot", search on the map (my places and around here), and link a place to OpenStreetMap.

### Added

- **Search on the map.** A search button (⌕) next to the filters: one field, two groups of results. "My places"
  (names, tags and comments of my places and my friends', instant) and "Around here" (places whose name matches
  near the visible area: first from the base map already on the device, then Photon and Overpass). A place of mine
  opens its card there; a place around here opens its add form, as a tap on the base map.
- **Link to this OpenStreetMap place.** In a place card's Edit mode, a place of mine not linked to OpenStreetMap
  that has a place of a similar name within 40 m (on the base map, else from Overpass or Photon) offers "Link to
  … (OpenStreetMap)". After a confirmation my save moves to that OpenStreetMap object (tags, comment, status,
  rating, photos and lists kept; its position, hours and address from OpenStreetMap), with Undo.

### Changed

- **"Places around this spot" is instant.** A long press lists at once the places of the base map already loaded
  on the device, nearest first, with my places and my friends' there. Overpass (a minimal query asked of two
  servers at once: the first answer wins, the other is cancelled, 9 s at most) and Photon (places around the
  point) complete the list in parallel as they answer, without duplicates; "Searching more…" meanwhile. "Create a
  point here" never waits, and errors only show when nothing at all was found. A spot searched earlier in the
  session (about 100 m) is served from memory.
- "Search by name or address" on the add screen: my places and the base map's first (instant), then Photon in the
  neighbourhood of the point (1.5 km), then more broadly, still nearest first.

## [0.9.0-beta.15] - 2026-11-29

With a filter on, the map shows only the matching places.

### Changed

- **With a filter on, the map shows only the matching places (no more greyed places).** The places outside the
  filter (or without the information it needs) leave the map, zones with their shape, and the bubbles count only
  the matching ones; the filter bar still says how many match ("13 of 1130 places"), and the place whose card is
  open stays. What's new "See on the map" works the same way: only those places. The list still shows the others,
  faded.

## [0.9.0-beta.14] - 2026-11-29

iPhone Home Screen web app: no white bands in dark mode; removed devices leave no trace; reads cut by the server are retried.

### Changed

- **Removed devices leave no trace.** Settings › Devices lists only my current devices: a device removed or
  declared lost is no longer shown (crossed out, with its removal date), and its entry (certificate, name, date
  added) is deleted from my recovery vault, also when an older copy from another device brings it back. What
  keeps it out is unchanged: the revocation in my master-signed sharing certificate, carried over by every later
  certificate (its device certificate never expires, so the revocation is permanent). The "Changes" screen opened
  right after a declaration still names the lost device.
- **Metro and tram lines are easier to see.** A solid, semi-transparent blue-violet line that reads as a metro
  (about 3 px at zoom 12, 5.5 px from zoom 16), no longer dashed underground (just a little lighter there); trams
  a little thinner; drawn under the street and place names so these stay readable. Light and dark variants; the
  stations keep their small rings and names, in the lines' colour.

### Fixed

- **iPhone Home Screen web app in dark mode: no white band at the bottom, no light band at the top.** On some
  iOS 26 / 27 releases (WebKit bug 301994) iOS ignores the full-screen status bar request: it draws its own
  frosted band at the top, tinted from the page, and can end the page's viewport above the bottom of the screen,
  showing the page's own background there, which was white. The page's background (and colour scheme) is now
  the theme's from the very first frame, before the app starts: the saved choice, else the system's, and it
  follows the theme afterwards ("Auto" included). The PWA build checks the status bar and viewport tags and this
  background in both web zips (root and `/triangulair`), and a browser test emulates an iPhone Home Screen app
  (standalone, safe areas) in dark mode and checks the top and bottom strips.
- **Reading my storage no longer fails when the server cuts a read.** A read (download, HEAD, listing) whose
  connection is cut before or during the answer is sent once more at once. WsgiDAV and some NAS write an upload
  in place and cut a download of the same file that races it (my other device publishing at the same moment), as
  do proxies; this showed as "Reading index.json failed: terminated" and made the real-server CI job flaky.
- **With a filter on, the matching places are drawn above the greyed ones.** A grey bubble no longer covers a
  coloured pin: from top to bottom, the selected place, then the matching pins and bubbles, then the greyed ones
  (web and phones).
- Web: the cursor becomes a hand over a shop or place of the base map that a click would add (and over a zone
  that can be tapped), and goes back to the map's grab cursor elsewhere.

## [0.9.0-beta.13] - 2026-11-29

Comments know their language: versions in other languages, and on-device translation.

## [0.9.0-beta.12] - 2026-11-29

A public page for public lists, a sober place card with an Edit mode, tap a shop on the map to add it, drinking water and metro/tram layers, and filter-aware clusters.

### Added

- **Comment languages and versions in other languages.** The language of my comment is detected on the device
  when I save it (the browser's Language Detector when it has one, else a small local word list; never over the
  network), and I can correct it in manage mode. Under my comment, **Add a version in another language** (English
  by default for a French comment): I write it, or tap **Suggest a translation** (the browser's on-device
  Translator, or my own Ollama server, see below) and review it before saving. Versions follow the comment's
  visibility, so a public comment's English version reaches the public page and uMap's file too.
- Reading a friend's comment or a public one: the author's version in my language when there is one ("Version by
  the author in English", "Show original"); otherwise, in a browser that translates on the device (Chrome, Edge
  on desktop), **Translate**, made on this device ("Translated on this device"). Comments carry their language
  (`lang`), so any browser's or phone's own translation can be used too. Nothing is ever sent to a translation
  service.
- **Settings › Translation**: my own Ollama server (address, model, **Test**), kept on this device only, used only
  when I ask for a suggestion. In the web app, Ollama must allow the app's origin (`OLLAMA_ORIGINS`).

- **Public page** of public lists in the web app: `https://<web app>/v#<file>`, a read-only page for anyone, without
  the app or an account. It shows the lists of the public file (switcher), the author's pins on the app's map, a
  compact card per place (tags when published, public comment, address and hours when present, Directions) and
  "Get TrianguLair". It needs no identity, storage or local database and creates nothing in the visitor's browser;
  the file's address is after the `#`, so it never reaches the web app's server; the file is read anonymously
  (no password, cookie or referrer) and never cached by the service worker. The OpenStreetMap / ODbL credit is
  shown, the page is `noindex` and measures nothing. Clear messages when the file is missing, asks for a password,
  answers with a login page, or the storage does not allow the page (CORS), with the guide.
- Share screen of a public list: **Public page** first, with its QR code, share, copy and "Open the page".
- Tap a shop, restaurant or other place of the base map to add it: its form opens at once, filled from the map
  itself (name, category, position and OpenStreetMap reference), instead of the slower "places around this spot"
  search; its opening hours, address and website are fetched in the background. A long press elsewhere still
  lists the places around.
- Public drinking water (OpenStreetMap amenity=drinking_water) as a small water drop when zoomed in. Setting
  "Show drinking water", on by default.
- Metro and tram lines: thin muted tracks (dashed underground) and stations with their names, from zoom 14.
  Setting "Show metro and tram lines", off by default. Line colours, numbers and bus routes are not shown yet.

### Changed

- "View on uMap" is now the second choice, with the manual import explained (create a map, Import data, link to
  the layer as remote data, proxy on): uMap's `dataUrl` link fails since uMap 3.8.0 (a uMap bug; draft report in
  `docs/notes/umap-bug-dataurl-ttl.md`).
- iPhone / iPad Home Screen web app: the status bar no longer shows a light band over the dark theme. iOS ignores
  `theme-color` there; the build now uses `apple-mobile-web-app-status-bar-style` `black-translucent` with
  `viewport-fit=cover`, and the app paints the strip itself (its background in the dark theme, a dark band in the
  light theme so the white clock stays readable). Remove and add the Home Screen icon again to get it.
- Web manifest: `categories` listed as navigation, travel, lifestyle (used by stores that read it; not by iOS).
- Place card: a sober **read mode** when a place opens: name and kind, my status and rating on one line, my comment
  and my friends', only the tags this place has (not the whole tag picker), the closure notice, today's opening and
  the address on one line each, Directions and photos. **Edit** switches to the manage mode with everything (tag
  picker, status, rating, price, comment and its visibility, sharing, lists, Report closed, trash, OpenStreetMap
  details); **Done** goes back. A friend's place has the read mode and "Add to my places".
- Place card › Lists: only manual lists (selections) can be ticked. Filter lists, whose places come from their
  criteria, are no longer offered as checkboxes; the ones the place is in are named on one line ("Also in automatic
  lists: …").
- Deleting a sub-tag: its places get its parent tag (when they did not have it; the parent becomes the main tag, so
  the pin's icon and colour, where the sub-tag was the main one), and its sub-tags move up to the parent. Friends'
  tags linked to it are linked to the parent. One change, synced; Undo, or restoring the tag from the trash, puts it
  all back. The confirmation says what happens ("Its 35 places will get the tag “Bakery”"); for a top-level tag, that
  its places lose it.
- Import: a place whose source has a name keeps that name when it is matched to OpenStreetMap. A place with no name of
  its own (Pin Drop, Google Takeout: its address in place of a name, or a title that is only its address) is matched
  by its address (street and number) to the place there, and takes that place's OpenStreetMap name, instead of
  showing its address as its title.
- Shops and places of the base map are easier to see: a small coloured circle with a tiny white symbol from zoom 15
  (was a tiny dot from 16), names from zoom 16 in a small grey font (was 17), and most names now show on a
  commercial street.
- The public toilets badge is a little larger.
- A place of the base map that is already one of your places (or your friends') is not drawn a second time a few
  metres from your pin.
- Web app: the one-finger zoom (tap, then tap again, hold and slide) zooms in when sliding up and out when sliding
  down.

### Fixed
- Directions on a Mac (Safari) and on iPhone and iPad: Apple Maps opened without the destination filled in. The
  button now uses Apple's unified Maps URL (`https://maps.apple.com/directions?destination=<lat,lon>`), also in the
  iOS app (a universal link to Maps, the old `maps://` address as a fallback).
- With a filter on, a coloured cluster bubble counted every place under it (e.g. "133" when 13 matched): it now
  counts only the matching places, and the greyed ones are grouped in faded bubbles of their own.

### Removed

- Jawg base maps (Jawg Streets and Jawg Dark), their access token field and their cache rules. A device that used
  Jawg is back on the TrianguLair map, and the access token it kept is deleted.

## [0.9.0-beta.11] - 2026-11-29

A softer default base map with shops and toilets, long press to add and one-finger zoom, a much faster import, one Directions button, and a check for public lists.

### Added

- A base map style of the app's own, "TrianguLair" (light and dark): soft, light and readable, on OpenFreeMap's
  free tiles (no key). It is the new default.
- Settings › Map › Base map: TrianguLair, OpenFreeMap Positron, Liberty or Bright, Jawg Streets (Jawg Dark in dark
  mode) with your own free Jawg access token (kept on this device, checked before use, a clear message when Jawg
  refuses it), or a custom MapLibre style address (https). A style that cannot be loaded still falls back to
  OpenFreeMap, then to a plain background. The attribution follows the style shown (Jawg + OpenStreetMap).
- Shops and places drawn discreetly on the map (small dots from street level, names closer in, under your pins),
  when the base map shows none of its own. Setting "Show shops and places on the map", on by default.
- Public toilets (OpenStreetMap amenity=toilets) as a small "WC" badge when zoomed in, from the map tiles (or from
  Overpass for a style whose tiles have none). Setting "Show public toilets", on by default.
- Web app: the service worker keeps the base map (style, glyphs, sprites, tiles of OpenFreeMap and Jawg) for 30
  days, up to 80 MB, refreshed in the background, so it is not downloaded again at every visit and shows offline.
  Access tokens are never part of what it stores as keys.
- Share screen of a public list: **Check the file** reads the public lists file like a stranger would (no
  password, no cookie) and says what is wrong: a password or login page (401, 403, an HTML page), no file yet
  (404), an address uMap's server cannot reach (`localhost`, a private IP, a local name), and, in the phone
  apps, whether other websites may read it (CORS, `Access-Control-Allow-Origin: *`). On the web, no answer
  is explained as no network or CORS.
- docs/self-host-web.md: "Public lists (uMap and other websites)": how uMap reads the file, an nginx rule
  that lets any website read the Nextcloud public share (`GET`, `HEAD`, `OPTIONS` on `/public.php/dav/`
  only), checks with `curl`, and the YunoHost login page case.

### Changed

- Phone apps: MapLibre's cache of the areas viewed holds up to 100 MB (50 MB before).
- Importing a large file is much faster: matching to OpenStreetMap asks only for a small area around each place
  and puts about 40 of them in one Overpass query (500 places spread over 200 towns: about 13 queries instead of
  about 490), runs two queries at a time on two different servers, and skips a busy or failing server at once
  (30 s per query, no long waits or retries on the same server). A query that fails everywhere is tried once more
  at the end, then its places are left as points to check. Places without coordinates are searched two at a time.
- The import progress counts places ("120 of 505 places") instead of areas.
- Adding a place from the map is now a long press only (touch: hold about half a second; mouse: press and hold,
  or right click). A single tap no longer opens "add a point": it closes the open card, else folds the filter
  bar, else does nothing. Double-tap zoom and one-finger zoom (tap, then tap again and hold, slide down to zoom
  in, up to zoom out, as in Apple Maps) work again on iPhone, Android and the web. The hints say so.
- Pins with several tags: the main tag's colour now fills the bottom band and the tip, the largest part of the
  pin; the other tags are stacked above it. Zone badges follow the same order.
- Directions: one "Directions" button opens the system's default navigation app (Android: the `geo:` intent,
  so your default app or the chooser; iOS: Apple Maps; web: Apple Maps on Apple devices, the Android intent
  on Android, OpenStreetMap's directions on desktops). The "Open in" Apple Maps / Google Maps / OpenStreetMap
  buttons are gone.

### Removed

- Creating a zone from an OSM neighbourhood, from street segments or by painting with a finger: a zone is now
  drawn as a polygon by points. Zones made the other ways before are kept and shown as before. Lists can still
  take an area by name (city, region, country).

### Fixed

- The osm package's default response cache ages entries on the client's clock (its tests no longer depend on
  today's date).
- "View on uMap" with a file address that contains `%` escapes: uMap decodes `dataUrl` twice, so such an
  address is now encoded once more and reaches uMap unchanged.
- The help under "View on uMap" says what the link needs: uMap's server downloads the file, so it must be
  readable by anyone on the Internet without a password or login page; no CORS rule is needed for it.

## [0.9.0-beta.10] - 2026-11-23

Sync to a WebDAV storage behind a compressing proxy (YunoHost's nginx) no longer fails with 412.

### Fixed

- Sync to a WebDAV storage behind a compressing proxy (nginx `gzip`, as on YunoHost; Apache `mod_deflate`) could
  fail every time with "lost the race too many times: 412, …": the proxy rewrites the ETag of a compressed
  response (`W/"…"` or `"…-gzip"`), which the server then never matches. Such an ETag is now checked by the app
  (compared weakly, backed by the content check) instead of being sent to the server.

### Changed

- The 412 reason in that error shows the shape of the ETag sent and of the server's current one.

## [0.9.0-beta.9] - 2026-11-23

A clearer sync error when a device keeps failing to publish.

### Changed

- When sync keeps failing with "lost the race too many times", the error now says why each attempt failed, so the
  technical log shows the cause.

## [0.9.0-beta.8] - 2026-11-23

Sync from an iPhone Home Screen web app no longer gets stuck on "lost the race too many times".

### Fixed

- Sync on a Home Screen web app on iPhone could stop with "Precondition failed: index.json (lost the race too many
  times)": Safari can answer a read from its cache even when told not to, so the app kept writing against an old
  version of its own index. Reads from a WebDAV storage (Nextcloud included) now always reach the server.

## [0.9.0-beta.7] - 2026-11-23

A real star rating, places that may no longer exist in What's new, and the Pin Drop import checked on a real export, with optional photo download.

### Added

- What's new lists my places that may no longer exist according to OpenStreetMap, dated when the check found
  them, with the reason ("Marked “no longer in use” in OpenStreetMap"…). The check of my places runs while the app
  is open, each place about once a month, and also when I open a place's card. Tapping the entry opens the card,
  where I confirm it closed or still open. A place gets one entry, and a new one only if it is flagged again after I
  said "Still open". Places an import marks "maybe closed" get one grouped entry. A "Closed?" filter shows them
  alone; they count in the What's new badge, and the What's new button stays on the map while there are some, even
  without friends. They are kept on this device only.
- The closed-place check also runs from time to time while the app stays open (a browser tab left open for days),
  not only when it opens or comes back to the foreground.
- My rating of a place: five stars on its card, next to the status (tap the same star again to remove it), and when
  adding a place. My friends see it next to my name on the card, like my status; it is not published in public or
  link-only lists.
- Import from Mapstr: the rating becomes my rating instead of an optional line in the comment. Ratings up to 5 are
  stars; a file that rates out of 10 is halved. A place already in my places gets the rating only if it has none
  (even without merging), undo removes it, and importing the same file again changes nothing. TrianguLair's own
  export now carries the rating too.

### Changed

- Import from Pin Drop checked on a real export: Pin Drop's JSON export is recognized by its content and is no
  longer flagged "not verified". Tags keep their names and colors, and their icons give the places a category
  (café, bakery, bar…); "À essayer" and wish-list pins get the status To try, favourites Favorite; secret pins are
  imported private (not shared, comment private). Places that refer to tags missing from the file are counted in the
  preview, and a file cut short gets a clear message. The guessed Pin Drop KML / CSV readers are gone (such files
  import as plain KML or through the column mapping).
- Photos that Mapstr and Pin Drop keep on their servers can now be downloaded during the import: the preview offers
  "Download the N photos", off by default, and says it contacts that server. They are shrunk like the photos I add,
  their links are not kept, a re-import does not add them twice, and undo removes them. A photo that cannot be
  downloaded is counted without stopping the import; in a browser that refuses the download, the import says photos
  can be downloaded from the phone app.

## [0.9.0-beta.6] - 2026-11-23

Import from Mapstr checked on a real export, no duplicates at import, and comments first on a place's card.

### Added

- Import from Mapstr, checked on a real export: pick Mapstr's ZIP as it comes (or its `mapstr.csv` or
  `mapstr.geojson` alone). Places keep their position, address, comment, tags with their colors, category and the
  date they were saved. Tags such as "À essayer" become the status "To try". The rating is added to the comment only
  if you ask. Photos stay on Mapstr: the preview counts them, and nothing is downloaded. With the CSV alone, places
  are found by their address, and the preview suggests the ZIP for exact positions.
- The import preview counts new places, places already in my places and duplicates in the file. Places already
  saved are left as they are unless you choose to add the file's tags and comments to them, so importing the same
  file twice adds nothing.
- The import preview counts places that may no longer exist according to OpenStreetMap (marked closed there, or
  no place of that name nearby). You can keep them, with the "Maybe closed" badge, or leave them out.

### Changed

- A place's card shows my comment and my friends' comments first, right under its name (each friend in their
  colour), before the opening hours, address and photos. My comment is still edited further down.
- A file that is not valid GeoJSON now says so ("it may be incomplete") instead of "could not be read".

### Fixed

- Web app: the browser's bars (the iPhone status bar of a Home Screen app, the Android address bar) follow the app's
  theme, also when it differs from the system's: no more white bar above a dark app.
- Places around a spot: a third public Overpass server is tried when the first two fail (the main one often answers
  502 when overloaded).
- On a second device, the map could keep showing pins in the grey of untagged places (with the category icon) while
  their cards listed the right tags. When a sync brought changes from your other device, the screens were only told
  to read the data again if those changes arrived at the very end of the sync, which usually missed them. The map
  kept the tags it had read before (none, right after adding the device). Your tags, statuses and lists were stored
  correctly all along. After this update, the next sync or a restart of the app shows them.

## [0.9.0-beta.5] - 2026-11-23

Tap the map to pick a place around that spot, and web sync to Nextcloud works.

### Added

- Tap the map where a place is: the places around that spot (OpenStreetMap, and your own and your friends' places
  there) open in a list, nearest first, with category chips to narrow it. Pick one to save it pre-filled, with your
  tags and comments, or "Create a point here". A tap still closes an open card or folds the filters first.

### Fixed

- Web app: sync to a WebDAV folder never started when the server's CORS rule covers only the WebDAV paths (the
  suggested Nextcloud rule): before its first write, the app tried to create every parent folder, starting with
  `/remote.php/`, which the browser blocks. It now creates its folder first, and only tries the parents (ignoring
  their failures) when the server says one is missing.

## [0.9.0-beta.4] - 2026-11-23

Sync problems are never silent any more.

### Fixed

- Sync that never ran showed "Up to date" with changes waiting and no error: a pass that failed unexpectedly was
  reported as "no problem". It is now a problem with its detail on the sync screen ("Not sent yet"), logged in the
  console, and a storage that has never been reached is reported at once instead of after 24 hours.
- Example places, the recovery kit and friends' texts say "this device", not "this phone" (the web app too).

## [0.9.0-beta.3] - 2026-11-23

Whose places on the map, editing many places at once, optional examples, and the web base map.

### Added

- **Select many places at once** in the list: "Select", then tick places or "Select all (N)", which takes the
  places shown (search, zone and filters apply). The bottom bar deletes them (to the trash, restorable for 30 days,
  after a confirmation with the count, with one Undo), adds them to a list, adds or removes a tag, or sets their
  status. Only your own places change: friends' places in the selection are skipped, and the app says so. Each
  action is one change, published once.
- **Import: tags matched to yours.** A tag of the file with the same name as one of yours (ignoring case, accents,
  emoji, spaces, punctuation and plurals) goes to it at once; a synonym ("Resto" for "Restaurant", "Coffee" for
  "Café", "Jardin" for "Parc", in English and French) or a close name is shown first as "Suggested: …", and "Same
  as my tags where possible" applies them all.
- **"Show me with examples"** on the last first-launch step: sample places in Paris saved by an example friend,
  "Léa (example)". They stay on this phone, are never synced or shared, and "Delete the example places" (on the
  map, the list or in Settings › My content) removes them all in one tap.
- **Friends from the list**: a "Friends" link in the list header opens the friends screen, which explains how to
  invite when nobody is there yet.
- Whose places: the filter bar's first row shows "Me" and each friend as chips, to show your places, one friend's,
  several or everyone's. A long press on a chip shows only that person's places; the "▾" panel has the shortcuts
  (Everyone, Only mine, Only my friends, "Only" for each person) and a search. The choice is remembered on the device.
- Each friend has a colour, from the tag palette, the same on every device; you can change it on their page. A small
  dot in that colour, at the top right of a pin, says the place is on their map (up to three dots, then "+n"); pins
  read aloud say whose maps they are on.
- The place card says "On the maps of: Ben, Léa"; a name shows only that person's places. A friend's page has "See
  their places on the map".

### Changed

- The address of your links is no longer asked at first launch. The web app always uses its own address; the phone
  apps take it when added from the web app (the device link is at its address), or from Settings › Friends.
- A first launch no longer adds sample places and an invented friend to your data: only the starter tags. If you
  installed 0.9.0-beta.1, its sample places were saved as yours (and so synced to your storage, if you connected
  one): "Delete the example places" removes them, there too.
- The filter bar's "Friends' places" visibility is now part of "Whose places" ("Only my friends"); a filter saved with
  it on is moved there. The visibility filter is about your own places: "Private" (was "Only me") and "Shared".

### Fixed

- Web app: what the first launch sets up (the starter tags) is saved at once; a page reloaded or closed in the first
  moment could keep an empty map.
- Web app: no base map on servers that send `.mjs` files with a non-JavaScript type (nginx before 1.25, as on
  YunoHost): the map worker is now served as `.js`. Base map errors are logged in the console with their URL.

## [0.9.0-beta.2] - 2026-11-22

Fixes from the first days on real devices.

### Changed

- The links the app hands out (invitations, answers, lists, devices) open at an address you choose: asked at first
  launch, changeable in Settings › Friends, kept on the device only. The web app suggests its own address; until one
  is set, the phone apps use the placeholder `example.org` (reserved, no one can own it) and say so where you
  invite. Choose a site you control: the keys are after the `#`, which the page served there could read. Links at
  any address (sub-path included) are recognised, since friends may use another one.

### Added

- An app icon and favicon: a white map pin on a blue gradient, with a triangle of three coloured places in its
  head. The phone apps had Expo's default icon; Android gets an adaptive icon and a themed (monochrome) icon, and
  the web app's icons and favicon use the same design (`apps/mobile/scripts/app-icons.mjs`).

### Fixed

- The phone apps crashed right after launch ("Maximum update depth exceeded", from the web app's update bar).
- Android: "center on me" and QR scanning work without Google Play services; the APK contains no Google, Firebase
  or ML Kit library (checked in CI), as F-Droid requires.
- A Nextcloud share link used as the read address of a storage set up as generic WebDAV (any folder path) was read
  as is: friends, and the web app's connection test, got Nextcloud's HTML page instead of your files. It is now
  read through its public WebDAV address, also for storages already set up.
- Two of your devices syncing at the same moment on a storage without atomic writes (WsgiDAV, SFTP) or with coarse
  ETags (Nextcloud) could leave one device's latest changes only on that device until it synced again. The device
  whose publication was overwritten now merges the other one at its next sync, the index is checked once more after
  a publication, and your document's old files are kept one publication longer so the storage always holds it whole.

## [0.9.0-beta.1] - 2026-11-21

First beta, for a small group of friends. It is the first time the app is installed on real phones: expect bugs,
and keep a copy of your places (list view › Import and export › Export). What the app does today:

### Added

**Your places, on your phone (works offline)**

- Full-screen OpenStreetMap map (OpenFreeMap tiles) with your places and zones; pins clustered when zoomed out; dark
  mode; English and French.
- Add a place from the known places around the map, by searching a name (Photon, with Nominatim as fallback), or by
  dropping a point (long press). The add screen says when a place is already yours or saved by friends.
- Place card filled from OpenStreetMap: category, address, opening hours ("Open, closes at 10 pm", public holidays
  included), phone and website buttons, terrace, Wi-Fi and diets, free photos from Wikimedia Commons and Panoramax
  with their credit, directions in your navigation app.
- Your own notes on each place: tags with colors and icons (and sub-tags), status (to try / tried / favorite), price
  level, a comment with its own visibility (private, friends or public), and personal photos (GPS and other metadata
  removed, resized, encrypted before upload; friends download the full photo only when they open it).
- Zones: an existing neighborhood, street segments that follow the streets, or a shape drawn by points or painted;
  the zone card lists the places inside.
- Filter bar: tags and sub-tags, status, visibility, price level, text, and criteria from OpenStreetMap (open now,
  happy hour, terrace, cuisine, diets, reservation, admission price, shop and museum types, second-hand, organic);
  filtered-out pins stay visible in grey; the bar collapses to one line and remembers its state.
- List view with sorting (recent, distance, name) and full-text search.
- Closed places: a monthly OpenStreetMap check flags places that may have closed, with the reason; you confirm
  "closed" or "still open".
- Import from Google Takeout (GeoJSON, CSV), Mapstr and Pin Drop (unverified formats, flagged as such), KML and any
  CSV (column-mapping wizard), matched to OpenStreetMap, without duplicates, undoable for 7 days. Full GeoJSON export.
- Trash: Settings › My content › Trash (restore, delete forever), emptied after 30 days.
- "Center on me" button on the map (◎): one position when pressed, never stored or sent; it says when the
  permission is refused, location is off or no position was found.
- Android without Google Play services: location uses Android's own location service and QR codes are read with
  ZXing, instead of Google Play services location and ML Kit, so both work on phones without Google services
  (tested on an emulator without Google APIs). The Android build contains no Google Play services, Firebase or ML
  Kit library, and CI fails if one comes back (a step towards F-Droid).

**Sharing with friends, end to end encrypted**

- An identity made of 12 recovery words, a recovery kit, an optional app lock.
- Your encrypted places live on your own storage: WebDAV (Nextcloud, with its browser login and an automatic
  read-only share link, or any WebDAV server), S3-compatible storage, or local only. The storage only ever sees
  encrypted files.
- Invite friends by link or QR code, answer with a return link; compare a safety code to verify a contact. You choose
  what each friend can open: everything shared, or only some lists. A private place never leaves your phone.
- Friends' places on your map ("Friends shown": all, none or a selection), "3 friends" in the list, the card and the
  add screen, and a What's new screen (additions, comments, status, photos, key and identity changes).
- Lists from a saved filter or a hand-picked selection, shared link-only or public. Anyone can follow a list from
  its link without an account; a public list is plain GeoJSON and opens in uMap. "New link" cuts off the old one.
- Several devices: add one by QR code, by link and a 6-word code, or with the 12 words; declare a lost device (new
  keys, re-encryption, the device is wiped at its next sync); move to a new identity if the main device is stolen;
  lock the app when it has not synced for a chosen number of days.
- Store rules: "Delete all my content" (on the phone and on the storage, with a signed note so friends' apps drop
  it), block and unblock a person, report a public list.
- Sync on launch, on return to the app, after edits and on pull to refresh; plain-language status ("Offline · N
  changes pending", storage unreachable, reconnect your storage) and Settings › Sync status.
- On the phone: the local database is encrypted (SQLCipher, key in the system vault); keys and storage credentials
  live in the Keychain / Keystore.

**Web app (PWA), to host yourself**

- The web version is an installable web app that works offline: manifest and icons, Add to Home Screen on iPhone
  (Safari › Share) and Install on Android and desktop browsers, a service worker that keeps the app's own files for
  offline use (never storage requests or map tiles), "A new version is ready · Reload" after an update.
- It asks the browser to keep its data; Settings › Storage in this browser shows whether it does, and why the recovery
  kit matters more in a browser.
- Built for the root of a domain or for a sub-path such as `/triangulair/` (`TL_WEB_BASE`); deep links work under
  both. Releases include `TrianguLair-web-<version>-root.zip` and `TrianguLair-web-<version>.zip` (sub-path).
- Guide for YunoHost next to Nextcloud (`docs/self-host-web.md`): "My webapp" and SFTP, the nginx CORS rule for
  Nextcloud WebDAV and public share links (or the same domain, without CORS), installing on a phone, updating.
- The web version says when a storage, yours or a friend's, probably does not allow it (CORS), and links to the guide.

**Project**

- Frozen encrypted format v4, specified byte for byte in `docs/format/`, with test vectors, fuzzing and a second
  reader in Python.
- CI: every package tested standalone, real WebDAV, S3 and SFTP servers, Android and iOS bundles, end-to-end tests of
  the web build; manual native Android and iOS builds; a release workflow that publishes the APK, the .ipa and their
  SHA-256 checksums.
- Beta-testing guide (`docs/beta-testing.md`), contribution guide, code of conduct (Contributor Covenant 2.1) and
  security policy.

### Known limitations

- **Never run on a real phone before this beta.** Everything was tested in the web build and automated tests; the
  native builds compile, but the Android and iOS apps had not been used on a device. Native-only parts (the database
  encryption and its migration, the camera and QR scanning, the system vault, the iOS last sync before the app is
  suspended, the map's native rendering) are the most likely to break.
- **No external security audit yet.** The format had five internal reviews and the sharing code one review per area,
  but no independent audit. Do not use it to protect anyone at risk. See `SECURITY.md`.
- **iPhone only through free sideloading**: an unsigned .ipa installed with Sideloadly or AltStore and a free Apple
  ID. The app stops opening after **7 days** and must be re-signed (installed again); at most 3 such apps per
  iPhone; no universal links, so invitation and list links open in the browser and must be pasted in the app.
  The self-hosted web app (`docs/self-host-web.md`) avoids the 7-day limit, with its own limits: data kept by the
  browser (keep the recovery kit), no background sync, a local database that is not encrypted, links to paste.
- **Android**: the APK is signed with a test key. A later store or F-Droid version will need an uninstall (export your
  places first). Not on F-Droid yet: no reproducible build and no F-Droid recipe so far.
- **Storage**: SFTP works only in desktop builds, not on phones. S3 on phones uses a new pure-JavaScript signer, so far
  tested against a local S3 emulator only. The Nextcloud browser login and automatic share link were tested against
  mocks, not a real Nextcloud. A storage is needed to share: there is no central server.
- **Map**: on phones pins are drawn one by one; thousands of places will be slow (the 10,000-pin target is not met yet).
- **Not done yet** (from `docs/spec-coverage.md`): for followed lists, "add all to my places", "ask to follow the
  author", a per-list switch on the map and a "Source" filter; the friends' average price and the price in list rows;
  the "moved" answer for closed places and sharing friends' "closed" reports; e-mail and social buttons, Wikipedia
  excerpt and "contribute to OpenStreetMap" on the card; "my position" on the add screen; "open at a chosen time";
  right-to-left layout and place names in your language; groups; a published privacy policy.
- After "Delete all my content", a device that was offline and still has the old data could publish it again; after
  an identity change, other devices must be added again.

[Unreleased]: https://github.com/ndx1905-github/TrianguLair/compare/v0.9.0-beta.1...HEAD
[0.9.0-beta.1]: https://github.com/ndx1905-github/TrianguLair/releases/tag/v0.9.0-beta.1
