<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Service;

use OCA\TrianguLair\AppInfo\Application;
use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\Files\Folder;
use OCP\Files\IRootFolder;
use OCP\Files\Node;
use OCP\IConfig;
use OCP\IDBConnection;
use OCP\IUserManager;
use OCP\L10N\IFactory;
use OCP\Lock\ILockingProvider;
use Psr\Log\LoggerInterface;

/**
 * Everything TrianguLair in one visible folder of the owner's files (docs/nextcloud-app.md, "Folder
 * layout"), so that a manual cleanup is clear:
 *
 *     TrianguLair/
 *     ├── My places/                 the owner's data: the ONLY folder under the owner's public read link
 *     └── Guests/
 *         └── <pseudo> (<short id>)/ one folder per hosted guest
 *
 * Names are localized at creation (« Mes lieux », « Invités ») and never renamed afterwards: every
 * folder is found again by its file id, so a user may rename or move them.
 *
 * `ensure($uid)` migrates the former layout once per user (on the first request of the owner or of
 * one of their guests): the data folder is MOVED (never copied; its file id, its public link, its
 * drops and the folder setting follow it) into `TrianguLair/My places/`, and each hosted guest's
 * `.triangulair-guests/<id>/` into `TrianguLair/Guests/<pseudo> (<short id>)/` (its file id is then
 * stored with the guest). Nothing else in the user's files is moved. Crash-safe and resumable: each
 * step is one rename, and the next run looks where the folders are now (by file id) before acting.
 * When the data folder is `TrianguLair` itself, it is first renamed `TrianguLair (moving)`, then
 * a new `TrianguLair` is made and the data folder moved into it.
 */
class LayoutService {
	public const PARENT = 'TrianguLair';
	private const MOVING = 'TrianguLair (moving)';
	private const DONE_KEY = 'layout';
	private const VERSION = '1';
	public const PARENT_ID_KEY = 'layout_parent_id';
	public const GUESTS_ID_KEY = 'layout_guests_id';
	public const LEGACY_GUESTS = '.triangulair-guests';

	public function __construct(
		private IRootFolder $rootFolder,
		private IConfig $config,
		private IDBConnection $db,
		private IUserManager $userManager,
		private IFactory $l10nFactory,
		private ILockingProvider $locks,
		private LoggerInterface $logger,
	) {
	}

	/** "My places" and "Guests" in the user's language (used only when a folder is made). */
	public function names(string $uid): array {
		$user = $this->userManager->get($uid);
		$l = $this->l10nFactory->get(Application::APP_ID, $user !== null ? $this->l10nFactory->getUserLanguage($user) : null);
		return ['places' => self::clean($l->t('My places')) ?: 'My places', 'guests' => self::clean($l->t('Guests')) ?: 'Guests', 'guest' => self::clean($l->t('Guest')) ?: 'Guest'];
	}

	private static function clean(string $name): string {
		$name = trim(preg_replace('/[\x00-\x1f\x7f\/\\\\*?"<>|:]/u', ' ', $name) ?? '');
		$name = ltrim($name, '.');
		return mb_substr($name, 0, 60);
	}

	/** The default data folder of a user who has none yet: `TrianguLair/<My places>`. */
	public function defaultFolder(string $uid): string {
		return self::PARENT . '/' . $this->names($uid)['places'];
	}

	public function done(string $uid): bool {
		return $this->config->getUserValue($uid, Application::APP_ID, self::DONE_KEY, '') === self::VERSION;
	}

	private function byId(Folder $home, int $id): ?Folder {
		if ($id <= 0) {
			return null;
		}
		foreach ($home->getById($id) as $node) {
			if ($node instanceof Folder) {
				return $node;
			}
		}
		return null;
	}

	private function rel(Folder $home, Node $node): string {
		return ltrim((string)$home->getRelativePath($node->getPath()), '/');
	}

	/** A free name in `$parent` (`$name`, `$name 2`, …). */
	private static function free(Folder $parent, string $name): string {
		$candidate = $name;
		for ($i = 2; $parent->nodeExists($candidate); $i++) {
			$candidate = $name . ' ' . $i;
		}
		return $candidate;
	}

