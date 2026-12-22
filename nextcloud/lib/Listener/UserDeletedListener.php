<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Listener;

use OCA\TrianguLair\Service\KeyService;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\User\Events\UserDeletedEvent;

/** A deleted account leaves no key copy behind ("Keys kept in Nextcloud", lib/Service/KeyService.php). */
class UserDeletedListener implements IEventListener {
	public function __construct(
		private KeyService $keys,
	) {
	}

	public function handle(Event $event): void {
		if ($event instanceof UserDeletedEvent) {
			$this->keys->delete($event->getUser()->getUID());
		}
	}
}
