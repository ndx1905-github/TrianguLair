<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Service;

use OCA\TrianguLair\AppInfo\Application;
use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\IConfig;
use OCP\IDBConnection;
use OCP\Security\ISecureRandom;

/**
 * Account requests ("Ask for an account on this server", docs/nextcloud-app.md): a visitor of a
 * public page served by this Nextcloud, with no account, asks for a hosted space.
 *
 * - An administrator's app registers a **requests key** (X25519 public key, base64url; its secret
 *   stays on that administrator's device). Requests are open only while hosting is enabled and a key
 *   is registered.
 * - A request is sealed in the visitor's browser to that key (packages/sync account-requests.ts):
 *   this server stores the sealed bytes only (it cannot read the pseudonym or the message), with a
 *   random public id and the SHA-256 of a polling secret given once to the visitor.
 * - The administrator accepts by creating an ordinary hosted invitation and storing its token sealed
 *   to the visitor's ephemeral key (which only the sealed request names), or refuses. The visitor's
 *   page polls with its secret and gets the sealed answer.
 * - The administrator who registered the key gets a Nextcloud notification « New content to
 *   moderate » for new requests (ModerationNotifier), cleared once none is pending.
 * - Limits: at most MAX_PENDING pending requests (then "full"), a size cap, the controllers' rate
 *   limits; requests and answers are deleted after KEEP_DAYS.
 */
class AccountRequestService {
	public const TABLE = 'triangulair_requests';
	public const MAX_PENDING = 50;
	public const MAX_SEALED = 1600;
	public const MAX_ANSWER = 700;
	public const KEEP_DAYS = 14;
	private const KEY_RE = '/^[A-Za-z0-9_-]{43}$/';
	private const B64_RE = '/^[A-Za-z0-9_-]+$/';

	public function __construct(
		private IDBConnection $db,
		private IConfig $config,
		private ISecureRandom $random,
		private HostingService $hosting,
		private ModerationNotifier $notifier,
	) {
	}

	public function key(): ?string {
		$k = $this->config->getAppValue(Application::APP_ID, 'hosting_requests_key', '');
		return preg_match(self::KEY_RE, $k) === 1 ? $k : null;
	}

	/** `$uid`: the administrator registering it, who holds its secret (notified of new requests). */
	public function setKey(?string $key, ?string $uid = null): void {
		if ($key === null || $key === '') {
			$this->config->deleteAppValue(Application::APP_ID, 'hosting_requests_key');
			$this->config->deleteAppValue(Application::APP_ID, 'hosting_requests_uid');
			return;
		}
		if (preg_match(self::KEY_RE, $key) !== 1) {
			throw new HostingException('badKey', 400);
		}
		$this->config->setAppValue(Application::APP_ID, 'hosting_requests_key', $key);
		if ($uid !== null) {
			$this->config->setAppValue(Application::APP_ID, 'hosting_requests_uid', $uid);
		}
	}

	/** The administrator who registered the requests key (null for a key registered by an older version of the app). */
	public function keyHolder(): ?string {
		$uid = $this->config->getAppValue(Application::APP_ID, 'hosting_requests_uid', '');
		return $uid !== '' ? $uid : null;
	}

	/**
	 * An administrator opened the requests: their notification goes. A key registered by an older
	 * version of the app has no holder recorded: the first administrator to open them becomes it.
	 */
	public function seenBy(string $uid): void {
		if ($this->key() !== null && $this->keyHolder() === null) {
			$this->config->setAppValue(Application::APP_ID, 'hosting_requests_uid', $uid);
		}
		$this->notifier->clear($uid, ModerationNotifier::KIND_REQUEST);
	}

	/** Their « New content to moderate » notification goes once no request is pending. */
	private function clearIfNonePending(): void {
		$uid = $this->keyHolder();
		if ($uid !== null && $this->pending() === 0) {
			$this->notifier->clear($uid, ModerationNotifier::KIND_REQUEST);
		}
	}

	private function pending(): int {
		$qb = $this->db->getQueryBuilder();
		$n = $qb->select($qb->func()->count('*'))->from(self::TABLE)
			->where($qb->expr()->eq('status', $qb->createNamedParameter('pending')))
			->executeQuery()->fetchOne();
		return (int)$n;
	}

	/** Whether visitors may ask (hosting on, a key registered, room left), and the key to seal to. */
	public function openInfo(): array {
		$key = $this->hosting->enabled() ? $this->key() : null;
		return ['open' => $key !== null && $this->pending() < self::MAX_PENDING, 'key' => $key];
	}

	private function cleanup(): void {
		$qb = $this->db->getQueryBuilder();
		$qb->delete(self::TABLE)
			->where($qb->expr()->lt('created_at', $qb->createNamedParameter(time() - self::KEEP_DAYS * 86400, IQueryBuilder::PARAM_INT)))
			->executeStatement();
	}

