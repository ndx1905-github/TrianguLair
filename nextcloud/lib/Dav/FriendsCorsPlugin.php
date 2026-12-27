<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Dav;

use OCA\TrianguLair\Service\FolderService;
use OCA\TrianguLair\Service\ModerationNotifier;
use Sabre\DAV\Server;
use Sabre\DAV\ServerPlugin;
use Sabre\HTTP\RequestInterface;
use Sabre\HTTP\ResponseInterface;

/**
 * CORS for friends' apps reading a TrianguLair folder's public link over public WebDAV
 * (`public.php/dav/files/<token>/…`, Nextcloud 29 and later) from another origin (TrianguLair on
 * another server, the phone apps' web views).
 *
 * Only for the links the TrianguLair app made for a user's TrianguLair folder
 * (FolderService::isFriendsShare), and only for reading: GET, HEAD, PROPFIND and their preflight
 * (OPTIONS). `Access-Control-Allow-Origin: *` without credentials: the folder is public and holds
 * only encrypted files. Any other link, any other request (PUT, DELETE, MOVE…, or their preflight)
 * gets no CORS header, so a browser keeps refusing them from another origin.
 *
 * One exception, for suggestions sent through a personal link: on a TrianguLair *file drop*
 * (FolderService::dropFolder: an upload-only link of `<TrianguLair folder>/inbox/<link id>/`), PUT
 * and its preflight are allowed from any origin, and only that: a file named like a suggestion
 * (`<8-64 letters, digits, - or _>.tls`) directly in the inbox, at most DROP_MAX_BYTES (a declared
 * Content-Length), and while the inbox holds fewer than DROP_MAX_FILES files. Anything else on such
 * a link is refused (403, 413, 507). Read links never accept PUT; other links get nothing. An
 * accepted file notifies the owner (`dropped`), except the owner's app's own upload test
 * (PROBE_PREFIX: sent with an `If-Match` no file has, so Nextcloud answers 412 and writes nothing;
 * a real upload to a file drop makes Nextcloud 34 log « Cannot set extra headers for non-existing
 * file » at error level, which a repeated test turned into log spam).
 *
 * The page sends `X-Requested-With` (Nextcloud's public WebDAV refuses PUT without it when the
 * administrator turned off outgoing federated shares) and, on a drop with a password (an
 * administrator who enforces link passwords), `Authorization` (Basic `<token>:<password>`): the
 * preflight allows both. Nextcloud checks the password itself; the checks here come first.
 *
 * Added by lib/Listener/SabreListener.php:
 * - Nextcloud 31 and later: on BeforeSabrePubliclyLoadedEvent, before authentication, so the
 *   preflight is answered here (`beforeMethod:OPTIONS`, emitted before `beforeMethod:*`).
 * - Nextcloud 29 and 30 (public.php/dav does not dispatch that event there): on SabrePluginEvent,
 *   which the public server dispatches once the share is authenticated; the preflight is then
 *   answered on `method:OPTIONS`, before Sabre's own OPTIONS answer.
 */
class FriendsCorsPlugin extends ServerPlugin {
	public const NAME = 'triangulair-friends-cors';

	public const READ_METHODS = ['GET', 'HEAD', 'PROPFIND'];

	/** What a friend's app may send (the reader sends none of them today, a PROPFIND would). */
	public const ALLOW_HEADERS = 'Depth, Range, If-None-Match, If-Modified-Since, Cache-Control, Pragma, Content-Type, X-Requested-With';

	public const EXPOSE_HEADERS = 'ETag, OC-ETag, Content-Length, Content-Range, Content-Type, Last-Modified, Accept-Ranges, DAV';

	/** A sealed suggestion is at most ~4 KB (packages/sync personal-links.ts DROP_MAX_BYTES). */
	public const DROP_MAX_BYTES = 8192;

	/** Files an inbox may hold (packages/sync personal-links.ts MAX_INBOX_FILES). */
	public const DROP_MAX_FILES = 50;

	public const DROP_FILE = '/^[A-Za-z0-9_-]{8,64}\.tls$/';

