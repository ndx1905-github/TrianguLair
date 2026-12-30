<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Service;

use OCA\TrianguLair\AppInfo\Application;
use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\Files\File;
use OCP\Files\Folder;
use OCP\Files\IRootFolder;
use OCP\Files\NotFoundException;
use OCP\IConfig;
use OCP\IDBConnection;
use OCP\IUserManager;
use OCP\Lock\ILockingProvider;
use OCP\Lock\LockedException;
use OCP\Security\ISecureRandom;

/**
 * Hosted guests ("Invite someone on my server", docs/nextcloud-app.md): a Nextcloud user (the
 * owner) invites someone who has no storage; the guest gets a TrianguLair storage in the owner's
 * files, without a Nextcloud account and without ever seeing Nextcloud.
 *
 * - An invitation: a random token (shown once, in the link), single use, with an expiry and an
 *   optional label. Only its SHA-256 hash is stored.
 * - A guest: a public id (in the addresses) and a secret token (sent by the guest's app in
 *   `X-TrianguLair-Token`), stored hashed too. Their files are in the owner's files, in
 *   `.triangulair-guests/<guestId>/`: outside the owner's own TrianguLair folder, so the owner's app
 *   never counts, moves nor publishes them, and they count in the owner's Nextcloud quota.
 * - Files are end-to-end encrypted by the guest's app: the owner (and this server) only see their
 *   names and sizes.
 * - Each guest has a quota; recognisable photos and media (content type, file signature, file name)
 *   and files above a size cap are refused. Encrypted photos cannot be told apart from other
 *   encrypted files: the guest's app keeps its photos on the device (src/hosted in the web app).
 * - Hosted friend invitations: a friend invitation made by an app whose storage is here (a user of
 *   this server, or a hosted guest) carries one of these invitations, sealed in the inviter's
 *   storage. A guest may mint them only while they have "invitations with storage" credits
 *   (`credits`, -1 = unlimited, default `hosting_default_credits`); each redeemed one consumes a
 *   credit of the guest who minted it, atomically, when it is redeemed (`accept`), so a guest never
 *   hosts more people than the host allowed. `parent_guest` keeps who invited whom (the host's tree).
 */
class HostingService {
	/** Where guests' files were before the folder layout (lib/Service/LayoutService.php moves them). */
	public const GUESTS_FOLDER = LayoutService::LEGACY_GUESTS;
	public const INVITES = 'triangulair_invites';
	public const GUESTS = 'triangulair_guests';
	public const DEFAULT_QUOTA_MB = 100;
	public const DEFAULT_MAX_QUOTA_MB = 1024;
	public const DEFAULT_MAX_FILE_MB = 32;
	public const DEFAULT_INVITE_DAYS = 7;
	public const DEFAULT_CREDITS = 3;
	public const MAX_CREDITS = 1000;
	/** Credits value of a guest who may invite without limit. */
	public const UNLIMITED = -1;
	public const MAX_INVITE_DAYS = 30;
	private const TOUCH_EVERY = 300;
	/** How long a write waits for the guest's lock (another write of theirs) before a 503 `busy`. */
	private const LOCK_WAIT_S = 20;

	/** File names of media the storage never takes (the guest's app uploads none). */
	private const MEDIA_EXTENSIONS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'heic', 'heif', 'bmp', 'tif', 'tiff', 'svg', 'mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'mp3', 'm4a', 'aac', 'ogg', 'opus', 'wav', 'flac'];

	public function __construct(
		private IDBConnection $db,
		private IConfig $config,
		private IRootFolder $rootFolder,
		private IUserManager $userManager,
		private ISecureRandom $random,
		private ILockingProvider $locks,
		private LayoutService $layout,
	) {
	}

	// ---------------------------------------------------------------- settings

	public function enabled(): bool {
		return $this->config->getAppValue(Application::APP_ID, 'hosting_enabled', 'no') === 'yes';
	}

	private function mb(string $key, int $default): int {
		$v = (int)$this->config->getAppValue(Application::APP_ID, $key, (string)$default);
		return $v > 0 ? $v : $default;
	}

	public function defaultQuota(): int {
		return min($this->mb('hosting_default_quota_mb', self::DEFAULT_QUOTA_MB), $this->mb('hosting_max_quota_mb', self::DEFAULT_MAX_QUOTA_MB)) * 1024 * 1024;
	}

	public function maxQuota(): int {
		return $this->mb('hosting_max_quota_mb', self::DEFAULT_MAX_QUOTA_MB) * 1024 * 1024;
	}

	public function maxFileBytes(): int {
		return $this->mb('hosting_max_file_mb', self::DEFAULT_MAX_FILE_MB) * 1024 * 1024;
	}

	/** Credits a new guest gets (-1: unlimited, 0: none). */
	public function defaultCredits(): int {
		$v = $this->config->getAppValue(Application::APP_ID, 'hosting_default_credits', (string)self::DEFAULT_CREDITS);
		return self::clampCredits(is_numeric($v) ? (int)$v : self::DEFAULT_CREDITS);
	}

