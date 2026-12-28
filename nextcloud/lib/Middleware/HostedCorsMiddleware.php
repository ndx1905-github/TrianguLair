<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Middleware;

use OCA\TrianguLair\Controller\HostedController;
use OCA\TrianguLair\Controller\TranslateController;
use OCP\AppFramework\Http\Response;
use OCP\AppFramework\Middleware;

/**
 * Every answer of a hosted guest's routes (lib/Controller/HostedController.php) is readable from
 * any origin, including the ones Nextcloud itself makes before the controller runs: a rate limit
 * (429), a brute force throttle, a maintenance or security refusal. Without it, a guest's app on
 * another origin (a self-hosted web app, a friend's) saw such an answer as a network failure
 * (« no answer », « Rien ne répond à cette adresse ») instead of its status. No credentials: the
 * routes never use the browser's session, only the guest's token.
 *
 * The same for the translation routes an app on another origin calls (TranslateController::CROSS_ORIGIN:
 * the friends' route with a token, and "my server" with an app password, Basic, no cookies): a
 * wrong app password is Nextcloud's own 401 (not logged in, before the route runs), its rate limit
 * a 429; without the header the app saw « Mon Nextcloud est injoignable » instead of the refusal.
 */
class HostedCorsMiddleware extends Middleware {
	public function afterController($controller, $methodName, Response $response): Response {
		if ($controller instanceof TranslateController && in_array($methodName, TranslateController::CROSS_ORIGIN, true)) {
			if (!isset($response->getHeaders()['Access-Control-Allow-Origin'])) {
				$response->addHeader('Access-Control-Allow-Origin', '*');
			}
			return $response;
		}
		if ($controller instanceof HostedController) {
			$headers = $response->getHeaders();
			if (!isset($headers['Access-Control-Allow-Origin'])) {
				$response->addHeader('Access-Control-Allow-Origin', '*');
			}
			if (!isset($headers['Access-Control-Expose-Headers'])) {
				$response->addHeader('Access-Control-Expose-Headers', HostedController::EXPOSE);
			}
		}
		return $response;
	}
}
