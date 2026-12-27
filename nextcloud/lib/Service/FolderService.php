<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Service;

use OCA\TrianguLair\AppInfo\Application;
use OCP\Constants;
use OCP\Files\Folder;
use OCP\Files\IRootFolder;
use OCP\Files\NotFoundException;
use OCP\IConfig;
use OCP\IURLGenerator;
use OCP\Share\IManager;
use OCP\Share\IShare;
use OCP\Util;
use Psr\Log\LoggerInterface;

/**
 * The user's TrianguLair folder (a folder of their files, "TrianguLair" by default) and its
 * read-only public link, the read address friends' apps use (anonymous WebDAV of the link,
 * `public.php/dav/files/<token>/`, Nextcloud 29 and later).
 *
 * The administrator's sharing rules are respected, never worked around: links not allowed, a
 * password required on links (friends' apps cannot read through it) and Nextcloud before 29 are
 * reported as a problem the app and the settings explain; an enforced expiry date is applied by
 * Nextcloud and reported with the link.
 */
class FolderService {
	public function __construct(
		private IRootFolder $rootFolder,
		private IManager $shareManager,
		private IConfig $config,
		private IURLGenerator $urlGenerator,
		private LoggerInterface $logger,
		private LayoutService $layout,
	) {
	}

	/** "TrianguLair", "Apps/Places": relative to the user's files, no "..", no hidden segment. */
	public static function validFolder(string $path): ?string {
		$path = trim(str_replace('\\', '/', $path), " \t/");
		if ($path === '' || mb_strlen($path) > 200) {
			return null;
		}
		$segments = explode('/', $path);
		foreach ($segments as $s) {
			$s = trim($s);
			if ($s === '' || $s === '.' || $s === '..' || str_starts_with($s, '.') || preg_match('/[\x00-\x1f\x7f*?"<>|:]/', $s)) {
				return null;
			}
		}
		return implode('/', array_map('trim', $segments));
	}

	/** The folder's file id, remembered to follow it when it is moved or renamed in Files. */
	private const FOLDER_ID_KEY = 'folder_id';

	/**
	 * The folder setting. Once the folder exists its file id is remembered: moved or renamed in
	 * Nextcloud Files (or by the app, a WebDAV MOVE), it is found again by that id and the setting
	 * follows it, so the web app and the automatic public link keep pointing to it.
	 */
	public function folder(string $uid): string {
		// The folder layout (lib/Service/LayoutService.php): migrated once, before anything else.
		$this->layout->ensure($uid);
		$v = $this->config->getUserValue($uid, Application::APP_ID, 'folder', '');
		$path = self::validFolder($v) ?? $this->layout->defaultFolder($uid);
		$id = (int)$this->config->getUserValue($uid, Application::APP_ID, self::FOLDER_ID_KEY, '0');
		try {
			$home = $this->rootFolder->getUserFolder($uid);
			if ($home->nodeExists($path)) {
				$node = $home->get($path);
				if ($node instanceof Folder && ($id === 0 || $node->getId() === $id)) {
					if ($id === 0) {
						$this->config->setUserValue($uid, Application::APP_ID, self::FOLDER_ID_KEY, (string)$node->getId());
					}
					return $path;
				}
			}
			if ($id > 0) {
				foreach ($home->getById($id) as $node) {
					if (!$node instanceof Folder) {
						continue;
					}
					$moved = self::validFolder($home->getRelativePath($node->getPath()) ?? '');
					if ($moved !== null) {
						$this->config->setUserValue($uid, Application::APP_ID, 'folder', $moved);
						return $moved;
					}
				}
				// The remembered folder is gone (deleted, then made again at the same address): learn the new one.
				if ($home->nodeExists($path) && ($node = $home->get($path)) instanceof Folder) {
					$this->config->setUserValue($uid, Application::APP_ID, self::FOLDER_ID_KEY, (string)$node->getId());
				}
			}
		} catch (\Throwable $e) {
			$this->logger->debug('TrianguLair: folder lookup failed', ['exception' => $e, 'app' => Application::APP_ID]);
		}
		return $path;
	}

	/** Another folder chosen: its file id is learned anew. */
	public function setFolder(string $uid, string $path): string {
		$valid = self::validFolder($path);
		if ($valid === null) {
			throw new \InvalidArgumentException('invalid folder');
		}
		$this->config->setUserValue($uid, Application::APP_ID, 'folder', $valid);
		$this->config->deleteUserValue($uid, Application::APP_ID, self::FOLDER_ID_KEY);
		return $valid;
	}