	public static function clampCredits(int $c): int {
		return $c < 0 ? self::UNLIMITED : min($c, self::MAX_CREDITS);
	}

	/** @return array{enabled: bool, defaultQuota: int, maxQuota: int, maxFile: int, defaultCredits: int, deleteOnUninstall: bool} */
	public function settings(): array {
		return [
			'enabled' => $this->enabled(),
			'defaultCredits' => $this->defaultCredits(),
			'defaultQuota' => $this->defaultQuota(),
			'maxQuota' => $this->maxQuota(),
			'maxFile' => $this->maxFileBytes(),
			'deleteOnUninstall' => $this->config->getAppValue(Application::APP_ID, 'hosting_delete_on_uninstall', 'no') === 'yes',
		];
	}

	public function saveSettings(?bool $enabled, ?int $defaultQuotaMb, ?int $maxQuotaMb, ?bool $deleteOnUninstall, ?int $defaultCredits = null): void {
		if ($defaultCredits !== null) {
			$this->config->setAppValue(Application::APP_ID, 'hosting_default_credits', (string)self::clampCredits($defaultCredits));
		}
		if ($enabled !== null) {
			$this->config->setAppValue(Application::APP_ID, 'hosting_enabled', $enabled ? 'yes' : 'no');
		}
		if ($maxQuotaMb !== null) {
			$this->config->setAppValue(Application::APP_ID, 'hosting_max_quota_mb', (string)max(1, min($maxQuotaMb, 1024 * 1024)));
		}
		if ($defaultQuotaMb !== null) {
			$this->config->setAppValue(Application::APP_ID, 'hosting_default_quota_mb', (string)max(1, min($defaultQuotaMb, 1024 * 1024)));
		}
		if ($deleteOnUninstall !== null) {
			$this->config->setAppValue(Application::APP_ID, 'hosting_delete_on_uninstall', $deleteOnUninstall ? 'yes' : 'no');
		}
	}

	// ---------------------------------------------------------------- tokens

	public static function hash(string $token): string {
		return hash('sha256', $token);
	}

	private function token(): string {
		return $this->random->generate(43, ISecureRandom::CHAR_ALPHANUMERIC);
	}

	public static function validToken(string $token): bool {
		return preg_match('/^[A-Za-z0-9]{32,64}$/', $token) === 1;
	}

	public static function validGuestId(string $id): bool {
		return preg_match('/^[a-z0-9]{20}$/', $id) === 1;
	}

	private static function label(?string $label): ?string {
		$label = trim(preg_replace('/[\x00-\x1f\x7f]/u', '', (string)$label) ?? '');
		return $label === '' ? null : mb_substr($label, 0, 100);
	}

	// ---------------------------------------------------------------- invitations (owner)

	/** @return array{id: int, token: string, label: ?string, expiresAt: int, quota: int} */
	public function createInvite(string $owner, ?string $label, ?int $days, ?string $parentGuest = null): array {
		if (!$this->enabled()) {
			throw new HostingException('hostingDisabled', 403);
		}
		if ($this->userManager->get($owner) === null) {
			throw new HostingException('notFound', 404);
		}
		$days = max(1, min($days ?? self::DEFAULT_INVITE_DAYS, self::MAX_INVITE_DAYS));
		$token = $this->token();
		$now = time();
		$qb = $this->db->getQueryBuilder();
		$qb->insert(self::INVITES)->values([
			'owner_uid' => $qb->createNamedParameter($owner),
			'token_hash' => $qb->createNamedParameter(self::hash($token)),
			'label' => $qb->createNamedParameter(self::label($label)),
			'quota' => $qb->createNamedParameter($this->defaultQuota(), IQueryBuilder::PARAM_INT),
			'created_at' => $qb->createNamedParameter($now, IQueryBuilder::PARAM_INT),
			'expires_at' => $qb->createNamedParameter($now + $days * 86400, IQueryBuilder::PARAM_INT),
			'parent_guest' => $qb->createNamedParameter($parentGuest),
		])->executeStatement();
		return ['id' => $qb->getLastInsertId(), 'token' => $token, 'label' => self::label($label), 'expiresAt' => $now + $days * 86400, 'quota' => $this->defaultQuota()];
	}

	public function deleteInvite(string $owner, int $id): bool {
		$qb = $this->db->getQueryBuilder();
		return $qb->delete(self::INVITES)
			->where($qb->expr()->eq('id', $qb->createNamedParameter($id, IQueryBuilder::PARAM_INT)))
			->andWhere($qb->expr()->eq('owner_uid', $qb->createNamedParameter($owner)))
			->executeStatement() > 0;
	}

