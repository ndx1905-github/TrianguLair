<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\AppInfo;

use OCP\AppFramework\App;
use OCP\AppFramework\Bootstrap\IBootContext;
use OCP\AppFramework\Bootstrap\IBootstrap;
use OCP\AppFramework\Bootstrap\IRegistrationContext;

class Application extends App implements IBootstrap {
	public const APP_ID = 'triangulair';

	/** Default folder of the user's files where the app keeps its (encrypted) files. */
	public const DEFAULT_FOLDER = 'TrianguLair';

	public function __construct(array $urlParams = []) {
		parent::__construct(self::APP_ID, $urlParams);
	}

	public function register(IRegistrationContext $context): void {
		// Controllers, services and settings are found by autowiring and appinfo/info.xml.
	}

	public function boot(IBootContext $context): void {
	}
}
