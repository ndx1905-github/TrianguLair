<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Controller;

use OCA\TrianguLair\AppInfo\Application;
use OCA\TrianguLair\Service\ModerationNotifier;
use OCA\TrianguLair\Service\WebPush;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\UserRateLimit;
use OCP\AppFramework\Http\DataResponse;
use OCP\IRequest;
use OCP\IUserSession;

/**
 * « New content to moderate » (lib/Service/ModerationNotifier.php), the logged-in user's side:
 *
 * - `DELETE notify`: the app opened its « To handle » screen; the user's notifications go.
 * - `GET notify/push`: the server's VAPID key and how many browsers are subscribed.
 * - `PUT notify/push` (`endpoint`): this browser wants a Web Push when there is something to
 *   moderate; `DELETE notify/push` (`endpoint`): no more.
 */
class NotifyController extends Controller {
	public function __construct(
		IRequest $request,
		private IUserSession $userSession,
		private ModerationNotifier $notifier,
		private WebPush $push,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	private function uid(): ?string {
		return $this->userSession->getUser()?->getUID();
	}

	private static function denied(): DataResponse {
		return new DataResponse(['error' => 'notLoggedIn'], Http::STATUS_UNAUTHORIZED);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'DELETE', url: '/api/v1/notify')]
	public function clear(): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return self::denied();
		}
		$this->notifier->clear($uid, ModerationNotifier::KIND_DROP);
		return new DataResponse([]);
	}

	/** The app opened What's new (or synced on opening): « Du nouveau chez un ami » goes. */
	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'DELETE', url: '/api/v1/notify/ping')]
	public function clearPing(): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return self::denied();
		}
		$this->notifier->clearPing($uid);
		return new DataResponse([]);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/v1/notify/push')]
	public function pushInfo(): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return self::denied();
		}
		$r = new DataResponse(['key' => $this->push->publicKey(), 'subscriptions' => count($this->push->subscriptions($uid))]);
		$r->addHeader('Cache-Control', 'no-store');
		return $r;
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 3600)]
	#[FrontpageRoute(verb: 'PUT', url: '/api/v1/notify/push')]
	public function subscribe(string $endpoint = ''): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return self::denied();
		}
		if (!$this->push->subscribe($uid, $endpoint)) {
			return new DataResponse(['error' => 'badEndpoint'], Http::STATUS_BAD_REQUEST);
		}
		return new DataResponse(['subscriptions' => count($this->push->subscriptions($uid))]);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'DELETE', url: '/api/v1/notify/push')]
	public function unsubscribe(string $endpoint = ''): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return self::denied();
		}
		$this->push->unsubscribe($uid, $endpoint);
		return new DataResponse(['subscriptions' => count($this->push->subscriptions($uid))]);
	}
}
