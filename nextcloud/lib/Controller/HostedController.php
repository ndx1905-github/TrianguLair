<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Controller;

use OCA\TrianguLair\AppInfo\Application;
use OCA\TrianguLair\Service\HostingException;
use OCA\TrianguLair\Service\HostingService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\AnonRateLimit;
use OCP\AppFramework\Http\Attribute\BruteForceProtection;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\DataDisplayResponse;
use OCP\AppFramework\Http\DataResponse;
use OCP\AppFramework\Http\Response;
use OCP\IRequest;
use OCP\IURLGenerator;

/**
 * A hosted guest's storage (lib/Service/HostingService.php), what `HostedAdapter` of
 * packages/storage calls. No Nextcloud account: the guest's secret token in `X-TrianguLair-Token`
 * (never `Authorization`, which Nextcloud would try as a login).
 *
 * - `GET|HEAD|PUT|DELETE hosted/{guestId}/files/{path}`: the guest's files, with `ETag`,
 *   `If-Match` and `If-None-Match: *` (checked and written under the guest's lock), the quota
 *   (507), media refused (415) and a size cap (413).
 * - `GET hosted/{guestId}/list?prefix=`: the files under a prefix, `[{path, etag, size}]`.
 * - `GET|HEAD hosted/{guestId}/pub/{path}`: anonymous, read-only: the read address the guest's
 *   friends read (as the public link of an owner's folder). Served as an attachment of type
 *   application/octet-stream (never rendered on this server's origin).
 * - `GET hosted/{guestId}/invite`: may the guest's friend invitations carry a space on this server
 *   (`{canHost, credits}`: credits left, null without limit); `POST hosted/{guestId}/invite`: one
 *   such invitation, within the guest's credits (403 `noCredits`), sealed in their storage by
 *   their app; `POST hosted/{guestId}/invite/status` (`{token}`): where one of those stands,
 *   `open`, `redeemed` with the new guest's read address, or `unknown` (pre-accepted links: the
 *   guest's app accepts by itself the answer it then finds in that space). A suspended guest is
 *   refused everywhere (403 `suspended`), their read address too.
 * - A guest whose folder the host deleted by hand: 410 `spaceDeleted` everywhere (their app says
 *   « Votre espace a été supprimé par l'hébergeur » and offers to move elsewhere).
 * - Writes of one guest are made one at a time under their lock: a write waits for it (the app
 *   writes up to 6 files in parallel), 503 `busy` with `Retry-After` only after a long wait.
 * - CORS: `Access-Control-Allow-Origin: *` without credentials (the guest's app or a friend's may run
 *   on another origin); the files are end-to-end encrypted. `OPTIONS` answers the preflights: reads
 *   only for `pub`, the token header and conditional writes for `files` and `list`.
 *
 * Every route is rate limited for anonymous callers and a wrong token is throttled (brute force).
 */
class HostedController extends Controller {
	private const TOKEN_HEADER = 'X-TrianguLair-Token';
	public const EXPOSE = 'ETag, Content-Length, Content-Type, Last-Modified, Retry-After, X-TrianguLair-Size';

