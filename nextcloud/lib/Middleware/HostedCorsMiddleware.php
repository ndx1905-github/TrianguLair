<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Middleware;

use OCA\TrianguLair\Controller\HostedController;
use OCP\AppFramework\Http\Response;
use OCP\AppFramework\Middleware;

/**
 * Every answer of a hosted guest's routes (lib/Controller/HostedController.php) is readable from
 * any origin, including the ones Nextcloud itself makes before the controller runs: a rate limit
 * (429), a brute force throttle, a maintenance or security refusal. Without it, a guest's app on
 * another origin (a self-hosted web app, a friend's) saw such an answer as a network failure
 * (« no answer », « Rien ne répond à cette adresse ») instead of its status. No credentials: the
 * routes never use the browser's session, only the guest's token.
 */
class HostedCorsMiddleware extends Middleware {
	public function afterController($controller, $methodName, Response $response): Response {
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
