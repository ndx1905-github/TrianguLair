<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Controller;

use OCA\TrianguLair\AppInfo\Application;
use OCA\TrianguLair\Service\ContentPolicy;
use OCA\TrianguLair\Service\FolderService;
use OCA\TrianguLair\Service\HostingService;
use OCP\App\IAppManager;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\AnonRateLimit;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\DataResponse;
use OCP\IConfig;
use OCP\IRequest;
use OCP\IUserSession;
use OCP\Util;

/**
 * The web app's JSON API (src/nextcloud/config.ts in the web app).
 *
 * - `GET config`: public, so the standalone web app can tell whether someone is logged in. With
 *   a browser session (the page inside Nextcloud) or an app password (a phone, Basic auth): the
 *   account, its TrianguLair folder and WebDAV address, the session's CSRF token and the state of
 *   the folder's public link, and whether hosting guests is allowed. Anonymous: only the app's
 *   name and version.
 * - `POST share`: creates (or repairs) the folder and its read-only public link.
 * - `PUT settings`: the folder and the user's own Ollama server (personal settings).
 */
class ApiController extends Controller {
	public function __construct(
		IRequest $request,
		private IUserSession $userSession,
		private FolderService $folders,
		private IConfig $config,
		private IAppManager $appManager,
		private HostingService $hosting,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	private function uid(): ?string {
		return $this->userSession->getUser()?->getUID();
	}

	private function userData(string $uid): array {
		$user = $this->userSession->getUser();
		return [
			'uid' => $uid,
			'displayName' => $user?->getDisplayName() ?? $uid,
			'folder' => $this->folders->folder($uid),
			'davUrl' => $this->folders->davUrl($uid),
			'requestToken' => Util::callRegister(),
			'ollamaUrl' => $this->config->getUserValue($uid, Application::APP_ID, 'ollama_url', ''),
		];
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 60)]
	#[FrontpageRoute(verb: 'GET', url: '/api/v1/config')]
	public function config(): DataResponse {
		$uid = $this->uid();
		$response = new DataResponse([
			'app' => Application::APP_ID,
			'version' => $this->appManager->getAppVersion(Application::APP_ID),
			'user' => $uid !== null ? $this->userData($uid) : null,
			'share' => $uid !== null ? $this->folders->shareStatus($uid) : null,
			// Whether this user may invite guests on this server (lib/Controller/HostingController.php).
			'hosting' => $uid !== null ? ['enabled' => $this->hosting->enabled()] : null,
		]);
		$response->addHeader('Cache-Control', 'no-store');
		return $response;
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/api/v1/share')]
	public function share(): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return new DataResponse(['error' => 'notLoggedIn'], Http::STATUS_UNAUTHORIZED);
		}
		$share = $this->folders->ensureShare($uid);
		return new DataResponse(['share' => $share], $share['readUrl'] === null ? Http::STATUS_CONFLICT : Http::STATUS_OK);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'PUT', url: '/api/v1/settings')]
	public function settings(?string $folder = null, ?string $ollamaUrl = null, ?bool $move = null): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return new DataResponse(['error' => 'notLoggedIn'], Http::STATUS_UNAUTHORIZED);
		}
		if ($folder !== null) {
			try {
				// `move`: the existing folder is moved or renamed (its links follow it); otherwise another folder is chosen.
				$move === true ? $this->folders->moveFolder($uid, $folder) : $this->folders->setFolder($uid, $folder);
			} catch (\InvalidArgumentException) {
				return new DataResponse(['error' => 'invalidFolder'], Http::STATUS_BAD_REQUEST);
			} catch (\Throwable $e) {
				return new DataResponse(['error' => $e->getMessage() === 'exists' ? 'folderExists' : 'moveFailed'], Http::STATUS_CONFLICT);
			}
		}
		if ($ollamaUrl !== null) {
			$ollamaUrl = trim($ollamaUrl);
			if ($ollamaUrl === '') {
				$this->config->deleteUserValue($uid, Application::APP_ID, 'ollama_url');
			} elseif (ContentPolicy::origin($ollamaUrl) === null) {
				return new DataResponse(['error' => 'invalidOllamaUrl'], Http::STATUS_BAD_REQUEST);
			} else {
				$this->config->setUserValue($uid, Application::APP_ID, 'ollama_url', ContentPolicy::origin($ollamaUrl));
			}
		}
		return new DataResponse(['user' => $this->userData($uid), 'share' => $this->folders->shareStatus($uid)]);
	}
}
