<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Service;

use OCA\TrianguLair\AppInfo\Application;
use OCP\AppFramework\Http\EmptyContentSecurityPolicy;
use OCP\IConfig;
use OCP\IUserSession;

/**
 * The Content Security Policy of the web app's files.
 *
 * An exact EmptyContentSecurityPolicy (not a subclass) is sent by Nextcloud as it is, without the
 * nonce and 'strict-dynamic' of its own pages, which the exported web app (plain script files)
 * does not use. It is sent with every file of the web app, not only the page: a worker (the map's,
 * the service worker) runs under the policy of its own script's response.
 *
 * - scripts: this server only, plus 'wasm-unsafe-eval' for WebAssembly (the encryption library and
 *   the local database are WebAssembly). Never 'unsafe-eval': the bundle needs no eval.
 * - workers: this server and blob: (the ZIP library's worker).
 * - connections and images: this server, the third-party services the app uses (THIRD_PARTY) and,
 *   by default, any https address, because friends' storages, their photos and a custom map style
 *   can be anywhere. An administrator can restrict them to the list:
 *   `occ config:app:set triangulair csp_any_https --value=no` (friends on other servers then
 *   cannot be read). More addresses (an Ollama server for everyone):
 *   `occ config:app:set triangulair csp_extra_hosts --value="https://ollama.example.org"`.
 *   A user's own Ollama server (Nextcloud › Settings › TrianguLair) is added for that user.
 * - framing: by this server only (the page inside Nextcloud).
 */
class ContentPolicy {
	/** The third-party services the web app calls (docs/nextcloud-app.md, "Privacy"). */
	public const THIRD_PARTY = [
		// Base map (style, tiles, glyphs, sprites).
		'https://tiles.openfreemap.org',
		// OpenStreetMap data: Overpass (and its public mirrors), search, place details, notes.
		'https://overpass-api.de',
		'https://overpass.private.coffee',
		'https://ovp.dresel.systems',
		'https://photon.komoot.io',
		'https://nominatim.openstreetmap.org',
		'https://api.openstreetmap.org',
		'https://www.openstreetmap.org',
		// Photos of places.
		'https://commons.wikimedia.org',
		'https://upload.wikimedia.org',
		'https://www.wikidata.org',
	];

	public function __construct(
		private IConfig $config,
		private IUserSession $userSession,
	) {
	}

	/** "https://host[:port]" (or http for a local Ollama), or null. */
	public static function origin(string $url): ?string {
		$parts = parse_url(trim($url));
		if (!is_array($parts) || !isset($parts['scheme'], $parts['host'])) {
			return null;
		}
		$scheme = strtolower($parts['scheme']);
		if (($scheme !== 'https' && $scheme !== 'http') || isset($parts['user']) || isset($parts['pass'])) {
			return null;
		}
		if (!preg_match('/^[A-Za-z0-9.-]+$|^\[[0-9A-Fa-f:.]+\]$/', $parts['host'])) {
			return null;
		}
		return $scheme . '://' . strtolower($parts['host']) . (isset($parts['port']) ? ':' . (int)$parts['port'] : '');
	}

	/** @return list<string> */
	public function extraHosts(): array {
		$hosts = [];
		$raw = $this->config->getAppValue(Application::APP_ID, 'csp_extra_hosts', '');
		foreach (preg_split('/[\s,]+/', $raw, -1, PREG_SPLIT_NO_EMPTY) ?: [] as $h) {
			$o = self::origin($h);
			if ($o !== null) {
				$hosts[] = $o;
			}
		}
		$user = $this->userSession->getUser();
		if ($user !== null) {
			$o = self::origin($this->config->getUserValue($user->getUID(), Application::APP_ID, 'ollama_url', ''));
			if ($o !== null) {
				$hosts[] = $o;
			}
		}
		return array_values(array_unique($hosts));
	}

	public function anyHttps(): bool {
		return $this->config->getAppValue(Application::APP_ID, 'csp_any_https', 'yes') !== 'no';
	}

	public function policy(): EmptyContentSecurityPolicy {
		$p = new EmptyContentSecurityPolicy();
		$p->addAllowedScriptDomain("'self'");
		if (method_exists($p, 'allowEvalWasm')) {
			$p->allowEvalWasm(true);
		}
		$p->addAllowedStyleDomain("'self'");
		$p->allowInlineStyle(true);
		$p->addAllowedFontDomain("'self'");
		$p->addAllowedFontDomain('data:');
		$p->addAllowedWorkerSrcDomain("'self'");
		$p->addAllowedWorkerSrcDomain('blob:');
		$p->addAllowedMediaDomain("'self'");
		$p->addAllowedMediaDomain('blob:');
		$p->addAllowedFrameAncestorDomain("'self'");
		$p->addAllowedFormActionDomain("'self'");
		$remote = array_merge(self::THIRD_PARTY, $this->extraHosts());
		if ($this->anyHttps()) {
			$remote[] = 'https:';
		}
		foreach (array_merge(["'self'"], $remote) as $h) {
			$p->addAllowedConnectDomain($h);
		}
		foreach (array_merge(["'self'", 'data:', 'blob:'], $remote) as $h) {
			$p->addAllowedImageDomain($h);
		}
		return $p;
	}
}
