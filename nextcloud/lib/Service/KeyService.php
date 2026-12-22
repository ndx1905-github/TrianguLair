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
use OCP\IGroupManager;
use OCP\Security\ICrypto;

/**
 * "Keys kept in Nextcloud" (docs/nextcloud-app.md, docs/SPEC.md threat model): TrianguLair opens
 * from any browser logged in to this Nextcloud, without pairing and without the 12 words.
 *
 * - The web app wraps the user's identity secret (master seed and vault key, the equivalent of the
 *   12 words) with a random 256-bit key K (XChaCha20-Poly1305, bound to the account and owner id)
 *   and sends the wrapped blob and K. The blob goes in this app's own table; K is stored there too,
 *   encrypted with this server's secret (ICrypto, `secret` in config.php). A copy of the database
 *   alone does not open the blob; the whole server (or a full backup with config.php) does: that is
 *   the trade-off the user accepts, and the app says so.
 * - Only the logged-in user reads, writes or deletes their own row (browser session with its CSRF
 *   token, or an app password): never a public route, never a hosted guest, never another user,
 *   administrators included (through these routes).
 * - On by default for administrators of this server (they hold the server anyway), off by default
 *   for other users, who opt in after the explanation. Turning it off deletes the row.
 * - The blob is opaque here: format and rotation numbers are kept to tell clients what it holds.
 */
class KeyService {
	public const TABLE = 'triangulair_keys';
	/** The blob's format versions this server accepts (the web app's src/ncKeys/blob.ts). */
	public const FORMATS = [1];
	public const MAX_BLOB = 8192;
	private const PREF_MODE = 'keys_mode';
	private const PREF_NOTICE = 'keys_notice_seen';

	public function __construct(
		private IDBConnection $db,
		private IConfig $config,
		private IGroupManager $groups,
		private ICrypto $crypto,
	) {
	}

	public function isAdmin(string $uid): bool {
		return $this->groups->isAdmin($uid);
	}

	/** The user's own choice: true (on), false (off), null (never chosen: the default applies). */
	public function mode(string $uid): ?bool {
		$v = $this->config->getUserValue($uid, Application::APP_ID, self::PREF_MODE, '');
		return $v === 'on' ? true : ($v === 'off' ? false : null);
	}

	/** On: the user's choice, else on for administrators and off for everyone else. */
	public function enabled(string $uid): bool {
		return $this->mode($uid) ?? $this->isAdmin($uid);
	}

	private function row(string $uid): ?array {
		$qb = $this->db->getQueryBuilder();
		$r = $qb->select('*')->from(self::TABLE)
			->where($qb->expr()->eq('uid', $qb->createNamedParameter($uid)))
			->setMaxResults(1)
			->executeQuery()->fetch();
		return is_array($r) ? $r : null;
	}

	/** What the app shows (no secret): the defaults, the choice, and what is stored. */
	public function status(string $uid): array {
		$r = $this->row($uid);
		return [
			'admin' => $this->isAdmin($uid),
			'mode' => $this->mode($uid),
			'enabled' => $this->enabled($uid),
			'noticeSeen' => $this->config->getUserValue($uid, Application::APP_ID, self::PREF_NOTICE, '') === '1',
			'stored' => $r !== null,
			'owner' => $r['owner'] ?? null,
			'format' => $r !== null ? (int)$r['format'] : null,
			'rotation' => $r !== null ? (int)$r['rotation'] : null,
			'updatedAt' => $r !== null ? (int)$r['updated_at'] : null,
		];
	}

	/** The wrapped blob and its key, for the user themself; null when none (or it is off). */
	public function get(string $uid): ?array {
		if (!$this->enabled($uid)) {
			return null;
		}
		$r = $this->row($uid);
		if ($r === null) {
			return null;
		}
		try {
			$key = $this->crypto->decrypt((string)$r['wrap_key']);
		} catch (\Throwable) {
			// The server's secret changed: the copy cannot be opened any more; the app deposits it again.
			return null;
		}
		return [
			'blob' => (string)$r['wrapped'],
			'key' => $key,
			'owner' => (string)$r['owner'],
			'format' => (int)$r['format'],
			'rotation' => (int)$r['rotation'],
			'updatedAt' => (int)$r['updated_at'],
		];
	}

	private static function b64url(string $s, int $min, int $max): bool {
		$n = strlen($s);
		return $n >= $min && $n <= $max && preg_match('/^[A-Za-z0-9_-]+$/', $s) === 1;
	}

	/** Stores (or replaces) the user's copy. Throws KeyException: `off` (409), `invalid` (400). */
	public function store(string $uid, string $blob, string $key, string $owner, int $format, int $rotation): array {
		if (!$this->enabled($uid)) {
			throw new KeyException('off', 409);
		}
		if (!in_array($format, self::FORMATS, true) || $rotation < 0 || $rotation > 1_000_000
			|| !self::b64url($blob, 64, self::MAX_BLOB)
			// K: 32 bytes in base64url without padding.
			|| !self::b64url($key, 43, 43)
			|| preg_match('/^ed25519:[A-Za-z0-9_-]{43}$/', $owner) !== 1) {
			throw new KeyException('invalid', 400);
		}
		$now = time();
		$sealedKey = $this->crypto->encrypt($key);
		$qb = $this->db->getQueryBuilder();
		if ($this->row($uid) !== null) {
			$qb->update(self::TABLE)
				->set('owner', $qb->createNamedParameter($owner))
				->set('format', $qb->createNamedParameter($format, IQueryBuilder::PARAM_INT))
				->set('rotation', $qb->createNamedParameter($rotation, IQueryBuilder::PARAM_INT))
				->set('wrapped', $qb->createNamedParameter($blob))
				->set('wrap_key', $qb->createNamedParameter($sealedKey))
				->set('updated_at', $qb->createNamedParameter($now, IQueryBuilder::PARAM_INT))
				->where($qb->expr()->eq('uid', $qb->createNamedParameter($uid)))
				->executeStatement();
		} else {
			$qb->insert(self::TABLE)->values([
				'uid' => $qb->createNamedParameter($uid),
				'owner' => $qb->createNamedParameter($owner),
				'format' => $qb->createNamedParameter($format, IQueryBuilder::PARAM_INT),
				'rotation' => $qb->createNamedParameter($rotation, IQueryBuilder::PARAM_INT),
				'wrapped' => $qb->createNamedParameter($blob),
				'wrap_key' => $qb->createNamedParameter($sealedKey),
				'created_at' => $qb->createNamedParameter($now, IQueryBuilder::PARAM_INT),
				'updated_at' => $qb->createNamedParameter($now, IQueryBuilder::PARAM_INT),
			])->executeStatement();
		}
		return $this->status($uid);
	}

	public function delete(string $uid): void {
		$qb = $this->db->getQueryBuilder();
		$qb->delete(self::TABLE)->where($qb->expr()->eq('uid', $qb->createNamedParameter($uid)))->executeStatement();
	}

	/** The user's choice. Off deletes the server copy at once. */
	public function setMode(string $uid, bool $on): void {
		$this->config->setUserValue($uid, Application::APP_ID, self::PREF_MODE, $on ? 'on' : 'off');
		if (!$on) {
			$this->delete($uid);
		}
	}

	public function setNoticeSeen(string $uid): void {
		$this->config->setUserValue($uid, Application::APP_ID, self::PREF_NOTICE, '1');
	}

	/** App removed: no key material is left behind. */
	public function deleteAll(): void {
		$this->db->getQueryBuilder()->delete(self::TABLE)->executeStatement();
	}
}