	/** The owner's open invitations and hosted guests (no token, only what the owner may see). */
	public function overview(string $owner): array {
		$qb = $this->db->getQueryBuilder();
		$rows = $qb->select('id', 'label', 'expires_at', 'created_at', 'parent_guest')->from(self::INVITES)
			->where($qb->expr()->eq('owner_uid', $qb->createNamedParameter($owner)))
			->andWhere($qb->expr()->gt('expires_at', $qb->createNamedParameter(time(), IQueryBuilder::PARAM_INT)))
			->orderBy('created_at', 'DESC')
			->executeQuery()->fetchAll();
		$invites = array_map(static fn (array $r): array => ['id' => (int)$r['id'], 'label' => $r['label'], 'expiresAt' => (int)$r['expires_at'], 'createdAt' => (int)$r['created_at'], 'parent' => $r['parent_guest'] ?: null], $rows);
		$guests = [];
		foreach ($this->guestRows($owner) as $g) {
			$guests[] = [
				'id' => $g['guest_id'],
				'label' => $g['label'],
				'quota' => (int)$g['quota'],
				'used' => $this->used($g),
				'createdAt' => (int)$g['created_at'],
				'lastActive' => (int)$g['last_active'] ?: null,
				// Who invited them (a guest id; null: the host) and their invitations with storage.
				'parent' => $g['parent_guest'] ?: null,
				'credits' => (int)$g['credits'],
				'suspended' => (int)$g['suspended'] === 1,
				// Its folder deleted by hand (looked at now: folder() marks it).
				'spaceDeleted' => $this->isSpaceDeleted($g),
			];
		}
		return ['invites' => $invites, 'guests' => $guests];
	}

	private function guestRows(?string $owner): array {
		$qb = $this->db->getQueryBuilder();
		$qb->select('*')->from(self::GUESTS)->orderBy('created_at', 'DESC');
		if ($owner !== null) {
			$qb->where($qb->expr()->eq('owner_uid', $qb->createNamedParameter($owner)));
		}
		return $qb->executeQuery()->fetchAll();
	}

	private function ownerGuest(string $owner, string $guestId): ?array {
		$g = $this->guest($guestId);
		return $g !== null && $g['owner_uid'] === $owner ? $g : null;
	}

	public function setQuota(string $owner, string $guestId, int $bytes): int {
		if ($this->ownerGuest($owner, $guestId) === null) {
			throw new HostingException('notFound', 404);
		}
		$bytes = max(1024 * 1024, min($bytes, $this->maxQuota()));
		$qb = $this->db->getQueryBuilder();
		$qb->update(self::GUESTS)->set('quota', $qb->createNamedParameter($bytes, IQueryBuilder::PARAM_INT))
			->where($qb->expr()->eq('guest_id', $qb->createNamedParameter($guestId)))->executeStatement();
		return $bytes;
	}

	/** The guest's "invitations with storage" credits (-1: unlimited, 0: none). */
	public function setCredits(string $owner, string $guestId, int $credits): int {
		if ($this->ownerGuest($owner, $guestId) === null) {
			throw new HostingException('notFound', 404);
		}
		$credits = self::clampCredits($credits);
		$qb = $this->db->getQueryBuilder();
		$qb->update(self::GUESTS)->set('credits', $qb->createNamedParameter($credits, IQueryBuilder::PARAM_INT))
			->where($qb->expr()->eq('guest_id', $qb->createNamedParameter($guestId)))->executeStatement();
		return $credits;
	}

	/** "Suspend": the guest's token and their read address stop working; their files stay. */
	public function setSuspended(string $owner, string $guestId, bool $suspended): bool {
		if ($this->ownerGuest($owner, $guestId) === null) {
			throw new HostingException('notFound', 404);
		}
		$qb = $this->db->getQueryBuilder();
		$qb->update(self::GUESTS)->set('suspended', $qb->createNamedParameter($suspended ? 1 : 0, IQueryBuilder::PARAM_INT))
			->where($qb->expr()->eq('guest_id', $qb->createNamedParameter($guestId)))->executeStatement();
		return $suspended;
	}

	public static function isSuspended(array $g): bool {
		return (int)($g['suspended'] ?? 0) === 1;
	}

	/** "Delete their space": the guest's token stops working and their files are deleted. */
	public function revoke(string $owner, string $guestId): void {
		$g = $this->ownerGuest($owner, $guestId);
		if ($g === null) {
			throw new HostingException('notFound', 404);
		}
		$this->deleteGuest($g);
	}

	private function deleteGuest(array $g): void {
		$qb = $this->db->getQueryBuilder();
		$qb->delete(self::GUESTS)->where($qb->expr()->eq('guest_id', $qb->createNamedParameter($g['guest_id'])))->executeStatement();
		// Their open invitations with storage go too (the people they invited keep their spaces).
		$qb = $this->db->getQueryBuilder();
		$qb->delete(self::INVITES)->where($qb->expr()->eq('parent_guest', $qb->createNamedParameter($g['guest_id'])))->executeStatement();
		try {
			$this->folder($g, false)?->delete();
		} catch (\Throwable) {
			// Already gone, or the owner's files are unavailable: the token no longer works anyway.
		}
	}