	public function __construct(
		IRequest $request,
		private HostingService $hosting,
		private IURLGenerator $urlGenerator,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	private static function cors(Response $r): Response {
		$r->addHeader('Access-Control-Allow-Origin', '*');
		$r->addHeader('Access-Control-Expose-Headers', self::EXPOSE);
		$r->addHeader('Cache-Control', 'no-store');
		$r->addHeader('X-Content-Type-Options', 'nosniff');
		return $r;
	}

	private static function fail(string $error, int $status): Response {
		$r = new DataResponse(['error' => $error], $status);
		if ($status === Http::STATUS_SERVICE_UNAVAILABLE) {
			// `busy`: another write of the guest held their lock for the whole wait.
			$r->addHeader('Retry-After', '2');
		}
		return self::cors($r);
	}

	/** The authenticated guest, or a (throttled) refusal. */
	private function guest(string $guestId): array|Response {
		$g = $this->hosting->authenticate($guestId, (string)$this->request->getHeader(self::TOKEN_HEADER));
		if ($g === null) {
			$r = self::fail('unauthorized', Http::STATUS_UNAUTHORIZED);
			$r->throttle(['guest' => substr($guestId, 0, 32)]);
			return $r;
		}
		if (HostingService::isSuspended($g)) {
			return self::fail('suspended', Http::STATUS_FORBIDDEN);
		}
		// The host deleted their folder by hand: their app says so and offers to move elsewhere.
		if ($this->hosting->isSpaceDeleted($g)) {
			return self::fail('spaceDeleted', Http::STATUS_GONE);
		}
		return $g;
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 60)]
	#[BruteForceProtection(action: 'triangulair-hosted')]
	#[FrontpageRoute(verb: 'GET', url: '/hosted/{guestId}/invite')]
	public function inviteState(string $guestId): Response {
		$g = $this->guest($guestId);
		return $g instanceof Response ? $g : self::cors(new DataResponse($this->hosting->guestHostState($g)));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 30, period: 3600)]
	#[BruteForceProtection(action: 'triangulair-hosted')]
	#[FrontpageRoute(verb: 'POST', url: '/hosted/{guestId}/invite')]
	public function mintInvite(string $guestId, ?int $days = null): Response {
		$g = $this->guest($guestId);
		if ($g instanceof Response) {
			return $g;
		}
		try {
			$i = $this->hosting->mintForGuest($g, $days);
		} catch (HostingException $e) {
			return self::fail($e->error, $e->status);
		}
		return self::cors(new DataResponse(['invite' => ['token' => $i['token'], 'expiresAt' => $i['expiresAt']]], Http::STATUS_CREATED));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 600, period: 3600)]
	#[BruteForceProtection(action: 'triangulair-hosted')]
	#[FrontpageRoute(verb: 'POST', url: '/hosted/{guestId}/invite/status')]
	public function inviteStatus(string $guestId, string $token = ''): Response {
		$g = $this->guest($guestId);
		if ($g instanceof Response) {
			return $g;
		}
		$s = $this->hosting->guestInviteStatus($g, $token);
		if ($s['state'] === 'redeemed' && isset($s['guestId'])) {
			$read = $this->urlGenerator->getAbsoluteURL('/index.php/apps/triangulair/hosted/' . $s['guestId'] . '/pub/');
			return self::cors(new DataResponse(['state' => 'redeemed', 'readUrl' => $read]));
		}
		return self::cors(new DataResponse(['state' => $s['state']]));
	}

	private function fileResponse(array $g, string $path, bool $public): Response {
		$valid = HostingService::validPath($path);
		$file = $valid === null ? null : $this->hosting->file($g, $valid);
		if ($file === null) {
			return self::fail('notFound', Http::STATUS_NOT_FOUND);
		}
		$data = $file->getContent();
		$type = 'application/octet-stream';
		if ($public && str_ends_with($valid, '.json')) {
			$type = 'application/json';
		} elseif ($public && str_ends_with($valid, '.geojson')) {
			$type = 'application/geo+json';
		}
		$r = new DataDisplayResponse($data, Http::STATUS_OK, [
			'Content-Type' => $type,
			'Content-Length' => (string)strlen($data),
			'X-TrianguLair-Size' => (string)strlen($data),
		]);
		// After the constructor: DataDisplayResponse sets its own "inline" disposition there.
		$r->addHeader('Content-Disposition', 'attachment');
		$r->setETag(trim(HostingService::etag($file), '"'));
		$r->setLastModified((new \DateTime())->setTimestamp($file->getMTime()));
		return self::cors($r);
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 600, period: 60)]
	#[BruteForceProtection(action: 'triangulair-hosted')]
	#[FrontpageRoute(verb: 'GET', url: '/hosted/{guestId}/files/{path}', requirements: ['path' => '.+'])]
	public function getFile(string $guestId, string $path): Response {
		$g = $this->guest($guestId);
		return $g instanceof Response ? $g : $this->fileResponse($g, $path, false);
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 600, period: 60)]
	#[BruteForceProtection(action: 'triangulair-hosted')]
	#[FrontpageRoute(verb: 'PUT', url: '/hosted/{guestId}/files/{path}', requirements: ['path' => '.+'])]
	public function putFile(string $guestId, string $path): Response {
		$g = $this->guest($guestId);
		if ($g instanceof Response) {
			return $g;
		}
		if (!$this->hosting->enabled()) {
			return self::fail('hostingDisabled', Http::STATUS_FORBIDDEN);
		}
		$valid = HostingService::validPath($path);
		if ($valid === null) {
			return self::fail('invalidPath', Http::STATUS_BAD_REQUEST);
		}
		$max = $this->hosting->maxFileBytes();
		$length = $this->request->getHeader('Content-Length');
		if ($length !== '' && (int)$length > $max) {
			return self::fail('tooLarge', Http::STATUS_REQUEST_ENTITY_TOO_LARGE);
		}
		$in = fopen('php://input', 'rb');
		$data = $in === false ? false : stream_get_contents($in, $max + 1);
		if ($in !== false) {
			fclose($in);
		}
		if ($data === false) {
			return self::fail('failed', Http::STATUS_BAD_REQUEST);
		}
		if (strlen($data) > $max) {
			return self::fail('tooLarge', Http::STATUS_REQUEST_ENTITY_TOO_LARGE);
		}
		$ifMatch = $this->request->getHeader('If-Match');
		$ifNoneMatch = $this->request->getHeader('If-None-Match');
		try {
			$etag = $this->hosting->put($g, $valid, $data, $this->request->getHeader('Content-Type'), $ifMatch !== '' ? $ifMatch : null, $ifNoneMatch !== '' ? $ifNoneMatch : null);
		} catch (HostingException $e) {
			return self::fail($e->error, $e->status);
		}
		$r = new DataResponse(['etag' => $etag], Http::STATUS_CREATED);
		$r->addHeader('ETag', $etag);
		return self::cors($r);
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 600, period: 60)]
	#[BruteForceProtection(action: 'triangulair-hosted')]
	#[FrontpageRoute(verb: 'DELETE', url: '/hosted/{guestId}/files/{path}', requirements: ['path' => '.+'])]
	public function deleteFile(string $guestId, string $path): Response {
		$g = $this->guest($guestId);
		if ($g instanceof Response) {
			return $g;
		}
		$valid = HostingService::validPath($path);
		if ($valid === null) {
			return self::fail('invalidPath', Http::STATUS_BAD_REQUEST);
		}
		$ifMatch = $this->request->getHeader('If-Match');
		try {
			$this->hosting->delete($g, $valid, $ifMatch !== '' ? $ifMatch : null);
		} catch (HostingException $e) {
			return self::fail($e->error, $e->status);
		}
		return self::cors(new DataResponse([], Http::STATUS_OK));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 60)]
	#[BruteForceProtection(action: 'triangulair-hosted')]
	#[FrontpageRoute(verb: 'GET', url: '/hosted/{guestId}/list')]
	public function listFiles(string $guestId, string $prefix = ''): Response {
		$g = $this->guest($guestId);
		if ($g instanceof Response) {
			return $g;
		}
		$valid = HostingService::validPrefix($prefix);
		if ($valid === null) {
			return self::fail('invalidPath', Http::STATUS_BAD_REQUEST);
		}
		return self::cors(new DataResponse(['files' => $this->hosting->list($g, $valid), 'used' => $this->hosting->used($g), 'quota' => (int)$g['quota']]));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 600, period: 60)]
	#[FrontpageRoute(verb: 'GET', url: '/hosted/{guestId}/pub/{path}', requirements: ['path' => '.+'])]
	public function publicFile(string $guestId, string $path): Response {
		$g = $this->hosting->guest($guestId);
		if ($g !== null && HostingService::isSuspended($g)) {
			return self::fail('suspended', Http::STATUS_FORBIDDEN);
		}
		if ($g !== null && $this->hosting->isSpaceDeleted($g)) {
			return self::fail('spaceDeleted', Http::STATUS_GONE);
		}
		return $g === null ? self::fail('notFound', Http::STATUS_NOT_FOUND) : $this->fileResponse($g, $path, true);
	}

	/** CORS preflights: reads for `pub`, the token header and writes for `files` and `list`. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 600, period: 60)]
	#[FrontpageRoute(verb: 'OPTIONS', url: '/hosted/{guestId}/{path}', requirements: ['path' => '.*'], defaults: ['path' => ''])]
	public function preflight(string $guestId, string $path = ''): Response {
		$r = new Response();
		$r->setStatus(Http::STATUS_NO_CONTENT);
		$r->addHeader('Access-Control-Allow-Origin', '*');
		$r->addHeader('Access-Control-Max-Age', '3600');
		if (str_starts_with($path, 'pub/')) {
			$r->addHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
			$r->addHeader('Access-Control-Allow-Headers', 'Range, If-None-Match, If-Modified-Since, Cache-Control, Pragma, X-Requested-With');
		} else {
			$r->addHeader('Access-Control-Allow-Methods', 'GET, HEAD, PUT, POST, DELETE, OPTIONS');
			$r->addHeader('Access-Control-Allow-Headers', 'X-TrianguLair-Token, If-Match, If-None-Match, Content-Type, Cache-Control, Pragma, X-Requested-With');
		}
		return $r;
	}
}
