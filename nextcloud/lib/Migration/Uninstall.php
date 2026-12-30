<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Migration;

use OCA\TrianguLair\AppInfo\Application;
use OCA\TrianguLair\Service\AccountRequestService;
use OCA\TrianguLair\Service\HandoffService;
use OCA\TrianguLair\Service\HostingService;
use OCA\TrianguLair\Service\KeyService;
use OCP\IConfig;
use OCP\Migration\IOutput;
use OCP\Migration\IRepairStep;

/**
 * Run when the app is disabled or removed (Nextcloud runs uninstall steps on both): deletes the app's settings and every
 * user's TrianguLair preferences (folder, Ollama server). The users' TrianguLair folders are their
 * own files (encrypted) and are kept, with their public links: each user decides what to delete.
 * The users' key copies ("Keys kept in Nextcloud", lib/Service/KeyService.php) and the account
 * requests of visitors (lib/Service/AccountRequestService.php) are always deleted.
 * Phones' app passwords are Nextcloud's own (Settings › Security › Devices & sessions).
 *
 * Hosted guests (their tokens in the app's tables, their files in the owners' files) are kept, so
 * that enabling the app again gives them back their storage, unless the administrator chose
 * "Delete the guests' spaces when the app is disabled or removed" (`hosting_delete_on_uninstall`).
 */
class Uninstall implements IRepairStep {
	public function __construct(
		private IConfig $config,
		private HostingService $hosting,
		private KeyService $keys,
		private AccountRequestService $requests,
		private HandoffService $handoffs,
	) {
	}

	public function getName(): string {
		return 'Remove the TrianguLair settings';
	}

	public function run(IOutput $output): void {
		if ($this->hosting->settings()['deleteOnUninstall']) {
			try {
				$this->hosting->deleteAll();
				$output->info('TrianguLair: the hosted guests\' spaces were deleted (administrator\'s choice).');
			} catch (\Throwable $e) {
				$output->warning('TrianguLair: could not delete the hosted guests\' spaces: ' . $e->getMessage());
			}
		}
		// "Keys kept in Nextcloud": no key copy is left behind, whatever the administrator chose.
		try {
			$this->keys->deleteAll();
		} catch (\Throwable $e) {
			$output->warning('TrianguLair: could not delete the users\' key copies: ' . $e->getMessage());
		}
		// Account requests (sealed, of visitors without an account): never kept.
		try {
			$this->requests->deleteAll();
		} catch (\Throwable $e) {
			$output->warning('TrianguLair: could not delete the account requests: ' . $e->getMessage());
		}
		// Invitations carried into an iPhone's Home Screen app (sealed, one hour): never kept.
		try {
			$this->handoffs->deleteAll();
		} catch (\Throwable $e) {
			$output->warning('TrianguLair: could not delete the invitation handoffs: ' . $e->getMessage());
		}
		$this->config->deleteAppFromAllUsers(Application::APP_ID);
		$this->config->deleteAppValues(Application::APP_ID);
		$output->info('TrianguLair settings removed (the users\' TrianguLair folders are kept).');
	}
}
