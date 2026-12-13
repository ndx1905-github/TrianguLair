<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Controller;

use OCA\TrianguLair\AppInfo\Application;
use OCA\TrianguLair\Service\WebAssets;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\ContentSecurityPolicy;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\IRequest;
use OCP\Util;

/**
 * The app's entry in the Nextcloud menu: a Nextcloud page (its header, navigation and theme) that
 * shows the web app, from this server's public route, in a frame filling the page below the header.
 */
class PageController extends Controller {
	public function __construct(
		IRequest $request,
		private WebAssets $assets,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	#[NoAdminRequired]
	#[NoCSRFRequired]
	#[FrontpageRoute(verb: 'GET', url: '/')]
	public function index(): TemplateResponse {
		Util::addStyle(Application::APP_ID, 'main');
		$response = new TemplateResponse(Application::APP_ID, 'main', [
			'src' => $this->assets->basePath() . '/',
			'built' => $this->assets->built(),
		]);
		$csp = new ContentSecurityPolicy();
		$csp->addAllowedFrameDomain("'self'");
		$response->setContentSecurityPolicy($csp);
		return $response;
	}
}
