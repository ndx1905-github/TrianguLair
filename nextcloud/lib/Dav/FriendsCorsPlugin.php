<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Dav;

use OCA\TrianguLair\Service\FolderService;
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
	public const ALLOW_HEADERS = 'Depth, Range, If-None-Match, If-Modified-Since, Content-Type, X-Requested-With';

	public const EXPOSE_HEADERS = 'ETag, OC-ETag, Content-Length, Content-Range, Content-Type, Last-Modified, Accept-Ranges, DAV';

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
		$wanted = strtoupper(trim((string)$request->getHeader('Access-Control-Request-Method')));
		return $request->getHeader('Origin') !== null && in_array($wanted, self::READ_METHODS, true);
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