	/**
	 * Moves or renames the existing folder to `$path` (its new parents made when missing; nothing is
	 * copied, its shares follow it), or chooses `$path` when there is no folder yet. The app's
	 * devices find it again by its file id.
	 */
	public function moveFolder(string $uid, string $path): string {
		$valid = self::validFolder($path);
		if ($valid === null) {
			throw new \InvalidArgumentException('invalid folder');
		}
		$current = $this->existingFolder($uid);
		if ($current === null) {
			return $this->setFolder($uid, $valid);
		}
		$home = $this->rootFolder->getUserFolder($uid);
		if ($home->getRelativePath($current->getPath()) === '/' . $valid) {
			return $valid;
		}
		if ($home->nodeExists($valid)) {
			throw new \RuntimeException('exists');
		}
		$parent = $home;
		$segments = explode('/', $valid);
		array_pop($segments);
		foreach ($segments as $segment) {
			$parent = $parent->nodeExists($segment) ? $parent->get($segment) : $parent->newFolder($segment);
			if (!$parent instanceof Folder) {
				throw new \RuntimeException('not a folder');
			}
		}
		$current->move($home->getPath() . '/' . $valid);
		$this->config->setUserValue($uid, Application::APP_ID, 'folder', $valid);
		$this->config->setUserValue($uid, Application::APP_ID, self::FOLDER_ID_KEY, (string)$current->getId());
		return $valid;
	}

	/** WebDAV address of the folder, ending with "/". */
	public function davUrl(string $uid): string {
		$path = implode('/', array_map('rawurlencode', explode('/', $this->folder($uid))));
		return $this->urlGenerator->getAbsoluteURL('/remote.php/dav/files/' . rawurlencode($uid) . '/' . $path . '/');
	}

	/** The folder, created when missing (segment by segment). */
	public function ensureFolder(string $uid): Folder {
		$node = $this->rootFolder->getUserFolder($uid);
		foreach (explode('/', $this->folder($uid)) as $segment) {
			if ($node->nodeExists($segment)) {
				$next = $node->get($segment);
				if (!$next instanceof Folder) {
					throw new \RuntimeException('not a folder');
				}
				$node = $next;
			} else {
				$node = $node->newFolder($segment);
			}
		}
		return $node;
	}

	private function existingFolder(string $uid): ?Folder {
		try {
			$node = $this->rootFolder->getUserFolder($uid)->get($this->folder($uid));
			return $node instanceof Folder ? $node : null;
		} catch (NotFoundException) {
			return null;
		}
	}

	/** A problem the administrator's rules cause before any link is made, or null. */
	private function policyProblem(): ?string {
		if (!$this->shareManager->shareApiAllowLinks()) {
			return 'linksDisabled';
		}
		if ($this->shareManager->shareApiLinkEnforcePassword()) {
			return 'passwordEnforced';
		}
		return null;
	}

	/** A read-only, password-less, downloadable, unexpired public link of the folder. */
	private function usableShare(string $uid, Folder $folder): ?IShare {
		foreach ($this->shareManager->getSharesBy($uid, IShare::TYPE_LINK, $folder, false, -1, 0) as $share) {
			$expires = $share->getExpirationDate();
			if ($share->getPermissions() === Constants::PERMISSION_READ
				&& ($share->getPassword() === null || $share->getPassword() === '')
				&& !$share->getHideDownload()
				&& ($expires === null || $expires > new \DateTime())) {
				return $share;
			}
		}
		return null;
	}

	/** Tokens of the folder links the app handed out, newest last (kept across folder changes). */
	private const TOKENS_KEY = 'share_tokens';
	private const TOKENS_KEPT = 10;

	/** @return list<string> */
	private function knownTokens(string $uid): array {
		$v = json_decode($this->config->getUserValue($uid, Application::APP_ID, self::TOKENS_KEY, '[]'), true);
		return is_array($v) ? array_values(array_filter($v, 'is_string')) : [];
	}

	private function rememberToken(string $uid, ?IShare $share): void {
		$token = $share?->getToken();
		if ($token === null || $token === '') {
			return;
		}
		$tokens = $this->knownTokens($uid);
		if (in_array($token, $tokens, true)) {
			return;
		}
		$tokens[] = $token;
		$this->config->setUserValue($uid, Application::APP_ID, self::TOKENS_KEY, json_encode(array_slice($tokens, -self::TOKENS_KEPT)));
	}

