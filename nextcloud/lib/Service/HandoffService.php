<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Service;

use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\IDBConnection;
use OCP\Security\ISecureRandom;

/**
 * An invitation carried from a Safari tab into the web app installed on the Home Screen (iOS gives
 * that app its own storage; apps/mobile/src/install/handoff.ts). The tab leaves sealed bytes (the
 * invitation link sealed with a key that stays in the installed app's start address); the server
 * keeps them under the SHA-256 of a random id for one hour, and gives them once.
 */
class HandoffService {
	public const TABLE = 'triangulair_handoff';
	public const TTL = 3600;
	/** Base64url of at most 2048 sealed bytes. */
	public const MAX_SEALED = 2732;
	/** Live handoffs at most (anti-flood); the oldest wait for their hour. */
	public const MAX_LIVE = 500;
	private const B64_RE = '/^[A-Za-z0-9_-]+$/';

	public function __construct(
		private IDBConnection $db,
		private ISecureRandom $random,
	) {
	}

	public static function validId(string $id): bool {
		return preg_match('/^[A-Za-z0-9]{32,64}$/', $id) === 1;
	}

	private function cleanup(): void {
		$qb = $this->db->getQueryBuilder();
		$qb->delete(self::TABLE)->where($qb->expr()->lte('expires_at', $qb->createNamedParameter(time(), IQueryBuilder::PARAM_INT)))->executeStatement();
	}

	private function live(): int {
		$qb = $this->db->getQueryBuilder();
		$qb->select($qb->func()->count('id', 'n'))->from(self::TABLE);
		$row = $qb->executeQuery()->fetch();
		return is_array($row) ? (int)$row['n'] : 0;
	}

	/** Keeps the sealed bytes: the new id. Throws HostingException (`invalid` 400, `full` 507). */
	public function create(string $sealed): array {
		$this->cleanup();
		if (strlen($sealed) < 40 || strlen($sealed) > self::MAX_SEALED || preg_match(self::B64_RE, $sealed) !== 1) {
			throw new HostingException('invalid', 400);
		}
		if ($this->live() >= self::MAX_LIVE) {
			throw new HostingException('full', 507);
		}
		$id = $this->random->generate(40, ISecureRandom::CHAR_ALPHANUMERIC);
		$expires = time() + self::TTL;
		$qb = $this->db->getQueryBuilder();
		$qb->insert(self::TABLE)->values([
			'id_hash' => $qb->createNamedParameter(HostingService::hash($id)),
			'sealed' => $qb->createNamedParameter($sealed),
			'expires_at' => $qb->createNamedParameter($expires, IQueryBuilder::PARAM_INT),
		])->executeStatement();
		return ['id' => $id, 'expiresAt' => $expires];
	}

	/** The sealed bytes, once (deleted as they are given), or null. */
	public function take(string $id): ?string {
		if (!self::validId($id)) {
			return null;
		}
		$hash = HostingService::hash($id);
		$qb = $this->db->getQueryBuilder();
		$row = $qb->select('id', 'sealed', 'expires_at')->from(self::TABLE)
			->where($qb->expr()->eq('id_hash', $qb->createNamedParameter($hash)))
			->executeQuery()->fetch();
		if (!is_array($row)) {
			return null;
		}
		$qb = $this->db->getQueryBuilder();
		$deleted = $qb->delete(self::TABLE)->where($qb->expr()->eq('id', $qb->createNamedParameter((int)$row['id'], IQueryBuilder::PARAM_INT)))->executeStatement();
		if ($deleted !== 1 || (int)$row['expires_at'] <= time()) {
			return null;
		}
		return (string)$row['sealed'];
	}

	public function deleteAll(): void {
		$this->db->getQueryBuilder()->delete(self::TABLE)->executeStatement();
	}
}