	/** The owner's data folder as it is now (by its file id, else the folder setting), or null. */
	private function dataFolder(string $uid, Folder $home): ?Folder {
		$byId = $this->byId($home, (int)$this->config->getUserValue($uid, Application::APP_ID, 'folder_id', '0'));
		if ($byId !== null) {
			return $byId;
		}
		$path = FolderService::validFolder($this->config->getUserValue($uid, Application::APP_ID, 'folder', '')) ?? self::PARENT;
		try {
			$node = $home->get($path);
			return $node instanceof Folder ? $node : null;
		} catch (\Throwable) {
			return null;
		}
	}

	/** `TrianguLair/` (by its file id, else made), never the data folder itself. */
	private function parent(string $uid, Folder $home, ?Folder $data): Folder {
		$p = $this->byId($home, (int)$this->config->getUserValue($uid, Application::APP_ID, self::PARENT_ID_KEY, '0'));
		if ($p === null) {
			$name = self::PARENT;
			if ($home->nodeExists($name)) {
				$existing = $home->get($name);
				// An unrelated file or the data folder itself (renamed out first by the caller) is never reused.
				$p = $existing instanceof Folder && ($data === null || $existing->getId() !== $data->getId()) ? $existing : null;
				if ($p === null) {
					$name = self::free($home, $name);
				}
			}
			$p ??= $home->newFolder($name);
			$this->config->setUserValue($uid, Application::APP_ID, self::PARENT_ID_KEY, (string)$p->getId());
		}
		return $p;
	}

	/** `TrianguLair/Guests/` (by its file id), made when `$create`. */
	public function guestsFolder(string $uid, bool $create): ?Folder {
		try {
			$home = $this->rootFolder->getUserFolder($uid);
			$g = $this->byId($home, (int)$this->config->getUserValue($uid, Application::APP_ID, self::GUESTS_ID_KEY, '0'));
			if ($g !== null || !$create) {
				return $g;
			}
			$data = $this->dataFolder($uid, $home);
			$parent = $this->parent($uid, $home, $data);
			$names = $this->names($uid);
			$g = $parent->nodeExists($names['guests']) && $parent->get($names['guests']) instanceof Folder ? $parent->get($names['guests']) : $parent->newFolder(self::free($parent, $names['guests']));
			$this->config->setUserValue($uid, Application::APP_ID, self::GUESTS_ID_KEY, (string)$g->getId());
			return $g;
		} catch (\Throwable $e) {
			$this->logger->warning('TrianguLair: guests folder unavailable', ['exception' => $e, 'app' => Application::APP_ID]);
			return null;
		}
	}

	/** A guest's folder name: `<pseudo> (<short id>)`. */
	public function guestFolderName(string $uid, ?string $label, string $guestId): string {
		$pseudo = self::clean((string)$label);
		return ($pseudo !== '' ? $pseudo : $this->names($uid)['guest']) . ' (' . substr($guestId, 0, 6) . ')';
	}

	/** The parent and guests folders' ids (to refuse sharing them, and in CORS / drops). @return list<int> */
	public function protectedIds(string $uid): array {
		$parent = (int)$this->config->getUserValue($uid, Application::APP_ID, self::PARENT_ID_KEY, '0');
		if ($parent === 0 && $this->done($uid)) {
			// Not recorded yet (no guest so far): the data folder's parent, unless it is the user's home.
			try {
				$home = $this->rootFolder->getUserFolder($uid);
				$data = $this->dataFolder($uid, $home);
				$p = $data?->getParent();
				if ($p instanceof Folder && $p->getId() !== $home->getId()) {
					$parent = $p->getId();
					$this->config->setUserValue($uid, Application::APP_ID, self::PARENT_ID_KEY, (string)$parent);
				}
			} catch (\Throwable) {
			}
		}
		return array_values(array_filter([$parent, (int)$this->config->getUserValue($uid, Application::APP_ID, self::GUESTS_ID_KEY, '0')]));
	}

	/** Migrates the former layout of `$uid` once; a no-op afterwards. */
	public function ensure(string $uid): void {
		if ($this->done($uid) || $this->userManager->get($uid) === null) {
			return;
		}
		$key = 'triangulair/layout/' . $uid;
		try {
			$this->locks->acquireLock($key, ILockingProvider::LOCK_EXCLUSIVE);
		} catch (\Throwable) {
			return; // another request is migrating: the next one finds it done
		}
		try {
			if (!$this->done($uid)) {
				$this->migrate($uid);
			}
		} catch (\Throwable $e) {
			// Left as it is: the next request goes on from where this one stopped.
			$this->logger->error('TrianguLair: folder layout migration stopped for ' . $uid, ['exception' => $e, 'app' => Application::APP_ID]);
		} finally {
			$this->locks->releaseLock($key, ILockingProvider::LOCK_EXCLUSIVE);
		}
	}

