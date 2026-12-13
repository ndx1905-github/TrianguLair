<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Listener;

use OCA\TrianguLair\Dav\FriendsCorsPlugin;
use OCA\TrianguLair\Service\FolderService;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\SabrePluginEvent;

/**
 * Adds FriendsCorsPlugin to the public WebDAV server (`public.php/dav`): on
 * BeforeSabrePubliclyLoadedEvent (Nextcloud 31 and later dispatch it there, before
 * authentication) and on SabrePluginEvent (dispatched by every Sabre server once the request is
 * authenticated: the only one public.php/dav dispatches on Nextcloud 29 and 30). Any other
 * address (remote.php/dav, public.php/webdav) returns at once, untouched; added once per request.
 *
 * @template-implements IEventListener<Event>
 */
class SabreListener implements IEventListener {
	public function __construct(
		private FolderService $folders,
	) {
	}

	public function handle(Event $event): void {
		if (!$event instanceof SabrePluginEvent) { // BeforeSabrePubliclyLoadedEvent extends it
			return;
		}
		$server = $event->getServer();
		if ($server === null || FriendsCorsPlugin::tokenOf($server->httpRequest->getUrl()) === null) {
			return;
		}
		if ($server->getPlugin(FriendsCorsPlugin::NAME) !== null) {
			return;
		}
		$server->addPlugin(new FriendsCorsPlugin($this->folders));
	}
}
