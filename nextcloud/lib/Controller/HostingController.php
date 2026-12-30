<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Controller;

use OCA\TrianguLair\AppInfo\Application;
use OCA\TrianguLair\Service\AccountRequestService;
use OCA\TrianguLair\Service\FolderService;
use OCA\TrianguLair\Service\HostingException;
use OCA\TrianguLair\Service\HandoffService;
use OCA\TrianguLair\Service\HostingService;
use OCA\TrianguLair\Service\WebAssets;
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
 * Hosted guests, the owner's and the guest's side of the invitation (lib/Service/HostingService.php):
 *
 * - owner (logged-in Nextcloud user, CSRF token): `GET hosting` (settings, open invitations, guests
 *   with the space they use), `POST hosting/invites`, `DELETE hosting/invites/{id}`,
 *   `PUT hosting/guests/{guestId}` (quota, credits, suspended), `DELETE hosting/guests/{guestId}`
 *   (delete their space);
 * - the owner's own app, from anywhere (an app password, Basic, no cookie; or the session with its
 *   CSRF token): `GET hosting/friend` (may my friend invitations carry a space here?) and
 *   `POST hosting/friend` (one such invitation; its token is sealed in my storage by my app);
 * - administrator: `PUT hosting/admin` (allow hosting, default and largest quota, default credits);
 * - guest (public, no account): `POST join/info`, `POST join/accept` and `POST join/release` with the
 *   invitation token in the body (never in the address, so it stays out of logs), rate limited and
 *   brute-force protected. CORS `*` without credentials: a friend invitation is opened in the
 *   invitee's app, on any origin;
 * - account requests (lib/Service/AccountRequestService.php): a visitor without an account asks
 *   (`GET request/open`, `POST request`, `POST request/status`, `POST request/forget`: public, rate
 *   limited, same origin only: the page is served by this server); administrators register their
 *   requests key (`PUT hosting/requests/key`), list (`GET hosting/requests`), answer
 *   (`POST hosting/requests/{id}/answer`) or refuse (`DELETE hosting/requests/{id}`).
 */