	private function migrate(string $uid): void {
		$home = $this->rootFolder->getUserFolder($uid);
		$names = $this->names($uid);
		$data = $this->dataFolder($uid, $home);
		$moved = [];
		if ($data === null) {
			// No data yet: the default folder is the new layout's (made when first needed).
			$current = FolderService::validFolder($this->config->getUserValue($uid, Application::APP_ID, 'folder', ''));
			if ($current === null || $current === self::PARENT) {
				$this->config->setUserValue($uid, Application::APP_ID, 'folder', self::PARENT . '/' . $names['places']);
				$this->config->deleteUserValue($uid, Application::APP_ID, 'folder_id');
			}
		} else {
			$this->config->setUserValue($uid, Application::APP_ID, 'folder_id', (string)$data->getId());
			$parentId = (int)$this->config->getUserValue($uid, Application::APP_ID, self::PARENT_ID_KEY, '0');
			$inLayout = $parentId > 0 && $data->getParent()->getId() === $parentId;
			if (!$inLayout) {
				// 1. The data folder IS `TrianguLair`: out of the way first (one rename).
				if ($this->rel($home, $data) === self::PARENT) {
					$data->move($home->getPath() . '/' . self::free($home, self::MOVING));
					$data = $this->byId($home, $data->getId()) ?? $data;
					$this->config->setUserValue($uid, Application::APP_ID, 'folder', $this->rel($home, $data));
				}
				// 2. `TrianguLair/` (made, or the one a former run made), 3. the data folder into it.
				$parent = $this->parent($uid, $home, $data);
				$target = self::free($parent, $names['places']);
				$data->move($parent->getPath() . '/' . $target);
				$data = $this->byId($home, $data->getId()) ?? $data;
				$moved[] = 'data folder';
			}
			$this->config->setUserValue($uid, Application::APP_ID, 'folder', $this->rel($home, $data));
		}
		// 4. Hosted guests: `.triangulair-guests/<id>/` → `TrianguLair/Guests/<pseudo> (<short id>)/`.
		$qb = $this->db->getQueryBuilder();
		$rows = $qb->select('guest_id', 'label')->from(HostingService::GUESTS)
			->where($qb->expr()->eq('owner_uid', $qb->createNamedParameter($uid)))
			->andWhere($qb->expr()->isNull('folder_id'))
			->executeQuery()->fetchAll();
		foreach ($rows as $g) {
			$legacy = self::LEGACY_GUESTS . '/' . $g['guest_id'];
			if (!$home->nodeExists($legacy) || !($node = $home->get($legacy)) instanceof Folder) {
				continue; // no files yet: made in the new layout when first written
			}
			$guests = $this->guestsFolder($uid, true);
			if ($guests === null) {
				throw new \RuntimeException('guests folder');
			}
			$id = $node->getId();
			$node->move($guests->getPath() . '/' . self::free($guests, $this->guestFolderName($uid, $g['label'], $g['guest_id'])));
			$u = $this->db->getQueryBuilder();
			$u->update(HostingService::GUESTS)->set('folder_id', $u->createNamedParameter($id, IQueryBuilder::PARAM_INT))
				->where($u->expr()->eq('guest_id', $u->createNamedParameter($g['guest_id'])))->executeStatement();
			$moved[] = 'guest ' . $g['guest_id'];
		}
		if ($home->nodeExists(self::LEGACY_GUESTS)) {
			$legacy = $home->get(self::LEGACY_GUESTS);
			if ($legacy instanceof Folder && $legacy->getDirectoryListing() === []) {
				$legacy->delete();
			}
		}
		$this->config->setUserValue($uid, Application::APP_ID, self::DONE_KEY, self::VERSION);
		// One line, at the level an administrator's log keeps by default.
		$this->logger->warning('TrianguLair: folder layout for ' . $uid . ($moved === [] ? ': nothing to move' : ': moved ' . implode(', ', $moved)), ['app' => Application::APP_ID]);
	}
}
