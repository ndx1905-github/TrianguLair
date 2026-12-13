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
		['name' => 'web#file', 'url' => '/web/{path}', 'verb' => 'GET', 'requirements' => ['path' => '.*'], 'defaults' => ['path' => '']],
		// The web app's JSON API.
		['name' => 'api#config', 'url' => '/api/v1/config', 'verb' => 'GET'],
		['name' => 'api#share', 'url' => '/api/v1/share', 'verb' => 'POST'],
		['name' => 'api#settings', 'url' => '/api/v1/settings', 'verb' => 'PUT'],
	],
];