	/** Uninstall with "delete the guests' data" chosen by the administrator. */
	public function deleteAll(): void {
		foreach ($this->guestRows(null) as $g) {
			$this->deleteGuest($g);
		}
		$this->db->getQueryBuilder()->delete(self::INVITES)->executeStatement();
	}

	// ---------------------------------------------------------------- invitations (guest)

	private function inviteRow(string $token): ?array {
		if (!self::validToken($token)) {
			return null;
		}
		$qb = $this->db->getQueryBuilder();
		$row = $qb->select('*')->from(self::INVITES)
			->where($qb->expr()->eq('token_hash', $qb->createNamedParameter(self::hash($token))))
			->executeQuery()->fetch();
		if (!is_array($row) || (int)$row['expires_at'] <= time() || $this->userManager->get($row['owner_uid']) === null) {
			return null;
		}
		return $row;
	}

	/** What the invitation screen shows, or null (unknown, used, expired, or hosting off). */
	/**
	 * Whether this token's space was taken (a guest made with it, still there): the invitation
	 * was used, as opposed to expired, given back or never valid. Only someone holding the token
	 * can ask, so it tells nothing to anyone else.
	 */
	public function wasRedeemed(string $token): bool {
		if (!self::validToken($token)) {
			return false;
		}
		$qb = $this->db->getQueryBuilder();
		$g = $qb->select('guest_id')->from(self::GUESTS)
			->where($qb->expr()->eq('invite_hash', $qb->createNamedParameter(self::hash($token))))
			->setMaxResults(1)
			->executeQuery()->fetch();
		return is_array($g);
	}

	/**
	 * Where an invitation a hosted guest made within their credits stands, for that guest's app
	 * (pre-accepted links: who took the space): `open`, `redeemed` with the new guest's id, or
	 * `unknown` (not theirs, expired, given back, its space deleted).
	 */
	public function guestInviteStatus(array $g, string $token): array {
		if (!self::validToken($token)) {
			return ['state' => 'unknown'];
		}
		$hash = self::hash($token);
		$qb = $this->db->getQueryBuilder();
		$open = $qb->select('id')->from(self::INVITES)
			->where($qb->expr()->eq('token_hash', $qb->createNamedParameter($hash)))
			->andWhere($qb->expr()->eq('parent_guest', $qb->createNamedParameter($g['guest_id'])))
			->andWhere($qb->expr()->gt('expires_at', $qb->createNamedParameter(time(), IQueryBuilder::PARAM_INT)))
			->executeQuery()->fetch();
		if (is_array($open)) {
			return ['state' => 'open'];
		}
		$qb = $this->db->getQueryBuilder();
		$r = $qb->select('*')->from(self::GUESTS)
			->where($qb->expr()->eq('invite_hash', $qb->createNamedParameter($hash)))
			->andWhere($qb->expr()->eq('parent_guest', $qb->createNamedParameter($g['guest_id'])))
			->executeQuery()->fetch();
		if (!is_array($r) || self::spaceDeleted($r)) {
			return ['state' => 'unknown'];
		}
		return ['state' => 'redeemed', 'guestId' => (string)$r['guest_id']];
	}

	public function inviteInfo(string $token): ?array {
		$row = $this->enabled() ? $this->inviteRow($token) : null;
		if ($row === null) {
			return null;
		}
		return ['owner' => $this->userManager->get($row['owner_uid'])?->getDisplayName() ?? '', 'expiresAt' => (int)$row['expires_at'], 'quota' => (int)$row['quota']];
	}