	/**
	 * Whether a public link is one friends' apps read: a read-only, password-less, downloadable,
	 * unexpired link (Nextcloud refuses expired ones) of the owner's TrianguLair folder, or a link
	 * the app handed out before the owner chose another folder (friends keep the old read address
	 * until the owner's app publishes the new one). Used for CORS (lib/Dav/FriendsCorsPlugin.php).
	 */
	public function isFriendsShare(string $token): bool {
		try {
			$share = $this->shareManager->getShareByToken($token);
		} catch (\Throwable) {
			return false;
		}
		if ($share->getShareType() !== IShare::TYPE_LINK
			|| $share->getPermissions() !== Constants::PERMISSION_READ
			|| ($share->getPassword() !== null && $share->getPassword() !== '')
			|| $share->getHideDownload()) {
			return false;
		}
		$owner = $share->getSharedBy();
		try {
			$node = $share->getNode();
			if (in_array($node->getId(), $this->layout->protectedIds($owner), true)) {
				return false;
			}
		} catch (\Throwable) {
			return false;
		}
		if (in_array($token, $this->knownTokens($owner), true)) {
			return true;
		}
		try {
			return $node instanceof Folder && $this->isTrianguLairFolder($owner, $node);
		} catch (\Throwable) {
			return false;
		}
	}

	/** Files only a TrianguLair folder holds at its top: the signed index and the encrypted vault (packages/sync). */
	public const MARKERS = ['index.json', 'vault.bin'];

	/**
	 * Whether a folder of `$uid` is a TrianguLair folder: the one this app's setting names, or any
	 * folder holding the app's own files (MARKERS). The app's storage settings may name another
	 * folder than this app's setting (settings typed as WebDAV, a folder chosen on a phone, a
	 * folder made again elsewhere): its read link and its drops must work, and notify, all the same.
	 */
	public function isTrianguLairFolder(string $uid, Folder $folder): bool {
		// Never `TrianguLair/` nor `TrianguLair/Guests/` (they hold the guests' spaces).
		if (in_array($folder->getId(), $this->layout->protectedIds($uid), true)) {
			return false;
		}
		try {
			if ($this->existingFolder($uid)?->getId() === $folder->getId()) {
				return true;
			}
		} catch (\Throwable) {
			// Looked at by its files below.
		}
		foreach (self::MARKERS as $marker) {
			try {
				if ($folder->nodeExists($marker)) {
					return true;
				}
			} catch (\Throwable) {
			}
		}
		return false;
	}

	/** Sub-folder of the TrianguLair folder holding one inbox per personal link (`inbox/<link id>/`). */
	public const INBOX = 'inbox';

	/**
	 * The inbox folder of a TrianguLair file drop, or null: an upload-only (create permission
	 * only), unexpired public link that the owner's app made for a personal link's inbox,
	 * `<TrianguLair folder>/inbox/<link id>/`, the TrianguLair folder being this app's setting or
	 * any folder holding the app's files (isTrianguLairFolder: the app's storage may name another
	 * folder). Any other link (another folder, more permissions) is not one.
	 *
	 * A password on it is fine: where the administrator enforces link passwords, the owner's app
	 * sets a random one and publishes it with the drop (sealed, in its feed), and the page sends it
	 * as Basic auth; Nextcloud checks it (public WebDAV's own authentication), as for any link. An
	 * enforced expiry date is fine too (the owner's app renews it).
	 */
	public function dropFolder(string $token): ?Folder {
		try {
			$share = $this->shareManager->getShareByToken($token);
		} catch (\Throwable) {
			return null;
		}
		$expires = $share->getExpirationDate();
		if ($share->getShareType() !== IShare::TYPE_LINK
			|| $share->getPermissions() !== Constants::PERMISSION_CREATE
			|| ($expires !== null && $expires <= new \DateTime())) {
			return null;
		}
		try {
			$node = $share->getNode();
			$inbox = $node->getParent();
			if (!$node instanceof Folder || $inbox->getName() !== self::INBOX
				|| !preg_match('/^[A-Za-z0-9_-]{8,32}$/', $node->getName())) {
				return null;
			}
			$root = $inbox->getParent();
			return $root instanceof Folder && $this->isTrianguLairFolder($share->getSharedBy(), $root) ? $node : null;
		} catch (\Throwable) {
			return null;
		}
	}

