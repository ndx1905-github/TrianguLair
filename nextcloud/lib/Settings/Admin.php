<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Settings;

use OCA\TrianguLair\AppInfo\Application;
use OCA\TrianguLair\Service\HostingService;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\IURLGenerator;
use OCP\Settings\ISettings;
use OCP\Util;

/**
 * Administration › Sharing › TrianguLair: whether users may host guests (people without storage who
 * get a TrianguLair storage in the inviting user's files), their default and largest quota, and
 * whether disabling the app deletes the guests' spaces. js/admin.js saves.
 */
class Admin implements ISettings {
	public function __construct(
		private HostingService $hosting,
		private IURLGenerator $urlGenerator,
	) {
	}

	public function getForm(): TemplateResponse {
		Util::addScript(Application::APP_ID, 'admin');
		Util::addStyle(Application::APP_ID, 'personal');
		return new TemplateResponse(Application::APP_ID, 'admin', [
			'settings' => $this->hosting->settings(),
			'api' => rtrim($this->urlGenerator->getWebroot(), '/') . '/index.php/apps/triangulair/api/v1',
		], '');
	}

	public function getSection(): string {
		return 'sharing';
	}

	public function getPriority(): int {
		return 90;
	}
}