	/**
	 * Accepts an invitation: single use (the row is deleted; only one request can delete it), then
	 * the guest, their token and their folder are made.
	 *
	 * A hosted friend invitation minted by a guest consumes one of that guest's credits here, in one
	 * conditional UPDATE (credits > 0): with none left (or the guest deleted or suspended), the
	 * invitation is used up and refused (`noCredits`), and the invitee chooses their own storage.
	 * `$name`: the invitee's first name, the guest's label when the invitation has none.
	 *
	 * @return array{guestId: string, token: string, owner: string, quota: int}
	 */
	public function accept(string $token, ?string $name = null): array {
		$row = $this->enabled() ? $this->inviteRow($token) : null;
		if ($row === null) {
			// Single use: someone already took this space (`usedInvite`), or it is not valid any more.
			throw new HostingException($this->enabled() && $this->wasRedeemed($token) ? 'usedInvite' : 'invalidInvite', 404);
		}
		$qb = $this->db->getQueryBuilder();
		$deleted = $qb->delete(self::INVITES)
			->where($qb->expr()->eq('id', $qb->createNamedParameter((int)$row['id'], IQueryBuilder::PARAM_INT)))
			->executeStatement();
		if ($deleted !== 1) {
			// Taken by a concurrent call a moment ago.
			throw new HostingException('usedInvite', 404);
		}
		$parent = $row['parent_guest'] ?? null;
		if ($parent !== null && $parent !== '' && !$this->consumeCredit($parent, $row['owner_uid'])) {
			throw new HostingException('noCredits', 403);
		}
		$guestId = $this->random->generate(20, ISecureRandom::CHAR_LOWER . ISecureRandom::CHAR_DIGITS);
		$secret = $this->token();
		$now = time();
		$qb = $this->db->getQueryBuilder();
		$qb->insert(self::GUESTS)->values([
			'guest_id' => $qb->createNamedParameter($guestId),
			'owner_uid' => $qb->createNamedParameter($row['owner_uid']),
			'token_hash' => $qb->createNamedParameter(self::hash($secret)),
			'label' => $qb->createNamedParameter($row['label'] ?? self::label($name)),
			'quota' => $qb->createNamedParameter((int)$row['quota'], IQueryBuilder::PARAM_INT),
			'created_at' => $qb->createNamedParameter($now, IQueryBuilder::PARAM_INT),
			'last_active' => $qb->createNamedParameter($now, IQueryBuilder::PARAM_INT),
			'parent_guest' => $qb->createNamedParameter($parent ?: null),
			'invite_hash' => $qb->createNamedParameter($row['token_hash']),
			'credits' => $qb->createNamedParameter($this->defaultCredits(), IQueryBuilder::PARAM_INT),
			'suspended' => $qb->createNamedParameter(0, IQueryBuilder::PARAM_INT),
		])->executeStatement();
		$guest = $this->guest($guestId);
		if ($guest === null || $this->folder($guest, true) === null) {
			throw new HostingException('failed', 500);
		}
		return ['guestId' => $guestId, 'token' => $secret, 'owner' => $this->userManager->get($row['owner_uid'])?->getDisplayName() ?? '', 'quota' => (int)$row['quota']];
	}

	/**
	 * Where an invitation I minted stands (a space offered to a friend I have): `open` (not redeemed,
	 * not expired), `redeemed` with the guest who took it (their space not deleted), or `unknown`
	 * (expired, given back, made by someone else, or a guest since removed). Only the owner asks.
	 *
	 * @return array{state: string, guestId?: string}
	 */
	public function friendInviteStatus(string $owner, string $token): array {
		if (!self::validToken($token)) {
			return ['state' => 'unknown'];
		}
		$hash = self::hash($token);
		$qb = $this->db->getQueryBuilder();
		$open = $qb->select('id')->from(self::INVITES)
			->where($qb->expr()->eq('token_hash', $qb->createNamedParameter($hash)))
			->andWhere($qb->expr()->eq('owner_uid', $qb->createNamedParameter($owner)))
			->andWhere($qb->expr()->gt('expires_at', $qb->createNamedParameter(time(), IQueryBuilder::PARAM_INT)))
			->executeQuery()->fetch();
		if (is_array($open)) {
			return ['state' => 'open'];
		}
		$qb = $this->db->getQueryBuilder();
		$g = $qb->select('*')->from(self::GUESTS)
			->where($qb->expr()->eq('invite_hash', $qb->createNamedParameter($hash)))
			->andWhere($qb->expr()->eq('owner_uid', $qb->createNamedParameter($owner)))
			->executeQuery()->fetch();
		if (!is_array($g) || self::spaceDeleted($g)) {
			return ['state' => 'unknown'];
		}
		return ['state' => 'redeemed', 'guestId' => (string)$g['guest_id']];
	}

	/** One credit of `$guestId` (same host), atomically; true for a guest without limit. */
	private function consumeCredit(string $guestId, string $owner): bool {
		$qb = $this->db->getQueryBuilder();
		$n = $qb->update(self::GUESTS)
			->set('credits', $qb->createFunction($qb->getColumnName('credits') . ' - 1'))
			->where($qb->expr()->eq('guest_id', $qb->createNamedParameter($guestId)))
			->andWhere($qb->expr()->eq('owner_uid', $qb->createNamedParameter($owner)))
			->andWhere($qb->expr()->eq('suspended', $qb->createNamedParameter(0, IQueryBuilder::PARAM_INT)))
			->andWhere($qb->expr()->gt('credits', $qb->createNamedParameter(0, IQueryBuilder::PARAM_INT)))
			->executeStatement();
		if ($n === 1) {
			return true;
		}
		$g = $this->guest($guestId);
		return $g !== null && $g['owner_uid'] === $owner && !self::isSuspended($g) && (int)$g['credits'] === self::UNLIMITED;
	}

	/** The guest's open (not yet redeemed, not expired) invitations with storage. */
	private function openMinted(string $guestId): int {
		$qb = $this->db->getQueryBuilder();
		$qb->select($qb->func()->count('id', 'n'))->from(self::INVITES)
			->where($qb->expr()->eq('parent_guest', $qb->createNamedParameter($guestId)))
			->andWhere($qb->expr()->gt('expires_at', $qb->createNamedParameter(time(), IQueryBuilder::PARAM_INT)));
		$row = $qb->executeQuery()->fetch();
		return is_array($row) ? (int)$row['n'] : 0;
	}

