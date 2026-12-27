<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Service;

use OCA\TrianguLair\AppInfo\Application;
use OCP\IConfig;
use OCP\Notification\IManager;
use Psr\Log\LoggerInterface;

/**
 * « New content to moderate » (docs/nextcloud-app.md, "Notifications"): a Nextcloud notification
 * for the owner when something lands that only their app can open.
 *
 * - Kinds: `drop` (a file accepted in one of their TrianguLair inboxes, `inbox/<id>/`: a
 *   suggestion without an account on a community map, a suggestion through a personal link, a
 *   friend's answer to an invitation; the server cannot tell them apart, the folders look the
 *   same) and `request` (an account request, for the administrator who registered the requests key).
 * - Coalesced: at most one live notification per user and kind; its count (user preference
 *   `notify_<kind>_count`) is read when it is shown (lib/Notification/Notifier.php). A new
 *   notification (an alert on the user's phones and desktop clients) at most every
 *   MIN_INTERVAL seconds; in between, only the count grows.
 * - Cleared (`clear`) when the user's app opens its « To handle » screen (`DELETE api/v1/notify`),
 *   and for `request` when no request is pending any more.
 * - Each new notification also goes to the user's installed web app by Web Push, if they turned it
 *   on (WebPush), without any payload.
 * - « Du nouveau chez un ami » (`ping`): a friend's app uploaded a ping to one of the user's ping
 *   drops (one per friend, labelled `triangulair-ping`, named by a random id: the server does not
 *   know who the friend is). At most one alert per drop every PING_INTERVAL seconds; one live
 *   notification per user, cleared when the app opens (`DELETE api/v1/notify/ping`).
 */
class ModerationNotifier {
	public const SUBJECT = 'moderate';
	public const KIND_DROP = 'drop';
	public const KIND_REQUEST = 'request';
	public const KINDS = [self::KIND_DROP, self::KIND_REQUEST];
	public const MIN_INTERVAL = 600;
	public const SUBJECT_NEWS = 'news';
	public const KIND_PING = 'ping';
	public const PING_INTERVAL = 10800;

	public function __construct(
		private IManager $manager,
		private IConfig $config,
		private WebPush $push,
		private LoggerInterface $logger,
	) {
	}

	public function count(string $uid, string $kind): int {
		return (int)$this->config->getUserValue($uid, Application::APP_ID, 'notify_' . $kind . '_count', '0');
	}

	private function notification(string $uid, string $kind): \OCP\Notification\INotification {
		return $this->manager->createNotification()
			->setApp(Application::APP_ID)
			->setUser($uid)
			->setObject('moderation', $kind)
			->setSubject(self::SUBJECT);
	}

	/** Something arrived for `$uid`. Never throws: an upload or a request never fails because of it. */
	public function notify(string $uid, string $kind, ?int $now = null): void {
		if ($uid === '' || !in_array($kind, self::KINDS, true)) {
			return;
		}
		$now ??= time();
		try {
			$this->config->setUserValue($uid, Application::APP_ID, 'notify_' . $kind . '_count', (string)min(999, $this->count($uid, $kind) + 1));
			$last = (int)$this->config->getUserValue($uid, Application::APP_ID, 'notify_' . $kind . '_at', '0');
			if ($last > 0 && $now - $last < self::MIN_INTERVAL) {
				return;
			}
			$this->config->setUserValue($uid, Application::APP_ID, 'notify_' . $kind . '_at', (string)$now);
			$n = $this->notification($uid, $kind);
			// One live notification: the previous one goes, the new one alerts again.
			$this->manager->markProcessed($n);
			$this->manager->notify($n->setDateTime(new \DateTime('@' . $now)));
			$this->push->send($uid);
		} catch (\Throwable $e) {
			$this->logger->warning('TrianguLair: could not notify', ['exception' => $e]);
		}
	}

	private function news(string $uid): \OCP\Notification\INotification {
		return $this->manager->createNotification()
			->setApp(Application::APP_ID)
			->setUser($uid)
			->setObject('news', self::KIND_PING)
			->setSubject(self::SUBJECT_NEWS);
	}

	/** A friend's ping arrived in the drop `$token`. Never throws. */
	public function ping(string $uid, string $token, ?int $now = null): void {
		if ($uid === '' || $token === '') {
			return;
		}
		$now ??= time();
		try {
			// Per drop (a hash of its token: a user value name is short), never the friend.
			$key = 'ping_at_' . substr(hash('sha256', $token), 0, 16);
			$last = (int)$this->config->getUserValue($uid, Application::APP_ID, $key, '0');
			if ($last > 0 && $now - $last < self::PING_INTERVAL) {
				return;
			}
			$this->config->setUserValue($uid, Application::APP_ID, $key, (string)$now);
			$n = $this->news($uid);
			$this->manager->markProcessed($n);
			$this->manager->notify($n->setDateTime(new \DateTime('@' . $now)));
			$this->push->send($uid);
		} catch (\Throwable $e) {
			$this->logger->warning('TrianguLair: could not notify', ['exception' => $e]);
		}
	}

	/** The app was opened: « Du nouveau chez un ami » goes (the per-drop intervals stay). */
	public function clearPing(string $uid): void {
		try {
			$this->manager->markProcessed($this->news($uid));
		} catch (\Throwable $e) {
			$this->logger->warning('TrianguLair: could not clear a notification', ['exception' => $e]);
		}
	}

	/** The user has seen (or handled) it: the notification goes, the count restarts. */
	public function clear(string $uid, ?string $kind = null): void {
		foreach ($kind === null ? self::KINDS : [$kind] as $k) {
			// Always: a notification left without its count (or shown by another server of a cluster) goes too.
			$this->config->deleteUserValue($uid, Application::APP_ID, 'notify_' . $k . '_count');
			$this->config->deleteUserValue($uid, Application::APP_ID, 'notify_' . $k . '_at');
			try {
				$this->manager->markProcessed($this->notification($uid, $k));
			} catch (\Throwable $e) {
				$this->logger->warning('TrianguLair: could not clear a notification', ['exception' => $e]);
			}
		}
	}
}
