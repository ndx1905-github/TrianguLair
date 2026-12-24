<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Service;

use OCA\TrianguLair\AppInfo\Application;
use OCP\Http\Client\IClientService;
use OCP\IConfig;
use OCP\IURLGenerator;
use Psr\Log\LoggerInterface;

/**
 * Web Push to the user's installed TrianguLair web app (« Let me know when there is something to
 * moderate », the app's settings), in pure PHP with OpenSSL, no dependency:
 *
 * - **No payload**: the push message is empty, so there is nothing to encrypt (RFC 8291 is not
 *   needed); the service worker shows a fixed text (web/service-worker.js). The push service learns
 *   only that this server woke this browser, and when.
 * - **VAPID** (RFC 8292): one P-256 key pair per server, made on first use (app value); each
 *   request carries a JWT signed with ES256 (`aud` the push service's origin, `sub` this server's
 *   address, valid 12 hours).
 * - Subscriptions: at most MAX_SUBSCRIPTIONS per user (user preference `push_subscriptions`, the
 *   oldest goes first), only to known push services over HTTPS (PUSH_HOSTS: Google, Mozilla, Apple,
 *   Microsoft), so this server never posts to an address a user typed. A subscription the service
 *   says is gone (404, 410) is deleted.
 */
class WebPush {
	public const MAX_SUBSCRIPTIONS = 5;
	public const TTL = 86400;
	/** Host suffixes of the browsers' push services. */
	public const PUSH_HOSTS = ['.googleapis.com', '.mozilla.com', '.push.apple.com', '.notify.windows.com'];
	private const KEY = 'push_subscriptions';

	public function __construct(
		private IConfig $config,
		private IClientService $clients,
		private IURLGenerator $url,
		private LoggerInterface $logger,
	) {
	}

	public static function b64u(string $bin): string {
		return rtrim(strtr(base64_encode($bin), '+/', '-_'), '=');
	}