	/**
	 * Whether a friend invitation made by this guest may carry a space here, and how many more it
	 * may carry (null: no limit). Open invitations count: a guest never holds more than their credits.
	 *
	 * @return array{canHost: bool, credits: ?int}
	 */
	public function guestHostState(array $g): array {
		if (!$this->enabled() || self::isSuspended($g)) {
			return ['canHost' => false, 'credits' => 0];
		}
		$c = (int)$g['credits'];
		if ($c === self::UNLIMITED) {
			return ['canHost' => true, 'credits' => null];
		}
		$left = max(0, $c - $this->openMinted($g['guest_id']));
		return ['canHost' => $left > 0, 'credits' => $left];
	}

	/** A hosted friend invitation minted by a guest, on their host's server, within their credits. */
	public function mintForGuest(array $g, ?int $days = null): array {
		return $this->locked($g, function () use ($g, $days): array {
			if (!$this->guestHostState($g)['canHost']) {
				throw new HostingException($this->enabled() ? 'noCredits' : 'hostingDisabled', 403);
			}
			return $this->createInvite($g['owner_uid'], null, $days ?? self::DEFAULT_INVITE_DAYS, $g['guest_id']);
		});
	}

	/**
	 * Gives an unused invitation back (the invitee already has a storage, or the inviter turned the
	 * switch off): it is deleted, so it no longer counts against the credits of who minted it.
	 */
	public function release(string $token): bool {
		if (!self::validToken($token)) {
			return false;
		}
		$qb = $this->db->getQueryBuilder();
		return $qb->delete(self::INVITES)
			->where($qb->expr()->eq('token_hash', $qb->createNamedParameter(self::hash($token))))
			->executeStatement() > 0;
	}

	// ---------------------------------------------------------------- guests' storage

	public function guest(string $guestId): ?array {
		if (!self::validGuestId($guestId)) {
			return null;
		}
		$qb = $this->db->getQueryBuilder();
		$row = $qb->select('*')->from(self::GUESTS)
			->where($qb->expr()->eq('guest_id', $qb->createNamedParameter($guestId)))
			->executeQuery()->fetch();
		return is_array($row) ? $row : null;
	}

	/** The guest whose token this is, or null (constant-time comparison of the hashes). */
	public function authenticate(string $guestId, string $token): ?array {
		$g = $this->guest($guestId);
		if ($g === null || !self::validToken($token) || !hash_equals((string)$g['token_hash'], self::hash($token))) {
			return null;
		}
		if ((int)$g['last_active'] < time() - self::TOUCH_EVERY) {
			$qb = $this->db->getQueryBuilder();
			$qb->update(self::GUESTS)->set('last_active', $qb->createNamedParameter(time(), IQueryBuilder::PARAM_INT))
				->where($qb->expr()->eq('guest_id', $qb->createNamedParameter($guestId)))->executeStatement();
		}
		return $g;
	}

	/**
	 * The guest's folder in the owner's files, `TrianguLair/Guests/<pseudo> (<short id>)/`
	 * (lib/Service/LayoutService.php), found by its file id (renamed or moved by the owner: still
	 * found); made when `$create` and the guest has none yet, or null. A folder the owner deleted
	 * by hand is never made again: the guest's space is marked deleted (spaceDeleted()).
	 */
	public function folder(array $g, bool $create): ?Folder {
		try {
			$this->layout->ensure($g['owner_uid']);
			$g = $this->guest($g['guest_id']) ?? $g;
			$home = $this->rootFolder->getUserFolder($g['owner_uid']);
			$id = (int)($g['folder_id'] ?? 0);
			if ($id > 0) {
				foreach ($home->getById($id) as $node) {
					if ($node instanceof Folder) {
						return $node;
					}
				}
				$this->markSpaceDeleted($g);
				return null;
			}
			if ((int)($g['space_deleted'] ?? 0) === 1 || !$create) {
				return null;
			}
			$guests = $this->layout->guestsFolder($g['owner_uid'], true);
			if ($guests === null) {
				return null;
			}
			$name = $this->layout->guestFolderName($g['owner_uid'], $g['label'], $g['guest_id']);
			for ($i = 2, $n = $name; $guests->nodeExists($n); $i++) {
				$n = $name . ' ' . $i;
			}
			$folder = $guests->newFolder($n);
			$qb = $this->db->getQueryBuilder();
			$qb->update(self::GUESTS)->set('folder_id', $qb->createNamedParameter($folder->getId(), IQueryBuilder::PARAM_INT))
				->where($qb->expr()->eq('guest_id', $qb->createNamedParameter($g['guest_id'])))->executeStatement();
			return $folder;
		} catch (\Throwable) {
			return null;
		}
	}

	/** Whether the guest's folder was deleted by hand (marked now if it just was). */
	public function isSpaceDeleted(array $g): bool {
		if (self::spaceDeleted($g)) {
			return true;
		}
		return (int)($g['folder_id'] ?? 0) > 0 && $this->folder($g, false) === null;
	}