	/** The share label of drops whose files are not for moderation (a device transfer; src/lists/drops.ts). */
	public const QUIET_LABEL = 'triangulair-quiet';
	/** The label of a friend's ping drop (« Me prévenir de ses nouveautés »): « Du nouveau chez un ami », per drop. */
	public const PING_LABEL = 'triangulair-ping';

	/** The account a drop's arrivals are for: the user who made its link (their app did), or null. */
	public function dropUser(string $token): ?string {
		try {
			$uid = $this->shareManager->getShareByToken($token)->getSharedBy();
			return $uid !== '' ? $uid : null;
		} catch (\Throwable) {
			return null;
		}
	}

	/** Whether a drop's arrivals notify its owner (not for a device transfer's drop). */
	public function dropNotifies(string $token): bool {
		try {
			return $this->shareManager->getShareByToken($token)->getLabel() !== self::QUIET_LABEL;
		} catch (\Throwable) {
			return false;
		}
	}

	/** Whether a drop is a ping drop (one per friend, made by the app with PING_LABEL). */
	public function dropPings(string $token): bool {
		try {
			return $this->shareManager->getShareByToken($token)->getLabel() === self::PING_LABEL;
		} catch (\Throwable) {
			return false;
		}
	}

	public function isDropShare(string $token): bool {
		return $this->dropFolder($token) !== null;
	}

	/**
	 * Whether `TrianguLair/` or `TrianguLair/Guests/` is shared (a public link, or with people):
	 * that would hand out the guests' spaces. Flagged in the settings and the hosting screen.
	 */
	public function parentShared(string $uid): bool {
		try {
			$home = $this->rootFolder->getUserFolder($uid);
			foreach ($this->layout->protectedIds($uid) as $id) {
				foreach ($home->getById($id) as $node) {
					foreach ([IShare::TYPE_LINK, IShare::TYPE_USER, IShare::TYPE_GROUP, IShare::TYPE_EMAIL] as $type) {
						if ($this->shareManager->getSharesBy($uid, $type, $node, false, 1, 0) !== []) {
							return true;
						}
					}
				}
			}
		} catch (\Throwable) {
		}
		return false;
	}

	/** @return array{readUrl: ?string, shareUrl: ?string, expiration: ?string, problem: ?string} */
	private function describe(?IShare $share, ?string $problem): array {
		$token = $share?->getToken();
		$publicDav = (int)(Util::getVersion()[0] ?? 0) >= 29;
		if ($token !== null && !$publicDav) {
			$problem ??= 'publicDavMissing';
		}
		return [
			'readUrl' => $token !== null && $publicDav ? $this->urlGenerator->getAbsoluteURL('/public.php/dav/files/' . $token . '/') : null,
			'shareUrl' => $token !== null ? $this->urlGenerator->linkToRouteAbsolute('files_sharing.sharecontroller.showShare', ['token' => $token]) : null,
			'expiration' => $share?->getExpirationDate()?->format('Y-m-d'),
			'problem' => $problem,
		];
	}

	/** The state of the link, nothing created. */
	public function shareStatus(string $uid): array {
		$folder = $this->existingFolder($uid);
		$share = $folder !== null ? $this->usableShare($uid, $folder) : null;
		$this->rememberToken($uid, $share);
		return $this->describe($share, $share === null ? $this->policyProblem() : null) + ['parentShared' => $this->parentShared($uid)];
	}

	/** The folder and its link, created (or made again) when missing. */
	public function ensureShare(string $uid): array {
		$problem = $this->policyProblem();
		if ($problem !== null) {
			return $this->describe(null, $problem);
		}
		try {
			$folder = $this->ensureFolder($uid);
			$share = $this->usableShare($uid, $folder);
			if ($share === null) {
				$share = $this->shareManager->newShare();
				$share->setNode($folder)
					->setShareType(IShare::TYPE_LINK)
					->setPermissions(Constants::PERMISSION_READ)
					->setSharedBy($uid);
				$share = $this->shareManager->createShare($share);
			}
			$this->rememberToken($uid, $share);
			return $this->describe($share, null);
		} catch (\Throwable $e) {
			$this->logger->warning('TrianguLair: could not make the public link of the folder', ['exception' => $e, 'app' => Application::APP_ID]);
			$message = $e->getMessage() . ' ' . (method_exists($e, 'getHint') ? (string)$e->getHint() : '');
			return $this->describe(null, stripos($message, 'password') !== false ? 'passwordEnforced' : 'failed');
		}
	}
}
