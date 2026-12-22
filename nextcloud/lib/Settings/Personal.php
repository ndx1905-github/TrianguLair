<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Settings;

use OCA\TrianguLair\AppInfo\Application;
use OCA\TrianguLair\Service\ContentPolicy;
use OCA\TrianguLair\Service\FolderService;
use OCA\TrianguLair\Service\TranslateService;
use OCA\TrianguLair\Service\WebAssets;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\IConfig;
use OCP\IURLGenerator;
use OCP\IUserSession;
use OCP\Settings\ISettings;
use OCP\Util;

/**
 * The personal settings (Nextcloud's own look): the TrianguLair folder, its public link, the
 * user's own Ollama server, sharing an Ollama server with friends (translations), where phones are revoked, and which third-party services the app calls.
 */
class Personal implements ISettings {
	public function __construct(
		private IUserSession $userSession,
		private FolderService $folders,
		private IConfig $config,
		private IURLGenerator $urlGenerator,
		private WebAssets $assets,
		private TranslateService $translate,
	) {
	}

	public function getForm(): TemplateResponse {
		$uid = $this->userSession->getUser()?->getUID() ?? '';
		Util::addScript(Application::APP_ID, 'personal');
		Util::addStyle(Application::APP_ID, 'personal');
		return new TemplateResponse(Application::APP_ID, 'personal', [
			'folder' => $uid !== '' ? $this->folders->folder($uid) : Application::DEFAULT_FOLDER,
			'share' => $uid !== '' ? $this->folders->shareStatus($uid) : null,
			'ollamaUrl' => $uid !== '' ? $this->config->getUserValue($uid, Application::APP_ID, 'ollama_url', '') : '',
			'api' => rtrim($this->urlGenerator->getWebroot(), '/') . '/index.php/apps/triangulair/api/v1',
			'appUrl' => $this->urlGenerator->linkToRoute('triangulair.page.index'),
			'securityUrl' => $this->urlGenerator->linkToRoute('settings.PersonalSettings.index', ['section' => 'security']),
			'thirdParty' => ContentPolicy::THIRD_PARTY,
			'webUrl' => $this->assets->absoluteBase() . '/',
			'translateShare' => $this->translate->settings($uid),
		], '');
	}

	public function getSection(): string {
		return Application::APP_ID;
	}

	public function getPriority(): int {
		return 50;
	}
}
