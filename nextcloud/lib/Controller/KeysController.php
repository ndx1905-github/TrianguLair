<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Controller;

use OCA\TrianguLair\AppInfo\Application;
use OCA\TrianguLair\Service\KeyException;
use OCA\TrianguLair\Service\KeyService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\BruteForceProtection;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\UserRateLimit;
use OCP\AppFramework\Http\DataResponse;
use OCP\IRequest;
use OCP\IUserSession;

/**
 * "Keys kept in Nextcloud" (lib/Service/KeyService.php), the logged-in user's own copy only:
 *
 * - `GET api/v1/keys`: on or off, the defaults (administrator or not), what is stored; no secret.
 * - `GET api/v1/keys/blob`: the wrapped blob and its key, to open the app in this browser.
 * - `PUT api/v1/keys`: `{blob, key, owner, blobFormat, rotation}` stores or replaces the copy (409 when
 *   the user turned it off, or never turned it on and is not an administrator).
 * - `DELETE api/v1/keys`: deletes the copy (the choice stays).
 * - `PUT api/v1/keys/settings`: `{enabled?, noticeSeen?}`; `enabled: false` deletes the copy.
 *
 * The blob's format travels as `blobFormat`: Nextcloud reserves the request parameter `format` (it
 * picks the response's renderer).
 *
 * No public route: a request without a Nextcloud login is refused by Nextcloud (hosted guests have
 * none; their token is not a login). Every route wants the session's CSRF token (or an app
 * password). Nothing is logged; answers are never cached.
 */
class KeysController extends Controller {
	public function __construct(
		IRequest $request,
		private IUserSession $userSession,
		private KeyService $keys,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	private function uid(): ?string {
		return $this->userSession->getUser()?->getUID();
	}

	private static function private(DataResponse $r): DataResponse {
		$r->addHeader('Cache-Control', 'no-store');
		$r->addHeader('X-Content-Type-Options', 'nosniff');
		return $r;
	}

	private static function notLoggedIn(): DataResponse {
		return self::private(new DataResponse(['error' => 'notLoggedIn'], Http::STATUS_UNAUTHORIZED));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/v1/keys')]
	public function status(): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return self::notLoggedIn();
		}
		return self::private(new DataResponse(['keys' => $this->keys->status($uid)]));
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 600)]
	#[BruteForceProtection(action: 'triangulair-keys')]
	#[FrontpageRoute(verb: 'GET', url: '/api/v1/keys/blob')]
	public function blob(): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return self::notLoggedIn();
		}
		$b = $this->keys->get($uid);
		if ($b === null) {
			$r = self::private(new DataResponse(['error' => 'notFound'], Http::STATUS_NOT_FOUND));
			$r->throttle(['action' => 'triangulair-keys']);
			return $r;
		}
		return self::private(new DataResponse(['blob' => $b]));
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 3600)]
	#[FrontpageRoute(verb: 'PUT', url: '/api/v1/keys')]
	public function store(string $blob = '', string $key = '', string $owner = '', int $blobFormat = 0, int $rotation = 0): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return self::notLoggedIn();
		}
		try {
			return self::private(new DataResponse(['keys' => $this->keys->store($uid, $blob, $key, $owner, $blobFormat, $rotation)]));
		} catch (KeyException $e) {
			return self::private(new DataResponse(['error' => $e->error], $e->status));
		}
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'DELETE', url: '/api/v1/keys')]
	public function delete(): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return self::notLoggedIn();
		}
		$this->keys->delete($uid);
		return self::private(new DataResponse(['keys' => $this->keys->status($uid)]));
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'PUT', url: '/api/v1/keys/settings')]
	public function settings(?bool $enabled = null, ?bool $noticeSeen = null): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return self::notLoggedIn();
		}
		if ($enabled !== null) {
			$this->keys->setMode($uid, $enabled);
		}
		if ($noticeSeen === true) {
			$this->keys->setNoticeSeen($uid);
		}
		return self::private(new DataResponse(['keys' => $this->keys->status($uid)]));
	}
}