	/** The owner's app's upload test (src/lists/drops.ts PROBE_PREFIX): no notification. */
	public const PROBE_PREFIX = 'tlprobe-';

	/**
	 * What a page may send with a suggestion upload. `If-Match`: the owner's app's upload test
	 * (src/lists/drops.ts probeDrop), which Nextcloud then refuses with 412 before writing anything.
	 */
	public const DROP_ALLOW_HEADERS = 'Content-Type, X-Requested-With, Authorization, If-Match';

	private ?Server $server = null;

	public function __construct(
		private FolderService $folders,
	) {
	}

	/** The share token of a public WebDAV address (`…/public.php/dav/files/<token>/…`), or null. */
	public static function tokenOf(string $url): ?string {
		$path = (string)parse_url($url, PHP_URL_PATH);
		if (!preg_match('#/public\.php/dav/files/([^/]+)(?:/|$)#', $path, $m)) {
			return null;
		}
		$token = rawurldecode($m[1]);
		return preg_match('/^[A-Za-z0-9_.+-]{1,128}$/', $token) ? $token : null;
	}

	public function getPluginName(): string {
		return self::NAME;
	}

	public function initialize(Server $server): void {
		$this->server = $server;
		$request = $server->httpRequest;
		$token = self::tokenOf($request->getUrl());
		if ($token === null) {
			return;
		}
		$method = strtoupper($request->getMethod());
		if ($method === 'OPTIONS' && $this->isPreflight($request, ['PUT']) && $this->folders->isDropShare($token)) {
			$server->on('beforeMethod:OPTIONS', [$this, 'dropPreflightBeforeAuth'], 1);
			$server->on('method:OPTIONS', [$this, 'dropPreflight'], 1);
			return;
		}
		if ($method === 'PUT') {
			$inbox = $this->folders->dropFolder($token);
			if ($inbox !== null) {
				self::addReadHeaders($server->httpResponse);
				$server->on('beforeMethod:PUT', fn (RequestInterface $r) => $this->checkDrop($r, $token, $inbox), 1);
				$server->on('afterMethod:PUT', fn (RequestInterface $r, ResponseInterface $res) => $this->dropped($res, $token, $inbox, self::dropName($r, $token)));
			}
			return;
		}
		if ($method === 'OPTIONS') {
			if (!$this->isReadPreflight($request) || !$this->folders->isFriendsShare($token)) {
				return;
			}
			$server->on('beforeMethod:OPTIONS', [$this, 'preflightBeforeAuth'], 1);
			$server->on('method:OPTIONS', [$this, 'preflight'], 1);
			return;
		}
		if (in_array($method, self::READ_METHODS, true) && $this->folders->isFriendsShare($token)) {
			// Set now: kept on the answer whatever happens next, a 404 included (the reader needs
			// to see it: a missing file is not an error for it).
			self::addReadHeaders($server->httpResponse);
		}
	}

	private function isReadPreflight(RequestInterface $request): bool {
		return $this->isPreflight($request, self::READ_METHODS);
	}

	/** @param list<string> $methods */
	private function isPreflight(RequestInterface $request, array $methods): bool {
		$wanted = strtoupper(trim((string)$request->getHeader('Access-Control-Request-Method')));
		return $request->getHeader('Origin') !== null && in_array($wanted, $methods, true);
	}

	/** The file name of an upload to a drop (what follows `/public.php/dav/files/<token>/`), or ''. */
	public static function dropName(RequestInterface $request, string $token): string {
		$path = (string)parse_url($request->getUrl(), PHP_URL_PATH);
		$prefix = '/public.php/dav/files/' . $token . '/';
		$at = strpos($path, $prefix);
		return $at === false ? '' : rawurldecode(substr($path, $at + strlen($prefix)));
	}

