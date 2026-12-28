<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Controller;

use OCA\TrianguLair\AppInfo\Application;
use OCA\TrianguLair\Service\TranslateException;
use OCA\TrianguLair\Service\TranslateService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\AnonRateLimit;
use OCP\AppFramework\Http\Attribute\BruteForceProtection;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\Attribute\UserRateLimit;
use OCP\AppFramework\Http\DataResponse;
use OCP\AppFramework\Http\Response;
use OCP\IRequest;
use OCP\IURLGenerator;
use OCP\IUserSession;

/**
 * Translations for the user and their friends (lib/Service/TranslateService.php: this Nextcloud's
 * own translation, else the user's Ollama server).
 *
 * - `POST translate` (public, what friends' apps call): `{text, target, source?}` with the owner's
 *   translation token in `Authorization: Bearer <token>` (or `X-TrianguLair-Token`), answers
 *   `{text}`. 401 without a valid token (throttled: brute force), 403 when the owner turned sharing
 *   off (or the administrator disabled it), 413 over the owner's length limit, 429 over the owner's
 *   daily limit (and per address: anonymous rate limit), 502/503/504 when Ollama fails. Nothing is
 *   stored or logged. CORS: any origin, no credentials; `OPTIONS translate` answers the preflight.
 * - "my server" (the logged-in user's own app, for every comment they read): `GET
 *   api/v1/translate/mine` (`{allowed, ready, source, provider, model, daily, maxChars,
 *   usedToday}`; `source` `nextcloud` or `ollama`) and `POST api/v1/translate/mine` (`{text,
 *   target, source?, test?, detect?}` → `{text, via, lang?}`, `via` `nextcloud` or `ollama`;
 *   `detect` without `source`: another language the app could not name, detected by Task
 *   Processing (`detect_language`) or by Ollama, which then gives its code in `lang`; `test`: the settings'
 *   « Test », which tries this Nextcloud's translation again and waits longer for Ollama), with an app password (Basic, no cookie) or the browser's session
 *   and its CSRF token (`requesttoken`). This Nextcloud's own translation, else the user's Ollama
 *   (TranslateService); not the friends' switch; its own daily limit (429 `dailyLimit`), the same
 *   length limit (413), 503 `notConfigured` when there is no source, 403 `disabledByAdmin`. A
 *   failure answers `{error, message, url?, model?, status?}` (`unreachable`, `timeout`,
 *   `modelNotFound`, `noModel`, `ollama` with Ollama's HTTP status, `addressNotAllowed`, `empty`,
 *   `nextcloudFailed` (this Nextcloud's translation failed and no Ollama is set): `url` is the
 *   Ollama address as this server sees it, `nextcloudError` why this Nextcloud's translation failed
 *   (a failed task's error message, a scheduled task no worker ran). CORS:
 *   any origin, no credentials (the app on another address with an app password);
 *   `OPTIONS api/v1/translate/mine` answers the preflight.
 * - owner (logged-in user, CSRF token): `GET|PUT api/v1/translate/settings`,
 *   `POST api/v1/translate/token` (a new token, shown once: the old one stops working),
 *   `DELETE api/v1/translate/token`.
 */
class TranslateController extends Controller {
	private const TOKEN_HEADER = 'X-TrianguLair-Token';

	/**
	 * The routes an app on another origin calls: every answer of theirs, Nextcloud's own refusals
	 * included (lib/Middleware/HostedCorsMiddleware.php), is readable from any origin.
	 */
	public const CROSS_ORIGIN = ['translate', 'preflight', 'mineState', 'mine', 'preflightMine'];

	/**
	 * What the apps send: Safari puts the `Cache-Control` and `Pragma` of a `no-store` request in
	 * the preflight's list, and a client may send `OCS-APIRequest`; a preflight that does not allow
	 * one of them fails as a network error.
	 */
	public const ALLOW_HEADERS = 'Authorization, Content-Type, OCS-APIRequest, X-Requested-With, Cache-Control, Pragma';

