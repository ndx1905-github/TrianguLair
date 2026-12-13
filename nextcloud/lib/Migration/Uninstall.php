<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Migration;

use OCA\TrianguLair\AppInfo\Application;
use OCP\IConfig;
use OCP\Migration\IOutput;
use OCP\Migration\IRepairStep;

/**
 * Run when the app is disabled or removed (Nextcloud runs uninstall steps on both): deletes the app's settings and every
 * user's TrianguLair preferences (folder, Ollama server). The users' TrianguLair folders are their
 * own files (encrypted) and are kept, with their public links: each user decides what to delete.
 * Phones' app passwords are Nextcloud's own (Settings › Security › Devices & sessions).
 */
class Uninstall implements IRepairStep {
	public function __construct(
		private IConfig $config,
	) {
	}

	public function getName(): string {
		return 'Remove the TrianguLair settings';
	}

	public function run(IOutput $output): void {
		$this->config->deleteAppFromAllUsers(Application::APP_ID);
		$this->config->deleteAppValues(Application::APP_ID);
		$output->info('TrianguLair settings removed (the users\' TrianguLair folders are kept).');
	}
}
