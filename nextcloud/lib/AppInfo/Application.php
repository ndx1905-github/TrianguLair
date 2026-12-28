<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\AppInfo;

use OCA\TrianguLair\Listener\LoginFailedCorsListener;
use OCA\TrianguLair\Listener\SabreListener;
use OCA\TrianguLair\Middleware\HostedCorsMiddleware;
use OCA\TrianguLair\Listener\UserDeletedListener;
use OCA\TrianguLair\Notification\Notifier;
use OCP\AppFramework\App;
use OCP\AppFramework\Bootstrap\IBootContext;
use OCP\AppFramework\Bootstrap\IBootstrap;
use OCP\AppFramework\Bootstrap\IRegistrationContext;
use OCP\Authentication\Events\AnyLoginFailedEvent;
use OCP\BeforeSabrePubliclyLoadedEvent;
use OCP\SabrePluginEvent;
use OCP\User\Events\UserDeletedEvent;

class Application extends App implements IBootstrap {
	public const APP_ID = 'triangulair';

	/** Default folder of the user's files where the app keeps its (encrypted) files. */
	public const DEFAULT_FOLDER = 'TrianguLair';

	public function __construct(array $urlParams = []) {
		parent::__construct(self::APP_ID, $urlParams);
	}

	public function register(IRegistrationContext $context): void {
		// Controllers, services and settings are found by autowiring and appinfo/info.xml.
		// CORS for friends reading a TrianguLair folder's public link (lib/Dav/FriendsCorsPlugin.php).
		$context->registerEventListener(BeforeSabrePubliclyLoadedEvent::class, SabreListener::class);
		$context->registerEventListener(SabrePluginEvent::class, SabreListener::class);
		// "Keys kept in Nextcloud": a deleted account's key copy goes with it.
		$context->registerEventListener(UserDeletedEvent::class, UserDeletedListener::class);
		// « New content to moderate in TrianguLair » (lib/Service/ModerationNotifier.php).
		$context->registerNotifierService(Notifier::class);
		// A hosted guest's routes answer every origin, Nextcloud's own refusals (429…) included.
		$context->registerMiddleware(HostedCorsMiddleware::class);
		// The same for "my server"'s translation when Nextcloud refuses the app password itself (before any app runs).
		$context->registerEventListener(AnyLoginFailedEvent::class, LoginFailedCorsListener::class);
	}

	public function boot(IBootContext $context): void {
	}
}