	public function __construct(
		IRequest $request,
		private IUserSession $userSession,
		private TranslateService $translate,
		private IURLGenerator $urlGenerator,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	private function uid(): ?string {
		return $this->userSession->getUser()?->getUID();
	}

	private function endpoint(): string {
		return $this->urlGenerator->getAbsoluteURL('/index.php/apps/triangulair/translate');
	}

	private static function cors(Response $r): Response {
		$r->addHeader('Access-Control-Allow-Origin', '*');
		$r->addHeader('Cache-Control', 'no-store');
		$r->addHeader('X-Content-Type-Options', 'nosniff');
		return $r;
	}

	private static function fail(string $error, int $status, string $message = ''): Response {
		return self::cors(new DataResponse(['error' => $error] + ($message !== '' ? ['message' => $message] : []), $status));
	}

	/** A translation's failure: `{error, message, url?, model?, status?}` (what the app shows). */
	private static function failed(TranslateException $e): Response {
		return self::cors(new DataResponse($e->toArray(), $e->status));
	}

	private function bearer(): string {
		$auth = (string)$this->request->getHeader('Authorization');
		if (stripos($auth, 'Bearer ') === 0) {
			return trim(substr($auth, 7));
		}
		return trim((string)$this->request->getHeader(self::TOKEN_HEADER));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 60)]
	#[BruteForceProtection(action: 'triangulair-translate')]
	#[FrontpageRoute(verb: 'POST', url: '/translate')]
	public function translate(string $text = '', string $target = '', string $source = ''): Response {
		$owner = $this->translate->owner($this->bearer());
		if ($owner === null) {
			$r = self::fail('unauthorized', Http::STATUS_UNAUTHORIZED);
			$r->throttle();
			return $r;
		}
		$s = $this->translate->settings($owner);
		if (!$s['allowed'] || !$s['enabled']) {
			return self::fail('sharingOff', Http::STATUS_FORBIDDEN);
		}
		if (trim($text) === '' || !TranslateService::validLang($target) || ($source !== '' && !TranslateService::validLang($source))) {
			return self::fail('badRequest', Http::STATUS_BAD_REQUEST);
		}
		if (mb_strlen($text, 'UTF-8') > $s['maxChars']) {
			return self::fail('tooLong', Http::STATUS_REQUEST_ENTITY_TOO_LARGE);
		}
		if (!$this->translate->take($owner, $s['daily'])) {
			return self::fail('dailyLimit', Http::STATUS_TOO_MANY_REQUESTS);
		}
		try {
			return self::cors(new DataResponse(['text' => $this->translate->translate($owner, $text, $source, $target)]));
		} catch (TranslateException $e) {
			return self::failed($e);
		}
	}

	/** CORS preflight: POST with the token header and a JSON body, from any origin, no credentials. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 60)]
	#[FrontpageRoute(verb: 'OPTIONS', url: '/translate')]
	public function preflight(): Response {
		$r = new Response();
		$r->setStatus(Http::STATUS_NO_CONTENT);
		$r->addHeader('Access-Control-Allow-Origin', '*');
		$r->addHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
		$r->addHeader('Access-Control-Allow-Headers', self::ALLOW_HEADERS . ', X-TrianguLair-Token');
		$r->addHeader('Access-Control-Max-Age', '3600');
		return $r;
	}

	// ---------------------------------------------------------------- my server (my own app)

	/**
	 * An app password (Basic, no cookie: another address, a phone) or the browser's session with its
	 * CSRF token. A page on another site cannot add an Authorization header to a request that
	 * carries the session's cookies (no Access-Control-Allow-Credentials), so the session way still
	 * needs the token.
	 */
	private function mayCall(): bool {
		return stripos((string)$this->request->getHeader('Authorization'), 'Basic ') === 0 || $this->request->passesCSRFCheck();
	}

	#[NoAdminRequired]
	#[NoCSRFRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/v1/translate/mine')]
	public function mineState(): Response {
		$uid = $this->uid();
		if ($uid === null) {
			return self::fail('notLoggedIn', Http::STATUS_UNAUTHORIZED);
		}
		return self::cors(new DataResponse($this->translate->own($uid)));
	}

