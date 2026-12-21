<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Controller;

use OCA\TrianguLair\AppInfo\Application;
use OCA\TrianguLair\Service\HostingException;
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
use OCP\IRequest;
use OCP\IURLGenerator;
use OCP\IUserSession;

/**
 * Hosted guests, the owner's and the guest's side of the invitation (lib/Service/HostingService.php):
 *
 * - owner (logged-in Nextcloud user, CSRF token): `GET hosting` (settings, open invitations, guests
 *   with the space they use), `POST hosting/invites`, `DELETE hosting/invites/{id}`,
 *   `PUT hosting/guests/{guestId}` (quota), `DELETE hosting/guests/{guestId}` (delete their space);
 * - administrator: `PUT hosting/admin` (allow hosting, default and largest quota);
 * - guest (public, no account): `POST join/info` and `POST join/accept` with the invitation token in
 *   the body (never in the address, so it stays out of logs), rate limited and brute-force protected.
 */
class HostingController extends Controller {
	public function __construct(
		IRequest $request,
		private IUserSession $userSession,
		private HostingService $hosting,
		private IURLGenerator $urlGenerator,
		private WebAssets $assets,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	private function uid(): ?string {
		return $this->userSession->getUser()?->getUID();
	}

	private static function error(HostingException $e): DataResponse {
		return new DataResponse(['error' => $e->error], $e->status);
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
		$r = new DataResponse(['settings' => $this->hosting->settings()] + $this->hosting->overview($uid));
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
	public function updateGuest(string $guestId, int $quota = 0): DataResponse {
		$uid = $this->uid();
		if ($uid === null) {
			return new DataResponse(['error' => 'notLoggedIn'], Http::STATUS_UNAUTHORIZED);
		}
		try {
			return new DataResponse(['quota' => $this->hosting->setQuota($uid, $guestId, $quota)]);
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
	public function admin(?bool $enabled = null, ?int $defaultQuotaMb = null, ?int $maxQuotaMb = null, ?bool $deleteOnUninstall = null): DataResponse {
		$this->hosting->saveSettings($enabled, $defaultQuotaMb, $maxQuotaMb, $deleteOnUninstall);
		return new DataResponse(['settings' => $this->hosting->settings()]);
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 30, period: 300)]
	#[BruteForceProtection(action: 'triangulair-join')]
	#[FrontpageRoute(verb: 'POST', url: '/api/v1/join/info')]
	public function joinInfo(string $token = ''): DataResponse {
		$info = $this->hosting->inviteInfo($token);
		if ($info === null) {
			$r = new DataResponse(['error' => $this->hosting->enabled() ? 'invalidInvite' : 'hostingDisabled'], Http::STATUS_NOT_FOUND);
			$r->throttle(['action' => 'info']);
			return $r;
		}
		$r = new DataResponse(['invite' => $info]);
		$r->addHeader('Cache-Control', 'no-store');
		return $r;
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 10, period: 300)]
	#[BruteForceProtection(action: 'triangulair-join')]
	#[FrontpageRoute(verb: 'POST', url: '/api/v1/join/accept')]
	public function joinAccept(string $token = ''): DataResponse {
		try {
			$g = $this->hosting->accept($token);
		} catch (HostingException $e) {
			$r = self::error($e);
			if ($e->status === Http::STATUS_NOT_FOUND) {
				$r->throttle(['action' => 'accept']);
			}
			return $r;
		}
		$r = new DataResponse(['guest' => $g + $this->guestUrls($g['guestId'])], Http::STATUS_CREATED);
		$r->addHeader('Cache-Control', 'no-store');
		return $r;
	}
}