	public static function spaceDeleted(array $g): bool {
		return (int)($g['space_deleted'] ?? 0) === 1;
	}

	/**
	 * The owner deleted the guest's folder by hand: the guest is marked « space deleted » (their
	 * app says so and offers to move elsewhere), once; the credit it used goes back to who invited them.
	 */
	private function markSpaceDeleted(array $g): void {
		$qb = $this->db->getQueryBuilder();
		$n = $qb->update(self::GUESTS)->set('space_deleted', $qb->createNamedParameter(1, IQueryBuilder::PARAM_INT))
			->where($qb->expr()->eq('guest_id', $qb->createNamedParameter($g['guest_id'])))
			->andWhere($qb->expr()->eq('space_deleted', $qb->createNamedParameter(0, IQueryBuilder::PARAM_INT)))
			->executeStatement();
		$parent = $g['parent_guest'] ?? null;
		if ($n === 1 && $parent) {
			$u = $this->db->getQueryBuilder();
			$u->update(self::GUESTS)->set('credits', $u->createFunction($u->getColumnName('credits') . ' + 1'))
				->where($u->expr()->eq('guest_id', $u->createNamedParameter($parent)))
				->andWhere($u->expr()->gte('credits', $u->createNamedParameter(0, IQueryBuilder::PARAM_INT)))
				->executeStatement();
		}
	}

	public function used(array $g): int {
		$f = $this->folder($g, false);
		return $f === null ? 0 : max(0, (int)$f->getSize());
	}

	/**
	 * A relative path inside the guest's folder: "/"-separated segments of letters, digits, ".",
	 * "_" and "-", never "." or "..", at most 8 deep. Null otherwise (no traversal, no hidden trick).
	 */
	public static function validPath(string $path): ?string {
		if ($path === '' || strlen($path) > 512) {
			return null;
		}
		$segments = explode('/', $path);
		if (count($segments) > 8) {
			return null;
		}
		foreach ($segments as $s) {
			if ($s === '' || $s === '.' || $s === '..' || preg_match('/^[A-Za-z0-9._-]{1,128}$/', $s) !== 1) {
				return null;
			}
		}
		return $path;
	}

	/** A prefix for `list`: "" or a path, optionally ending with "/". */
	public static function validPrefix(string $prefix): ?string {
		if ($prefix === '') {
			return '';
		}
		$p = rtrim($prefix, '/');
		return $p !== '' && self::validPath($p) !== null ? $prefix : null;
	}

	public function file(array $g, string $path): ?File {
		$folder = $this->folder($g, false);
		if ($folder === null) {
			return null;
		}
		try {
			$node = $folder->get($path);
			return $node instanceof File ? $node : null;
		} catch (NotFoundException) {
			return null;
		}
	}

	/** Quoted ETag of a file. */
	public static function etag(File $f): string {
		return '"' . trim($f->getEtag(), '"') . '"';
	}

	/** Why a file may not be stored ("media", "tooLarge"), or null. */
	public function refusal(string $path, string $contentType, string $head, int $size): ?string {
		$ext = strtolower(pathinfo($path, PATHINFO_EXTENSION));
		if (in_array($ext, self::MEDIA_EXTENSIONS, true) || preg_match('#^\s*(image|video|audio)/#i', $contentType) === 1 || self::isMediaSignature($head)) {
			return 'media';
		}
		if ($size > $this->maxFileBytes()) {
			return 'tooLarge';
		}
		return null;
	}

	/** Whether the first bytes are those of a known image, video or audio format. */
	public static function isMediaSignature(string $b): bool {
		$sig = [
			"\xFF\xD8\xFF", // JPEG
			"\x89PNG\r\n\x1A\n",
			'GIF87a', 'GIF89a',
			'BM', // BMP
			"II*\x00", "MM\x00*", // TIFF
			'ID3', // MP3
			'OggS', 'fLaC',
			"\x1A\x45\xDF\xA3", // Matroska / WebM
		];
		foreach ($sig as $s) {
			if (strncmp($b, $s, strlen($s)) === 0) {
				return true;
			}
		}
		if (strlen($b) >= 12 && substr($b, 0, 4) === 'RIFF' && in_array(substr($b, 8, 4), ['WEBP', 'WAVE', 'AVI '], true)) {
			return true;
		}
		// ISO base media (MP4, MOV, HEIC, AVIF): "ftyp" at offset 4.
		return strlen($b) >= 12 && substr($b, 4, 4) === 'ftyp';
	}