	#[NoAdminRequired]
	#[NoCSRFRequired]
	#[UserRateLimit(limit: 120, period: 60)]
	#[FrontpageRoute(verb: 'POST', url: '/api/v1/translate/mine')]
	public function mine(string $text = '', string $target = '', string $source = '', bool $test = false, bool $detect = false): Response {
		$uid = $this->uid();
		if ($uid === null) {
			return self::fail('notLoggedIn', Http::STATUS_UNAUTHORIZED);
		}
		if (!$this->mayCall()) {
			return self::fail('csrf', Http::STATUS_PRECONDITION_FAILED);
		}
		$s = $this->translate->own($uid);
		if (!$s['allowed']) {
			return self::fail('disabledByAdmin', Http::STATUS_FORBIDDEN);
		}
		// The test tries this Nextcloud's translation again even when it failed a moment ago.
		if (!$s['ready'] && !$test) {
			return self::fail('notConfigured', Http::STATUS_SERVICE_UNAVAILABLE, 'No translation source: this Nextcloud has no working translation provider and no Ollama server is set (Nextcloud › Settings › TrianguLair).');
		}
		if (trim($text) === '' || !TranslateService::validLang($target) || ($source !== '' && !TranslateService::validLang($source))) {
			return self::fail('badRequest', Http::STATUS_BAD_REQUEST);
		}
		if (mb_strlen($text, 'UTF-8') > $s['maxChars']) {
			return self::fail('tooLong', Http::STATUS_REQUEST_ENTITY_TOO_LARGE);
		}
		if (!$this->translate->take($uid, $s['daily'], true)) {
			return self::fail('dailyLimit', Http::STATUS_TOO_MANY_REQUESTS);
		}
		try {
			$r = $this->translate->translateVia($uid, $text, $source, $target, $test, $detect && $source === '');
			return self::cors(new DataResponse($r));
		} catch (TranslateException $e) {
			return self::failed($e);
		}
	}

	/** CORS preflight of "my server": Basic auth and a JSON body, from any origin, no cookies. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 60)]
	#[FrontpageRoute(verb: 'OPTIONS', url: '/api/v1/translate/mine')]
	public function preflightMine(): Response {
		$r = new Response();
		$r->setStatus(Http::STATUS_NO_CONTENT);
		$r->addHeader('Access-Control-Allow-Origin', '*');
		$r->addHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
		$r->addHeader('Access-Control-Allow-Headers', self::ALLOW_HEADERS);
		$r->addHeader('Access-Control-Max-Age', '3600');
		return $r;
	}

	// ---------------------------------------------------------------- the owner's side

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/v1/translate/settings')]
	public function getSettings(): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return new DataResponse(['error' => 'notLoggedIn'], Http::STATUS_UNAUTHORIZED);
		}
		$r = new DataResponse(['settings' => $this->translate->settings($uid), 'translateUrl' => $this->endpoint()]);
		$r->addHeader('Cache-Control', 'no-store');
		return $r;
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'PUT', url: '/api/v1/translate/settings')]
	public function putSettings(?bool $enabled = null, ?string $url = null, ?string $model = null, ?int $daily = null, ?int $maxChars = null, ?int $ownDaily = null): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return new DataResponse(['error' => 'notLoggedIn'], Http::STATUS_UNAUTHORIZED);
		}
		try {
			$this->translate->save($uid, $enabled, $url, $model, $daily, $maxChars, $ownDaily);
		} catch (\InvalidArgumentException $e) {
			return new DataResponse(['error' => $e->getMessage()], Http::STATUS_BAD_REQUEST);
		}
		return new DataResponse(['settings' => $this->translate->settings($uid), 'translateUrl' => $this->endpoint()]);
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 3600)]
	#[FrontpageRoute(verb: 'POST', url: '/api/v1/translate/token')]
	public function rotate(): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return new DataResponse(['error' => 'notLoggedIn'], Http::STATUS_UNAUTHORIZED);
		}
		$r = new DataResponse(['token' => $this->translate->rotate($uid), 'url' => $this->endpoint(), 'settings' => $this->translate->settings($uid)]);
		$r->addHeader('Cache-Control', 'no-store');
		return $r;
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'DELETE', url: '/api/v1/translate/token')]
	public function revoke(): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return new DataResponse(['error' => 'notLoggedIn'], Http::STATUS_UNAUTHORIZED);
		}
		$this->translate->revoke($uid);
		return new DataResponse(['settings' => $this->translate->settings($uid)]);
	}
}
