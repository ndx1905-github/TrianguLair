<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Service;

use OCP\IURLGenerator;

/**
 * The exported web app (the `web/` folder of this app, made by scripts/build.mjs).
 *
 * It is built once for every Nextcloud with a placeholder base path. Its base path on this server,
 * `<webroot>/index.php/apps/triangulair/web`, depends on the webroot, so the files are served by
 * WebController with the placeholder replaced, never straight by the web server: the base path is
 * decided at run time, by the server, and one archive works on every Nextcloud (docs/nextcloud-app.md).
 */
class WebAssets {
	/** Must be the base path scripts/build.mjs exports with (TL_WEB_BASE). */
	public const PLACEHOLDER = '/triangulair-nextcloud-base';

	private const TYPES = [
		'html' => 'text/html; charset=utf-8',
		'js' => 'text/javascript; charset=utf-8',
		'css' => 'text/css; charset=utf-8',
		'json' => 'application/json',
		'webmanifest' => 'application/manifest+json',
		'svg' => 'image/svg+xml',
		'png' => 'image/png',
		'jpg' => 'image/jpeg',
		'ico' => 'image/x-icon',
		'ttf' => 'font/ttf',
		'otf' => 'font/otf',
		'woff' => 'font/woff',
		'woff2' => 'font/woff2',
		'wasm' => 'application/wasm',
		'pbf' => 'application/x-protobuf',
	];

	/** Text files: the placeholder is replaced in them. */
	private const TEXT = ['html', 'js', 'css', 'json', 'webmanifest', 'svg'];

	private string $dir;

	public function __construct(
		private IURLGenerator $urlGenerator,
	) {
		$this->dir = dirname(__DIR__, 2) . '/web';
	}

	/** The web app's base path on this server, without a trailing slash. */
	public function basePath(): string {
		return rtrim($this->urlGenerator->getWebroot(), '/') . '/index.php/apps/triangulair/web';
	}

	public function absoluteBase(): string {
		return $this->urlGenerator->getAbsoluteURL($this->basePath());
	}

	/** Whether the archive holds the web app (a source checkout does not until it is built). */
	public function built(): bool {
		return is_file($this->dir . '/index.html');
	}

	/** The file for a request path inside web/, or null (missing, a folder, or outside). */
	public function find(string $path): ?string {
		if ($path === '' || str_contains($path, "\0") || str_contains($path, '\\')) {
			return null;
		}
		foreach (explode('/', $path) as $segment) {
			if ($segment === '' || $segment === '.' || $segment === '..' || str_starts_with($segment, '.')) {
				return null;
			}
		}
		$root = realpath($this->dir);
		$file = realpath($this->dir . '/' . $path);
		if ($root === false || $file === false || !str_starts_with($file, $root . DIRECTORY_SEPARATOR) || !is_file($file)) {
			return null;
		}
		return $file;
	}

	public function contentType(string $file): string {
		return self::TYPES[strtolower(pathinfo($file, PATHINFO_EXTENSION))] ?? 'application/octet-stream';
	}

	/**
	 * Content-hashed files (Expo's bundles and assets): cached for good. Everything else
	 * (index.html, sw.js, the manifest, icons, the map worker) is checked every time.
	 */
	public function immutable(string $path): bool {
		return str_starts_with($path, '_expo/static/') || str_starts_with($path, 'assets/')
			|| preg_match('/[.-][0-9a-f]{16,}\.[a-z0-9]+$/', $path) === 1;
	}

	/** The file's content for this server: the placeholder base path replaced in text files. */
	public function read(string $file): string {
		$data = file_get_contents($file);
		if ($data === false) {
			throw new \RuntimeException('Cannot read ' . basename($file));
		}
		$ext = strtolower(pathinfo($file, PATHINFO_EXTENSION));
		if (in_array($ext, self::TEXT, true)) {
			$data = str_replace(self::PLACEHOLDER, $this->basePath(), $data);
		}
		return $data;
	}
}