	/**
	 * Writes a file, with the guest's lock held so that the If-Match / If-None-Match check and the
	 * write are atomic on this server, and the quota checked against the space already used.
	 *
	 * @return string the new quoted ETag
	 */
	public function put(array $g, string $path, string $data, string $contentType, ?string $ifMatch, ?string $ifNoneMatch): string {
		$reason = $this->refusal($path, $contentType, substr($data, 0, 16), strlen($data));
		if ($reason !== null) {
			throw new HostingException($reason, $reason === 'media' ? 415 : 413);
		}
		return $this->locked($g, function () use ($g, $path, $data, $ifMatch, $ifNoneMatch): string {
			$folder = $this->folder($g, true);
			if ($folder === null) {
				throw new HostingException('failed', 500);
			}
			$existing = $this->file($g, $path);
			$this->checkConditions($existing, $ifMatch, $ifNoneMatch);
			$used = max(0, (int)$folder->getSize());
			if ($used - ($existing?->getSize() ?? 0) + strlen($data) > (int)$g['quota']) {
				throw new HostingException('quota', 507);
			}
			$segments = explode('/', $path);
			$name = array_pop($segments);
			$dir = $folder;
			foreach ($segments as $s) {
				if ($dir->nodeExists($s)) {
					$next = $dir->get($s);
					if (!$next instanceof Folder) {
						throw new HostingException('conflict', 409);
					}
					$dir = $next;
				} else {
					$dir = $dir->newFolder($s);
				}
			}
			if ($existing !== null) {
				$existing->putContent($data);
			} elseif ($dir->nodeExists($name)) {
				throw new HostingException('conflict', 409);
			} else {
				$dir->newFile($name, $data);
			}
			$written = $this->file($g, $path);
			if ($written === null) {
				throw new HostingException('failed', 500);
			}
			return self::etag($written);
		});
	}

	public function delete(array $g, string $path, ?string $ifMatch): void {
		$this->locked($g, function () use ($g, $path, $ifMatch): void {
			$existing = $this->file($g, $path);
			if ($existing === null) {
				if ($ifMatch !== null) {
					throw new HostingException('precondition', 412);
				}
				return;
			}
			$this->checkConditions($existing, $ifMatch, null);
			$parent = $existing->getParent();
			$existing->delete();
			// Empty folders left behind (packs/, media/…) are removed up to the guest's folder.
			$root = $this->folder($g, false);
			while ($root !== null && $parent->getId() !== $root->getId() && $parent->getDirectoryListing() === []) {
				$next = $parent->getParent();
				$parent->delete();
				$parent = $next;
			}
		});
	}

	private function checkConditions(?File $existing, ?string $ifMatch, ?string $ifNoneMatch): void {
		if ($ifNoneMatch !== null && trim($ifNoneMatch) === '*' && $existing !== null) {
			throw new HostingException('precondition', 412);
		}
		if ($ifMatch !== null && trim($ifMatch) !== '*') {
			if ($existing === null || trim($ifMatch) !== self::etag($existing)) {
				throw new HostingException('precondition', 412);
			}
		} elseif ($ifMatch !== null && $existing === null) {
			throw new HostingException('precondition', 412);
		}
	}

	/**
	 * @template T
	 * @param callable(): T $fn
	 * @return T
	 */
	private function locked(array $g, callable $fn): mixed {
		$key = 'triangulair/guest/' . $g['guest_id'];
		// The guest's app writes several files at once (up to 6 requests in parallel): each waits
		// for the lock instead of failing at once (acquireLock never waits: a LockedException was a
		// bare HTTP 500, which the app could only report as « storage unreachable »).
		$deadline = microtime(true) + self::LOCK_WAIT_S;
		for ($delay = 20_000; ; $delay = min($delay * 2, 250_000)) {
			try {
				$this->locks->acquireLock($key, ILockingProvider::LOCK_EXCLUSIVE);
				break;
			} catch (LockedException) {
				if (microtime(true) >= $deadline) {
					throw new HostingException('busy', 503);
				}
				usleep($delay + random_int(0, 10_000));
			}
		}
		try {
			return $fn();
		} catch (LockedException) {
			// A file of the guest's folder locked by Nextcloud itself (a scan, the owner's client): try again.
			throw new HostingException('busy', 503);
		} finally {
			$this->locks->releaseLock($key, ILockingProvider::LOCK_EXCLUSIVE);
		}
	}

	/** @return list<array{path: string, etag: string, size: int}> sorted by path */
	public function list(array $g, string $prefix): array {
		$root = $this->folder($g, false);
		if ($root === null) {
			return [];
		}
		$out = [];
		$walk = function (Folder $dir, string $rel) use (&$walk, &$out, $prefix): void {
			foreach ($dir->getDirectoryListing() as $node) {
				$path = $rel . $node->getName();
				if ($node instanceof Folder) {
					$d = $path . '/';
					if (str_starts_with($d, $prefix) || str_starts_with($prefix, $d)) {
						$walk($node, $d);
					}
				} elseif ($node instanceof File && str_starts_with($path, $prefix)) {
					$out[] = ['path' => $path, 'etag' => self::etag($node), 'size' => (int)$node->getSize()];
				}
			}
		};
		$walk($root, '');
		usort($out, static fn (array $a, array $b): int => strcmp($a['path'], $b['path']));
		return $out;
	}
}