	public static function unb64u(string $s): string {
		return (string)base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4), true);
	}

	/** Whether an endpoint is an HTTPS address of a known push service. */
	public static function validEndpoint(string $endpoint): bool {
		if (strlen($endpoint) > 1024 || !str_starts_with($endpoint, 'https://')) {
			return false;
		}
		$p = parse_url($endpoint);
		if (!is_array($p) || isset($p['user']) || isset($p['pass']) || isset($p['port']) || !isset($p['host'])) {
			return false;
		}
		$host = '.' . strtolower($p['host']);
		foreach (self::PUSH_HOSTS as $suffix) {
			if (str_ends_with($host, $suffix)) {
				return true;
			}
		}
		return false;
	}

	/** The server's VAPID key pair (PEM private key, raw public key), made once. */
	private function vapid(): array {
		$pem = $this->config->getAppValue(Application::APP_ID, 'vapid_private', '');
		$key = $pem !== '' ? openssl_pkey_get_private($pem) : false;
		if ($key === false) {
			$key = openssl_pkey_new(['private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1']);
			if ($key === false || !openssl_pkey_export($key, $pem)) {
				throw new \RuntimeException('could not make a VAPID key');
			}
			$this->config->setAppValue(Application::APP_ID, 'vapid_private', $pem);
		}
		$ec = openssl_pkey_get_details($key)['ec'] ?? null;
		if (!is_array($ec)) {
			throw new \RuntimeException('bad VAPID key');
		}
		$pub = "\x04" . str_pad($ec['x'], 32, "\0", STR_PAD_LEFT) . str_pad($ec['y'], 32, "\0", STR_PAD_LEFT);
		return [$key, $pub];
	}

	/** The application server key the browser subscribes with (base64url, 65 bytes). */
	public function publicKey(): string {
		return self::b64u($this->vapid()[1]);
	}

	/** A DER ECDSA signature as the 64 raw bytes JWS wants (r ‖ s). */
	public static function derToRaw(string $der): string {
		$o = 2 + (ord($der[1]) & 0x80 ? (ord($der[1]) & 0x7f) : 0);
		$out = '';
		for ($i = 0; $i < 2; $i++) {
			$len = ord($der[$o + 1]);
			$int = ltrim(substr($der, $o + 2, $len), "\0");
			$out .= str_pad($int, 32, "\0", STR_PAD_LEFT);
			$o += 2 + $len;
		}
		return $out;
	}

	/** `Authorization: vapid t=…, k=…` for one push service. */
	public function authorization(string $endpoint, ?int $now = null): string {
		[$key, $pub] = $this->vapid();
		$p = parse_url($endpoint);
		$aud = 'https://' . $p['host'];
		$sub = $this->url->getAbsoluteURL('/');
		if (!str_starts_with($sub, 'https://')) {
			$sub = 'https://localhost/';
		}
		$input = self::b64u('{"typ":"JWT","alg":"ES256"}') . '.'
			. self::b64u(json_encode(['aud' => $aud, 'exp' => ($now ?? time()) + 43200, 'sub' => $sub], JSON_UNESCAPED_SLASHES));
		if (!openssl_sign($input, $der, $key, OPENSSL_ALGO_SHA256)) {
			throw new \RuntimeException('could not sign');
		}
		return 'vapid t=' . $input . '.' . self::b64u(self::derToRaw($der)) . ', k=' . self::b64u($pub);
	}

	/** @return list<string> the user's endpoints */
	public function subscriptions(string $uid): array {
		$v = json_decode($this->config->getUserValue($uid, Application::APP_ID, self::KEY, '[]'), true);
		return is_array($v) ? array_values(array_filter($v, fn ($e) => is_string($e) && self::validEndpoint($e))) : [];
	}

	private function save(string $uid, array $list): void {
		if ($list === []) {
			$this->config->deleteUserValue($uid, Application::APP_ID, self::KEY);
			return;
		}
		$this->config->setUserValue($uid, Application::APP_ID, self::KEY, json_encode(array_values($list), JSON_UNESCAPED_SLASHES));
	}

	public function subscribe(string $uid, string $endpoint): bool {
		if (!self::validEndpoint($endpoint)) {
			return false;
		}
		$list = array_values(array_filter($this->subscriptions($uid), fn ($e) => $e !== $endpoint));
		$list[] = $endpoint;
		$this->save($uid, array_slice($list, -self::MAX_SUBSCRIPTIONS));
		return true;
	}

	public function unsubscribe(string $uid, string $endpoint): void {
		$this->save($uid, array_filter($this->subscriptions($uid), fn ($e) => $e !== $endpoint));
	}

	/** Wakes each of the user's subscribed browsers (empty message). Never throws. */
	public function send(string $uid): void {
		$list = $this->subscriptions($uid);
		if ($list === []) {
			return;
		}
		// When this server last woke the user's browsers (diagnostics; checked by the CI's end-to-end test).
		$this->config->setUserValue($uid, Application::APP_ID, 'push_sent_at', (string)time());
		$client = $this->clients->newClient();
		$gone = [];
		foreach ($list as $endpoint) {
			try {
				$r = $client->post($endpoint, [
					'headers' => ['Authorization' => $this->authorization($endpoint), 'TTL' => (string)self::TTL, 'Urgency' => 'normal', 'Topic' => 'triangulair-moderation', 'Content-Length' => '0'],
					'body' => '',
					'timeout' => 5,
					'http_errors' => false,
				]);
				$status = $r->getStatusCode();
				if ($status === 404 || $status === 410) {
					$gone[] = $endpoint;
				} elseif ($status >= 400) {
					$this->logger->info('TrianguLair: a push service answered ' . $status);
				}
			} catch (\Throwable $e) {
				$this->logger->info('TrianguLair: could not reach a push service', ['exception' => $e]);
			}
		}
		if ($gone !== []) {
			$this->save($uid, array_diff($list, $gone));
		}
	}
}
