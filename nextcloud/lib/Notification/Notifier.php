<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Notification;

use OCA\TrianguLair\AppInfo\Application;
use OCA\TrianguLair\Service\ModerationNotifier;
use OCP\IURLGenerator;
use OCP\L10N\IFactory;
use OCP\Notification\INotification;
use OCP\Notification\INotifier;

/**
 * Renders the app's only notification, « New content to moderate in TrianguLair »
 * (lib/Service/ModerationNotifier.php). It says no more than the server knows: the kind (a file
 * dropped in one of the user's TrianguLair inboxes, or an account request) and how many arrived
 * since the user last opened the app's « To handle » screen, read when the notification is shown
 * (so a live notification's count follows new arrivals without alerting again).
 */
class Notifier implements INotifier {
	public function __construct(
		private IFactory $l10nFactory,
		private IURLGenerator $url,
		private ModerationNotifier $moderation,
	) {
	}

	public function getID(): string {
		return Application::APP_ID;
	}

	public function getName(): string {
		return 'TrianguLair';
	}

	public function prepare(INotification $notification, string $languageCode): INotification {
		$kind = $notification->getObjectId();
		if ($notification->getApp() === Application::APP_ID && $notification->getSubject() === ModerationNotifier::SUBJECT_NEWS && $kind === ModerationNotifier::KIND_PING) {
			// A friend's news: the server knows no more (who, what); the app shows What's new.
			$l = $this->l10nFactory->get(Application::APP_ID, $languageCode);
			$notification->setParsedSubject($l->t('Something new from a friend in TrianguLair'));
			$notification->setParsedMessage($l->t('Open TrianguLair to see what is new.'));
			$notification->setIcon($this->url->getAbsoluteURL($this->url->imagePath(Application::APP_ID, 'app-dark.svg')));
			$notification->setLink($this->url->getAbsoluteURL('/index.php/apps/' . Application::APP_ID . '/web/whatsnew'));
			return $notification;
		}
		if ($notification->getApp() !== Application::APP_ID || $notification->getSubject() !== ModerationNotifier::SUBJECT
			|| !in_array($kind, ModerationNotifier::KINDS, true)) {
			// Nextcloud 30 and later: UnknownNotificationException (an InvalidArgumentException).
			$unknown = '\\OCP\\Notification\\UnknownNotificationException';
			throw class_exists($unknown) ? new $unknown() : new \InvalidArgumentException();
		}
		$l = $this->l10nFactory->get(Application::APP_ID, $languageCode);
		$count = max(1, $this->moderation->count($notification->getUser(), $kind));
		$notification->setParsedSubject($l->t('New content to moderate in TrianguLair'));
		$notification->setParsedMessage($kind === ModerationNotifier::KIND_REQUEST
			? $l->t('Account requests waiting: %s', [(string)$count])
			: $l->t('Suggestions or answers waiting: %s', [(string)$count]));
		$notification->setIcon($this->url->getAbsoluteURL($this->url->imagePath(Application::APP_ID, 'app-dark.svg')));
		$notification->setLink($this->url->getAbsoluteURL('/index.php/apps/' . Application::APP_ID . '/web/'
			. ($kind === ModerationNotifier::KIND_REQUEST ? 'hosting' : 'whatsnew')));
		return $notification;
	}
}
