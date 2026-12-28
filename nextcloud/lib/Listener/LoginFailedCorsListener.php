<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Listener;

use OCP\Authentication\Events\AnyLoginFailedEvent;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\IRequest;

/**
 * A wrong (or revoked) app password on "my server"'s translation route, from the web app on
 * another origin: Nextcloud refuses the Basic login itself, before any app or middleware runs
 * (index.php answers 401 `{"message": …}` and stops), so HostedCorsMiddleware cannot add its header
 * and the browser reported a network error (« Mon Nextcloud est injoignable ») instead of 401.
 * Nextcloud tells apps about the failure first (AnyLoginFailedEvent, Nextcloud 26 and later, its
 * listeners are registered for every request): on the cross-origin translation routes only, the
 * answer gets `Access-Control-Allow-Origin: *` (no credentials), also when the brute force
 * protection then refuses it (429).
 */
class LoginFailedCorsListener implements IEventListener {
	public function __construct(
		private IRequest $request,
	) {
	}

	/** The translation routes an app on another origin calls with an app password (TranslateController::CROSS_ORIGIN). */
	public static function crossOrigin(string $path): bool {
		return preg_match('#^/apps/triangulair/(?:translate|api/v1/translate/mine)/?$#', $path) === 1;
	}

	public function handle(Event $event): void {
		if (!($event instanceof AnyLoginFailedEvent) || PHP_SAPI === 'cli' || headers_sent()) {
			return;
		}
		try {
			$path = $this->request->getPathInfo();
		} catch (\Throwable) {
			return;
		}
		if (is_string($path) && self::crossOrigin($path)) {
			header('Access-Control-Allow-Origin: *');
		}
	}
}