class HostingController extends Controller {
	public function __construct(
		IRequest $request,
		private IUserSession $userSession,
		private HostingService $hosting,
		private IURLGenerator $urlGenerator,
		private WebAssets $assets,
		private AccountRequestService $requests,
		private FolderService $folders,
		private HandoffService $handoffs,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	private function uid(): ?string {
		return $this->userSession->getUser()?->getUID();
	}

	private static function error(HostingException $e): DataResponse {
		return new DataResponse(['error' => $e->error], $e->status);
	}

	/** CORS for the public and app-password routes (no credentials: cookies never go along). */
	private static function cors(DataResponse $r): DataResponse {
		$r->addHeader('Access-Control-Allow-Origin', '*');
		$r->addHeader('Cache-Control', 'no-store');
		return $r;
	}

	private static function preflightResponse(string $methods, string $headers): Response {
		$r = new Response();
		$r->setStatus(Http::STATUS_NO_CONTENT);
		$r->addHeader('Access-Control-Allow-Origin', '*');
		$r->addHeader('Access-Control-Allow-Methods', $methods);
		$r->addHeader('Access-Control-Allow-Headers', $headers);
		$r->addHeader('Access-Control-Max-Age', '3600');
		return $r;
	}

	/**
	 * An app password (Basic, no cookie) or the browser's session with its CSRF token (as
	 * TranslateController::mayCall): a page on another site cannot add Authorization to a request
	 * that carries the session's cookies.
	 */
	private function mayCall(): bool {
		return stripos((string)$this->request->getHeader('Authorization'), 'Basic ') === 0 || $this->request->passesCSRFCheck();
	}

	private function guestUrls(string $guestId): array {
		$base = '/index.php/apps/triangulair/hosted/' . $guestId;
		return [
			'writeUrl' => $this->urlGenerator->getAbsoluteURL($base . '/files/'),
			'readUrl' => $this->urlGenerator->getAbsoluteURL($base . '/pub/'),
		];
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/v1/hosting')]
	public function overview(): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return new DataResponse(['error' => 'notLoggedIn'], Http::STATUS_UNAUTHORIZED);
		}
		// `parentShared`: « This folder holds your guests' spaces: do not share it » (lib/Service/LayoutService.php).
		$r = new DataResponse(['settings' => $this->hosting->settings(), 'parentShared' => $this->folders->parentShared($uid)] + $this->hosting->overview($uid));
		$r->addHeader('Cache-Control', 'no-store');
		return $r;
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 3600)]
	#[FrontpageRoute(verb: 'POST', url: '/api/v1/hosting/invites')]
	public function createInvite(?string $label = null, ?int $days = null): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return new DataResponse(['error' => 'notLoggedIn'], Http::STATUS_UNAUTHORIZED);
		}
		try {
			$invite = $this->hosting->createInvite($uid, $label, $days);
		} catch (HostingException $e) {
			return self::error($e);
		}
		// The token travels in the fragment: browsers never send it to a server, not even this one.
		$invite['url'] = $this->assets->absoluteBase() . '/join#' . $invite['token'];
		$r = new DataResponse(['invite' => $invite], Http::STATUS_CREATED);
		$r->addHeader('Cache-Control', 'no-store');
		return $r;
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'DELETE', url: '/api/v1/hosting/invites/{id}')]
	public function deleteInvite(int $id): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return new DataResponse(['error' => 'notLoggedIn'], Http::STATUS_UNAUTHORIZED);
		}
		return $this->hosting->deleteInvite($uid, $id) ? new DataResponse([]) : new DataResponse(['error' => 'notFound'], Http::STATUS_NOT_FOUND);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'PUT', url: '/api/v1/hosting/guests/{guestId}')]
	public function updateGuest(string $guestId, ?int $quota = null, ?int $credits = null, ?bool $suspended = null): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return new DataResponse(['error' => 'notLoggedIn'], Http::STATUS_UNAUTHORIZED);
		}
		try {
			$out = [];
			if ($quota !== null) {
				$out['quota'] = $this->hosting->setQuota($uid, $guestId, $quota);
			}
			if ($credits !== null) {
				$out['credits'] = $this->hosting->setCredits($uid, $guestId, $credits);
			}
			if ($suspended !== null) {
				$out['suspended'] = $this->hosting->setSuspended($uid, $guestId, $suspended);
			}
			return new DataResponse($out);
		} catch (HostingException $e) {
			return self::error($e);
		}
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'DELETE', url: '/api/v1/hosting/guests/{guestId}')]
	public function revokeGuest(string $guestId): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return new DataResponse(['error' => 'notLoggedIn'], Http::STATUS_UNAUTHORIZED);
		}
		try {
			$this->hosting->revoke($uid, $guestId);
			return new DataResponse([]);
		} catch (HostingException $e) {
			return self::error($e);
		}
	}

	/** Administrators only (no #[NoAdminRequired]). */
	#[FrontpageRoute(verb: 'PUT', url: '/api/v1/hosting/admin')]
	public function admin(?bool $enabled = null, ?int $defaultQuotaMb = null, ?int $maxQuotaMb = null, ?bool $deleteOnUninstall = null, ?int $defaultCredits = null): DataResponse {
		$this->hosting->saveSettings($enabled, $defaultQuotaMb, $maxQuotaMb, $deleteOnUninstall, $defaultCredits);
		return new DataResponse(['settings' => $this->hosting->settings()]);
	}

	// ---------------------------------------------------------------- my friend invitations carry a space

	#[NoAdminRequired]
	#[NoCSRFRequired]
	#[FrontpageRoute(verb: 'GET', url: '/api/v1/hosting/friend')]
	public function friendState(): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return self::cors(new DataResponse(['error' => 'notLoggedIn'], Http::STATUS_UNAUTHORIZED));
		}
		// A user of this server hosts without credits (the administrator allows hosting or not).
		return self::cors(new DataResponse(['canHost' => $this->hosting->enabled(), 'credits' => null]));
	}

	#[NoAdminRequired]
	#[NoCSRFRequired]
	#[UserRateLimit(limit: 30, period: 3600)]
	#[FrontpageRoute(verb: 'POST', url: '/api/v1/hosting/friend')]
	public function friendInvite(?int $days = null): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return self::cors(new DataResponse(['error' => 'notLoggedIn'], Http::STATUS_UNAUTHORIZED));
		}
		if (!$this->mayCall()) {
			return self::cors(new DataResponse(['error' => 'csrf'], Http::STATUS_PRECONDITION_FAILED));
		}
		try {
			// 7 days with a friend invitation (its own expiry), up to 30 for a space offered to a friend I have.
			$i = $this->hosting->createInvite($uid, null, $days ?? HostingService::DEFAULT_INVITE_DAYS);
		} catch (HostingException $e) {
			return self::cors(self::error($e));
		}
		return self::cors(new DataResponse(['invite' => ['token' => $i['token'], 'expiresAt' => $i['expiresAt']]], Http::STATUS_CREATED));
	}

	/**
	 * A space I offered to a friend (its invitation token, which my app minted and keeps): still
	 * open, or redeemed, with the read address of the guest's space (my app then reads my friend's
	 * index there, verified for their key, and stops waiting for their note).
	 */
	#[NoAdminRequired]
	#[NoCSRFRequired]
	#[UserRateLimit(limit: 600, period: 3600)]
	#[FrontpageRoute(verb: 'POST', url: '/api/v1/hosting/friend/status')]
	public function friendStatus(string $token = ''): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return self::cors(new DataResponse(['error' => 'notLoggedIn'], Http::STATUS_UNAUTHORIZED));
		}
		if (!$this->mayCall()) {
			return self::cors(new DataResponse(['error' => 'csrf'], Http::STATUS_PRECONDITION_FAILED));
		}
		$s = $this->hosting->friendInviteStatus($uid, $token);
		if ($s['state'] === 'redeemed' && isset($s['guestId'])) {
			return self::cors(new DataResponse(['state' => 'redeemed', 'readUrl' => $this->guestUrls($s['guestId'])['readUrl']]));
		}
		return self::cors(new DataResponse(['state' => $s['state']]));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 60)]
	#[FrontpageRoute(verb: 'OPTIONS', url: '/api/v1/hosting/friend/status')]
	public function preflightFriendStatus(): Response {
		return self::preflightResponse('POST, OPTIONS', 'Authorization, Content-Type, X-Requested-With');
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 60)]
	#[FrontpageRoute(verb: 'OPTIONS', url: '/api/v1/hosting/friend')]
	public function preflightFriend(): Response {
		return self::preflightResponse('GET, POST, OPTIONS', 'Authorization, Content-Type, X-Requested-With');
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 60)]
	#[FrontpageRoute(verb: 'OPTIONS', url: '/api/v1/join/{action}')]
	public function preflightJoin(string $action = ''): Response {
		return self::preflightResponse('POST, OPTIONS', 'Content-Type, X-Requested-With');
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 30, period: 300)]
	#[BruteForceProtection(action: 'triangulair-join')]
	#[FrontpageRoute(verb: 'POST', url: '/api/v1/join/info')]
	public function joinInfo(string $token = ''): DataResponse {
		$info = $this->hosting->inviteInfo($token);
		if ($info === null) {
			if (!$this->hosting->enabled()) {
				$r = new DataResponse(['error' => 'hostingDisabled'], Http::STATUS_NOT_FOUND);
				$r->throttle(['action' => 'info']);
				return self::cors($r);
			}
			// Single use: a token whose space was taken says so (pre-accepted links: « Ce lien a
			// déjà été utilisé »). A real token, so nothing to throttle.
			if ($this->hosting->wasRedeemed($token)) {
				return self::cors(new DataResponse(['error' => 'usedInvite'], Http::STATUS_NOT_FOUND));
			}
			$r = new DataResponse(['error' => 'invalidInvite'], Http::STATUS_NOT_FOUND);
			$r->throttle(['action' => 'info']);
			return self::cors($r);
		}
		return self::cors(new DataResponse(['invite' => $info]));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 10, period: 300)]
	#[BruteForceProtection(action: 'triangulair-join')]
	#[FrontpageRoute(verb: 'POST', url: '/api/v1/join/accept')]
	public function joinAccept(string $token = '', ?string $name = null): DataResponse {
		try {
			$g = $this->hosting->accept($token, $name);
		} catch (HostingException $e) {
			$r = self::error($e);
			if ($e->status === Http::STATUS_NOT_FOUND && $e->error !== 'usedInvite') {
				$r->throttle(['action' => 'accept']);
			}
			return self::cors($r);
		}
		return self::cors(new DataResponse(['guest' => $g + $this->guestUrls($g['guestId'])], Http::STATUS_CREATED));
	}

	/** An unused invitation given back (the invitee has a storage already): it is deleted. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 30, period: 300)]
	#[BruteForceProtection(action: 'triangulair-join')]
	#[FrontpageRoute(verb: 'POST', url: '/api/v1/join/release')]
	public function joinRelease(string $token = ''): DataResponse {
		if (!$this->hosting->release($token)) {
			$r = new DataResponse(['error' => 'invalidInvite'], Http::STATUS_NOT_FOUND);
			$r->throttle(['action' => 'release']);
			return self::cors($r);
		}
		return self::cors(new DataResponse([]));
	}

	// ---------------------------------------------------------------- account requests

	/**
	 * An invitation carried into the web app installed on an iPhone's Home Screen
	 * (lib/Service/HandoffService.php): the sealed bytes kept one hour, given once.
	 */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 20, period: 300)]
	#[FrontpageRoute(verb: 'POST', url: '/api/v1/handoff')]
	public function handoffCreate(string $blob = ''): DataResponse {
		try {
			$h = $this->handoffs->create($blob);
		} catch (HostingException $e) {
			return self::cors(self::error($e));
		}
		return self::cors(new DataResponse($h, Http::STATUS_CREATED));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 30, period: 300)]
	#[BruteForceProtection(action: 'triangulair-handoff')]
	#[FrontpageRoute(verb: 'POST', url: '/api/v1/handoff/take')]
	public function handoffTake(string $id = ''): DataResponse {
		$sealed = $this->handoffs->take($id);
		if ($sealed === null) {
			$r = new DataResponse(['error' => 'notFound'], Http::STATUS_NOT_FOUND);
			$r->throttle(['action' => 'handoff']);
			return self::cors($r);
		}
		return self::cors(new DataResponse(['blob' => $sealed]));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 60)]
	#[FrontpageRoute(verb: 'OPTIONS', url: '/api/v1/handoff/{action}', defaults: ['action' => ''])]
	public function preflightHandoff(string $action = ''): Response {
		return self::preflightResponse('POST, OPTIONS', 'Content-Type, X-Requested-With, Accept');
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/api/v1/request/open')]
	public function requestOpen(): DataResponse {
		$r = new DataResponse($this->requests->openInfo());
		$r->addHeader('Cache-Control', 'no-store');
		return $r;
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 5, period: 3600)]
	#[FrontpageRoute(verb: 'POST', url: '/api/v1/request')]
	public function requestCreate(string $sealed = ''): DataResponse {
		try {
			$r = new DataResponse(['request' => $this->requests->create($sealed)], Http::STATUS_CREATED);
		} catch (HostingException $e) {
			return self::error($e);
		}
		$r->addHeader('Cache-Control', 'no-store');
		return $r;
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 3600)]
	#[BruteForceProtection(action: 'triangulair-request')]
	#[FrontpageRoute(verb: 'POST', url: '/api/v1/request/status')]
	public function requestStatus(string $id = '', string $poll = ''): DataResponse {
		$s = $this->requests->status($id, $poll);
		if ($s === null) {
			$r = new DataResponse(['error' => 'notFound'], Http::STATUS_NOT_FOUND);
			$r->throttle(['action' => 'status']);
			return $r;
		}
		$r = new DataResponse($s);
		$r->addHeader('Cache-Control', 'no-store');
		return $r;
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 30, period: 3600)]
	#[BruteForceProtection(action: 'triangulair-request')]
	#[FrontpageRoute(verb: 'POST', url: '/api/v1/request/forget')]
	public function requestForget(string $id = '', string $poll = ''): DataResponse {
		if (!$this->requests->forget($id, $poll)) {
			$r = new DataResponse(['error' => 'notFound'], Http::STATUS_NOT_FOUND);
			$r->throttle(['action' => 'forget']);
			return $r;
		}
		return new DataResponse([]);
	}

	/** Administrators only (no #[NoAdminRequired]): the key requests are sealed to (its secret stays in their app). */
	#[FrontpageRoute(verb: 'PUT', url: '/api/v1/hosting/requests/key')]
	public function requestsKey(?string $key = null): DataResponse {
		try {
			$this->requests->setKey($key, $this->uid());
		} catch (HostingException $e) {
			return self::error($e);
		}
		return new DataResponse(['key' => $this->requests->key()]);
	}

	/** Administrators only. */
	#[FrontpageRoute(verb: 'GET', url: '/api/v1/hosting/requests')]
	public function requestsList(): DataResponse {
		// Opening the requests is seeing them: the « New content to moderate » notification goes.
		$uid = $this->uid();
		if ($uid !== null) {
			$this->requests->seenBy($uid);
		}
		$r = new DataResponse(['key' => $this->requests->key(), 'requests' => $this->requests->list()]);
		$r->addHeader('Cache-Control', 'no-store');
		return $r;
	}

	/** Administrators only: the invitation (made with `POST hosting/invites`) sealed to the visitor. */
	#[FrontpageRoute(verb: 'POST', url: '/api/v1/hosting/requests/{id}/answer')]
	public function requestAnswer(string $id, string $answer = ''): DataResponse {
		try {
			$this->requests->answer($id, $answer);
		} catch (HostingException $e) {
			return self::error($e);
		}
		return new DataResponse([]);
	}

	/** Administrators only. */
	#[FrontpageRoute(verb: 'DELETE', url: '/api/v1/hosting/requests/{id}')]
	public function requestRefuse(string $id): DataResponse {
		try {
			$this->requests->refuse($id);
		} catch (HostingException $e) {
			return self::error($e);
		}
		return new DataResponse([]);
	}
}
