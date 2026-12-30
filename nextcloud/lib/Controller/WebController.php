<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Controller;

use OCA\TrianguLair\AppInfo\Application;
use OCA\TrianguLair\Service\ContentPolicy;
use OCA\TrianguLair\Service\WebAssets;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\AnonRateLimit;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\DataDisplayResponse;
use OCP\AppFramework\Http\RedirectResponse;
use OCP\AppFramework\Http\Response;
use OCP\IRequest;

/**
 * The web app, public: `<webroot>/index.php/apps/triangulair/web/…`. Phones added from the app and
 * friends opening a shared link use it without a Nextcloud account; the page inside Nextcloud
 * shows it in a frame.
 *
 * - Every file goes through here, with the placeholder base path replaced (WebAssets), its
 *   content type, and the web app's Content Security Policy (ContentPolicy).
 * - Content-hashed bundles are cached for a year; index.html, sw.js and the manifest are checked
 *   every time, so an update of the app is seen at once.
 * - sw.js gets `Service-Worker-Allowed` for the web app's own path only: the service worker can
 *   never control another part of Nextcloud (Files, Notifications…).
 * - Any other path without a file is a route of the web app (/settings, /place/<id>…): index.html.
 * - The form without index.php (pretty URLs) is sent to the one with it: one base path per server.
 */
class WebController extends Controller {
	public function __construct(
		IRequest $request,
		private WebAssets $assets,
		private ContentPolicy $policy,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	private function canonical(string $path): ?RedirectResponse {
		$uri = $this->request->getRequestUri();
		if (str_contains($uri, '/index.php/apps/triangulair/web/')) {
			return null;
		}
		$query = parse_url($uri, PHP_URL_QUERY);
		return new RedirectResponse($this->assets->basePath() . '/' . $path . (is_string($query) && $query !== '' ? '?' . $query : ''));
	}

	private function send(string $data, string $type, bool $immutable, array $headers = []): DataDisplayResponse {
		$response = new DataDisplayResponse($data, Http::STATUS_OK, array_merge([
			'Content-Type' => $type,
			'X-Content-Type-Options' => 'nosniff',
		], $headers));
		if ($immutable) {
			$response->addHeader('Cache-Control', 'public, max-age=31536000, immutable');
		} else {
			$response->addHeader('Cache-Control', 'no-cache');
		}
		$response->setETag(sha1($data));
		$response->setContentSecurityPolicy($this->policy->policy());
		return $response;
	}

	private function notBuilt(): DataDisplayResponse {
		$r = new DataDisplayResponse('TrianguLair: the web app is missing from this copy of the app (build it with npm run build:nextcloud).', Http::STATUS_NOT_FOUND, ['Content-Type' => 'text/plain; charset=utf-8']);
		$r->setContentSecurityPolicy($this->policy->policy());
		return $r;
	}

	private function index(): Response {
		$file = $this->assets->find('index.html');
		if ($file === null) {
			return $this->notBuilt();
		}
		return $this->send($this->assets->read($file), 'text/html; charset=utf-8', false);
	}

	/**
	 * The manifest of an iPhone Home Screen app added from the "Add this phone" page: same app,
	 * started on that transfer (`<web>/pair?ref=…`), because a Home Screen app does not share its
	 * storage with Safari. The reference holds the transfer's slot, read address and one-time code;
	 * it expires after 15 minutes and approving still needs the number checked on both screens.
	 */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 30, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/web/pair.webmanifest')]
	public function pairManifest(string $ref = ''): Response {
		$file = $this->assets->find('manifest.webmanifest');
		if ($file === null) {
			return $this->notBuilt();
		}
		$manifest = json_decode($this->assets->read($file), true);
		if (!is_array($manifest)) {
			return $this->notBuilt();
		}
		if (preg_match('/^[A-Za-z0-9_.-]{1,1000}$/', $ref) === 1) {
			$manifest['start_url'] = $this->assets->basePath() . '/pair?ref=' . rawurlencode($ref);
		}
		$json = json_encode($manifest, JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
		$r = $this->send($json === false ? '{}' : $json, 'application/manifest+json', false);
		$r->addHeader('Cache-Control', 'no-store');
		$r->addHeader('Referrer-Policy', 'no-referrer');
		return $r;
	}

	/**
	 * The manifest of the Home Screen app added from an invitation opened in Safari: started on
	 * that invitation (`<web>/i?h=<id>&k=<key>`, apps/mobile/src/install/handoff.ts), because a
	 * Home Screen app does not share Safari's storage. Without a valid handoff: the usual manifest.
	 */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 30, period: 300)]
	#[FrontpageRoute(verb: 'GET', url: '/web/invite.webmanifest')]
	public function inviteManifest(string $h = '', string $k = ''): Response {
		$file = $this->assets->find('manifest.webmanifest');
		if ($file === null) {
			return $this->notBuilt();
		}
		$manifest = json_decode($this->assets->read($file), true);
		if (!is_array($manifest)) {
			return $this->notBuilt();
		}
		if (preg_match('/^[A-Za-z0-9]{32,64}$/', $h) === 1 && preg_match('/^[A-Za-z0-9_-]{43}$/', $k) === 1) {
			$manifest['start_url'] = $this->assets->basePath() . '/i?h=' . $h . '&k=' . $k;
		}
		$json = json_encode($manifest, JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
		$r = $this->send($json === false ? '{}' : $json, 'application/manifest+json', false);
		$r->addHeader('Cache-Control', 'no-store');
		$r->addHeader('Referrer-Policy', 'no-referrer');
		return $r;
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[FrontpageRoute(verb: 'GET', url: '/web/{path}', requirements: ['path' => '.*'], defaults: ['path' => ''])]
	public function file(string $path = ''): Response {
		$redirect = $this->canonical($path);
		if ($redirect !== null) {
			return $redirect;
		}
		// Whatever the order the routes were registered in.
		if ($path === 'pair.webmanifest') {
			return $this->pairManifest((string)$this->request->getParam('ref', ''));
		}
		if ($path === 'invite.webmanifest') {
			return $this->inviteManifest((string)$this->request->getParam('h', ''), (string)$this->request->getParam('k', ''));
		}
		if ($path === '' || $path === 'index.html') {
			return $this->index();
		}
		$file = $this->assets->find($path);
		if ($file === null) {
			// A route of the web app; a missing file (with an extension) is a plain 404.
			if (preg_match('/\.[A-Za-z0-9]{1,12}$/', basename($path)) === 1) {
				$r = new DataDisplayResponse('Not found', Http::STATUS_NOT_FOUND, ['Content-Type' => 'text/plain; charset=utf-8']);
				$r->setContentSecurityPolicy($this->policy->policy());
				return $r;
			}
			return $this->index();
		}
		$headers = [];
		if ($path === 'sw.js') {
			$headers['Service-Worker-Allowed'] = $this->assets->basePath() . '/';
		}
		return $this->send($this->assets->read($file), $this->assets->contentType($file), $this->assets->immutable($path), $headers);
	}
}
