<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Routes for Nextcloud 28, which has no route attributes. Nextcloud 29 and later also read the same
 * routes from the controllers' #[FrontpageRoute] attributes.
 * The web app is always addressed with index.php (`<webroot>/index.php/apps/triangulair/web/`),
 * whatever the server's pretty-URL setting: its base path is fixed per server (lib/Service/WebAssets.php).
 */
return [
	'routes' => [
		// The page inside Nextcloud (header, navigation), showing the web app in a frame.
		['name' => 'page#index', 'url' => '/', 'verb' => 'GET'],
		// The web app itself, public (phones, friends opening a link). The manifest of an iPhone
		// Home Screen app that opens on a device transfer comes before the catch-all route.
		['name' => 'web#pairManifest', 'url' => '/web/pair.webmanifest', 'verb' => 'GET'],
		['name' => 'web#inviteManifest', 'url' => '/web/invite.webmanifest', 'verb' => 'GET'],
		['name' => 'web#file', 'url' => '/web/{path}', 'verb' => 'GET', 'requirements' => ['path' => '.*'], 'defaults' => ['path' => '']],
		// The web app's JSON API.
		['name' => 'api#config', 'url' => '/api/v1/config', 'verb' => 'GET'],
		['name' => 'api#share', 'url' => '/api/v1/share', 'verb' => 'POST'],
		['name' => 'api#settings', 'url' => '/api/v1/settings', 'verb' => 'PUT'],
		// Hosted guests: the owner's side, the administrator's settings, the invitation (public).
		['name' => 'hosting#overview', 'url' => '/api/v1/hosting', 'verb' => 'GET'],
		['name' => 'hosting#createInvite', 'url' => '/api/v1/hosting/invites', 'verb' => 'POST'],
		['name' => 'hosting#deleteInvite', 'url' => '/api/v1/hosting/invites/{id}', 'verb' => 'DELETE'],
		['name' => 'hosting#updateGuest', 'url' => '/api/v1/hosting/guests/{guestId}', 'verb' => 'PUT'],
		['name' => 'hosting#revokeGuest', 'url' => '/api/v1/hosting/guests/{guestId}', 'verb' => 'DELETE'],
		['name' => 'hosting#admin', 'url' => '/api/v1/hosting/admin', 'verb' => 'PUT'],
		['name' => 'hosting#joinInfo', 'url' => '/api/v1/join/info', 'verb' => 'POST'],
		['name' => 'hosting#joinAccept', 'url' => '/api/v1/join/accept', 'verb' => 'POST'],
		['name' => 'hosting#joinRelease', 'url' => '/api/v1/join/release', 'verb' => 'POST'],
		['name' => 'hosting#preflightJoin', 'url' => '/api/v1/join/{action}', 'verb' => 'OPTIONS'],
		// An invitation carried into the web app installed on an iPhone's Home Screen (public).
		['name' => 'hosting#handoffCreate', 'url' => '/api/v1/handoff', 'verb' => 'POST'],
		['name' => 'hosting#handoffTake', 'url' => '/api/v1/handoff/take', 'verb' => 'POST'],
		['name' => 'hosting#preflightHandoff', 'url' => '/api/v1/handoff/{action}', 'verb' => 'OPTIONS', 'defaults' => ['action' => '']],
		// My friend invitations carry a space on this server (my app, app password or session).
		['name' => 'hosting#friendState', 'url' => '/api/v1/hosting/friend', 'verb' => 'GET'],
		['name' => 'hosting#friendInvite', 'url' => '/api/v1/hosting/friend', 'verb' => 'POST'],
		['name' => 'hosting#preflightFriend', 'url' => '/api/v1/hosting/friend', 'verb' => 'OPTIONS'],
		['name' => 'hosting#friendStatus', 'url' => '/api/v1/hosting/friend/status', 'verb' => 'POST'],
		['name' => 'hosting#preflightFriendStatus', 'url' => '/api/v1/hosting/friend/status', 'verb' => 'OPTIONS'],
		// Account requests of visitors without an account (public), and the administrators' side.
		['name' => 'hosting#requestOpen', 'url' => '/api/v1/request/open', 'verb' => 'GET'],
		['name' => 'hosting#requestCreate', 'url' => '/api/v1/request', 'verb' => 'POST'],
		['name' => 'hosting#requestStatus', 'url' => '/api/v1/request/status', 'verb' => 'POST'],
		['name' => 'hosting#requestForget', 'url' => '/api/v1/request/forget', 'verb' => 'POST'],
		['name' => 'hosting#requestsKey', 'url' => '/api/v1/hosting/requests/key', 'verb' => 'PUT'],
		['name' => 'hosting#requestsList', 'url' => '/api/v1/hosting/requests', 'verb' => 'GET'],
		['name' => 'hosting#requestAnswer', 'url' => '/api/v1/hosting/requests/{id}/answer', 'verb' => 'POST'],
		['name' => 'hosting#requestRefuse', 'url' => '/api/v1/hosting/requests/{id}', 'verb' => 'DELETE'],
		// A hosted guest's storage (token) and its public read address (anonymous, read-only).
		['name' => 'hosted#getFile', 'url' => '/hosted/{guestId}/files/{path}', 'verb' => 'GET', 'requirements' => ['path' => '.+']],
		['name' => 'hosted#putFile', 'url' => '/hosted/{guestId}/files/{path}', 'verb' => 'PUT', 'requirements' => ['path' => '.+']],
		['name' => 'hosted#deleteFile', 'url' => '/hosted/{guestId}/files/{path}', 'verb' => 'DELETE', 'requirements' => ['path' => '.+']],
		['name' => 'hosted#listFiles', 'url' => '/hosted/{guestId}/list', 'verb' => 'GET'],
		['name' => 'hosted#inviteState', 'url' => '/hosted/{guestId}/invite', 'verb' => 'GET'],
		['name' => 'hosted#mintInvite', 'url' => '/hosted/{guestId}/invite', 'verb' => 'POST'],
		['name' => 'hosted#inviteStatus', 'url' => '/hosted/{guestId}/invite/status', 'verb' => 'POST'],
		['name' => 'hosted#publicFile', 'url' => '/hosted/{guestId}/pub/{path}', 'verb' => 'GET', 'requirements' => ['path' => '.+']],
		['name' => 'hosted#preflight', 'url' => '/hosted/{guestId}/{path}', 'verb' => 'OPTIONS', 'requirements' => ['path' => '.*'], 'defaults' => ['path' => '']],
		// "Share my Ollama with my friends": the public translate route (token) and the owner's side.
		['name' => 'translate#translate', 'url' => '/translate', 'verb' => 'POST'],
		['name' => 'translate#preflight', 'url' => '/translate', 'verb' => 'OPTIONS'],
		// "My server": the user's own app translates with the same Ollama (logged in, own quota).
		['name' => 'translate#mineState', 'url' => '/api/v1/translate/mine', 'verb' => 'GET'],
		['name' => 'translate#mine', 'url' => '/api/v1/translate/mine', 'verb' => 'POST'],
		['name' => 'translate#preflightMine', 'url' => '/api/v1/translate/mine', 'verb' => 'OPTIONS'],
		['name' => 'translate#getSettings', 'url' => '/api/v1/translate/settings', 'verb' => 'GET'],
		['name' => 'translate#putSettings', 'url' => '/api/v1/translate/settings', 'verb' => 'PUT'],
		['name' => 'translate#rotate', 'url' => '/api/v1/translate/token', 'verb' => 'POST'],
		['name' => 'translate#revoke', 'url' => '/api/v1/translate/token', 'verb' => 'DELETE'],
		// « New content to moderate »: the notification seen, Web Push subscriptions (logged-in user).
		['name' => 'notify#clear', 'url' => '/api/v1/notify', 'verb' => 'DELETE'],
		['name' => 'notify#clearPing', 'url' => '/api/v1/notify/ping', 'verb' => 'DELETE'],
		['name' => 'notify#pushInfo', 'url' => '/api/v1/notify/push', 'verb' => 'GET'],
		['name' => 'notify#subscribe', 'url' => '/api/v1/notify/push', 'verb' => 'PUT'],
		['name' => 'notify#unsubscribe', 'url' => '/api/v1/notify/push', 'verb' => 'DELETE'],
		// "Keys kept in Nextcloud": the logged-in user's own wrapped key copy (never public).
		['name' => 'keys#status', 'url' => '/api/v1/keys', 'verb' => 'GET'],
		['name' => 'keys#blob', 'url' => '/api/v1/keys/blob', 'verb' => 'GET'],
		['name' => 'keys#store', 'url' => '/api/v1/keys', 'verb' => 'PUT'],
		['name' => 'keys#delete', 'url' => '/api/v1/keys', 'verb' => 'DELETE'],
		['name' => 'keys#settings', 'url' => '/api/v1/keys/settings', 'verb' => 'PUT'],
	],
];