	/** @return array{id: string, poll: string} */
	public function create(string $sealed): array {
		$this->cleanup();
		$key = $this->hosting->enabled() ? $this->key() : null;
		if ($key === null) {
			throw new HostingException('closed', 403);
		}
		if (strlen($sealed) < 80 || strlen($sealed) > self::MAX_SEALED || preg_match(self::B64_RE, $sealed) !== 1) {
			throw new HostingException('invalid', 400);
		}
		if ($this->pending() >= self::MAX_PENDING) {
			throw new HostingException('full', 507);
		}
		$id = $this->random->generate(24, ISecureRandom::CHAR_LOWER . ISecureRandom::CHAR_DIGITS);
		$poll = $this->random->generate(43, ISecureRandom::CHAR_ALPHANUMERIC);
		$now = time();
		$qb = $this->db->getQueryBuilder();
		$qb->insert(self::TABLE)->values([
			'req_id' => $qb->createNamedParameter($id),
			'poll_hash' => $qb->createNamedParameter(HostingService::hash($poll)),
			'sealed_to' => $qb->createNamedParameter($key),
			'sealed' => $qb->createNamedParameter($sealed),
			'status' => $qb->createNamedParameter('pending'),
			'answer' => $qb->createNamedParameter(null),
			'created_at' => $qb->createNamedParameter($now, IQueryBuilder::PARAM_INT),
		])->executeStatement();
		$holder = $this->keyHolder();
		if ($holder !== null) {
			$this->notifier->notify($holder, ModerationNotifier::KIND_REQUEST, $now);
		}
		return ['id' => $id, 'poll' => $poll];
	}

	private function row(string $id): ?array {
		if (preg_match('/^[a-z0-9]{24}$/', $id) !== 1) {
			return null;
		}
		$qb = $this->db->getQueryBuilder();
		$row = $qb->select('*')->from(self::TABLE)
			->where($qb->expr()->eq('req_id', $qb->createNamedParameter($id)))
			->executeQuery()->fetch();
		return is_array($row) ? $row : null;
	}

	/** The visitor's poll: null when the id or the secret is wrong. */
	public function status(string $id, string $poll): ?array {
		$row = $this->row($id);
		if ($row === null || !HostingService::validToken($poll) || !hash_equals((string)$row['poll_hash'], HostingService::hash($poll))) {
			return null;
		}
		return ['status' => (string)$row['status'], 'answer' => $row['status'] === 'answered' ? (string)$row['answer'] : null];
	}

	/** The visitor withdraws (or is done with) their request: it goes. */
	public function forget(string $id, string $poll): bool {
		if ($this->status($id, $poll) === null) {
			return false;
		}
		$qb = $this->db->getQueryBuilder();
		$qb->delete(self::TABLE)->where($qb->expr()->eq('req_id', $qb->createNamedParameter($id)))->executeStatement();
		return true;
	}

	/** Pending requests, oldest first (administrators). */
	public function list(): array {
		$this->cleanup();
		$qb = $this->db->getQueryBuilder();
		$rows = $qb->select('req_id', 'sealed_to', 'sealed', 'created_at')->from(self::TABLE)
			->where($qb->expr()->eq('status', $qb->createNamedParameter('pending')))
			->orderBy('created_at', 'ASC')
			->setMaxResults(self::MAX_PENDING)
			->executeQuery()->fetchAll();
		return array_map(fn (array $r) => ['id' => $r['req_id'], 'key' => $r['sealed_to'], 'sealed' => $r['sealed'], 'createdAt' => (int)$r['created_at']], $rows);
	}

	/** Accepted: the invitation's token sealed to the visitor's ephemeral key (made by the administrator's app). */
	public function answer(string $id, string $answer): void {
		$row = $this->row($id);
		if ($row === null || $row['status'] !== 'pending') {
			throw new HostingException('notFound', 404);
		}
		if (strlen($answer) < 80 || strlen($answer) > self::MAX_ANSWER || preg_match(self::B64_RE, $answer) !== 1) {
			throw new HostingException('invalid', 400);
		}
		$qb = $this->db->getQueryBuilder();
		$qb->update(self::TABLE)
			->set('status', $qb->createNamedParameter('answered'))
			->set('answer', $qb->createNamedParameter($answer))
			->set('sealed', $qb->createNamedParameter(''))
			->where($qb->expr()->eq('req_id', $qb->createNamedParameter($id)))
			->executeStatement();
		$this->clearIfNonePending();
	}

	/** Refused: the request's content goes; the visitor's poll says "refused". */
	public function refuse(string $id): void {
		$row = $this->row($id);
		if ($row === null || $row['status'] !== 'pending') {
			throw new HostingException('notFound', 404);
		}
		$qb = $this->db->getQueryBuilder();
		$qb->update(self::TABLE)
			->set('status', $qb->createNamedParameter('refused'))
			->set('sealed', $qb->createNamedParameter(''))
			->where($qb->expr()->eq('req_id', $qb->createNamedParameter($id)))
			->executeStatement();
		$this->clearIfNonePending();
	}

	public function deleteAll(): void {
		$this->db->getQueryBuilder()->delete(self::TABLE)->executeStatement();
		$this->config->deleteAppValue(Application::APP_ID, 'hosting_requests_key');
	}
}