	/** A suggestion upload to a file drop: one small file, named like a suggestion, in an inbox that is not full. */
	public function checkDrop(RequestInterface $request, string $token, \OCP\Files\Folder $inbox): bool {
		$name = self::dropName($request, $token);
		if (!preg_match(self::DROP_FILE, $name)) {
			throw new DropRefused(403, 'not a suggestion');
		}
		$length = $request->getHeader('Content-Length');
		if ($length === null || !ctype_digit(trim($length)) || (int)$length > self::DROP_MAX_BYTES
			|| $request->getHeader('Transfer-Encoding') !== null) {
			throw new DropRefused(413, 'a suggestion is at most ' . self::DROP_MAX_BYTES . ' bytes');
		}
		try {
			$count = count($inbox->getDirectoryListing());
		} catch (\Throwable) {
			$count = 0;
		}
		if ($count >= self::DROP_MAX_FILES) {
			throw new DropRefused(507, 'this inbox is full');
		}
		return true;
	}

	/**
	 * A file was accepted in the inbox: the owner gets « New content to moderate »
	 * (lib/Service/ModerationNotifier.php, coalesced; loaded only now), unless the drop is a device
	 * transfer's (FolderService::dropNotifies) or the file is the owner's app's upload test.
	 */
	public function dropped(ResponseInterface $response, string $token, \OCP\Files\Folder $inbox, string $name = ''): void {
		if ($response->getStatus() < 200 || $response->getStatus() >= 300 || str_starts_with($name, self::PROBE_PREFIX) || !$this->folders->dropNotifies($token)) {
			return;
		}
		try {
			// The user whose app made the drop's link (the inbox's owner only as a fallback: a folder
			// shared with them, a group folder or external storage may belong to nobody or someone else).
			$uid = $this->folders->dropUser($token) ?? $inbox->getOwner()?->getUID();
			if ($uid === null) {
				return;
			}
			$notifier = \OCP\Server::get(ModerationNotifier::class);
			// A friend's ping (« Du nouveau chez un ami »), not something to moderate.
			if ($this->folders->dropPings($token)) {
				$notifier->ping($uid, $token);
			} else {
				$notifier->notify($uid, ModerationNotifier::KIND_DROP);
			}
		} catch (\Throwable) {
			// Never fails the upload.
		}
	}

	/** The preflight of a suggestion upload to a file drop. */
	public function dropPreflight(RequestInterface $request, ResponseInterface $response): bool {
		self::addReadHeaders($response);
		$response->setHeader('Access-Control-Allow-Methods', 'PUT, OPTIONS');
		$response->setHeader('Access-Control-Allow-Headers', self::DROP_ALLOW_HEADERS);
		$response->setHeader('Access-Control-Max-Age', '3600');
		$response->setHeader('Content-Length', '0');
		$response->setStatus(204);
		$response->setBody('');
		return false;
	}

	public function dropPreflightBeforeAuth(RequestInterface $request, ResponseInterface $response): bool {
		$this->dropPreflight($request, $response);
		$this->server?->sapi->sendResponse($response);
		return false;
	}

	public static function addReadHeaders(ResponseInterface $response): void {
		$response->setHeader('Access-Control-Allow-Origin', '*');
		$response->setHeader('Access-Control-Expose-Headers', self::EXPOSE_HEADERS);
	}

	/** The preflight's answer (no body). Returns false: Sabre's own handling stops here. */
	public function preflight(RequestInterface $request, ResponseInterface $response): bool {
		self::addReadHeaders($response);
		$response->setHeader('Access-Control-Allow-Methods', implode(', ', [...self::READ_METHODS, 'OPTIONS']));
		$response->setHeader('Access-Control-Allow-Headers', self::ALLOW_HEADERS);
		$response->setHeader('Access-Control-Max-Age', '3600');
		$response->setHeader('Content-Length', '0');
		$response->setStatus(204);
		$response->setBody('');
		return false;
	}

	/** Nextcloud 31+: before authentication; the answer is sent here, as nothing else runs. */
	public function preflightBeforeAuth(RequestInterface $request, ResponseInterface $response): bool {
		$this->preflight($request, $response);
		$this->server?->sapi->sendResponse($response);
		return false;
	}
}
