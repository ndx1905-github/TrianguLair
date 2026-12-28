<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Service;

/**
 * A failure of the translation proxy (TranslateService): an error code for the caller, its HTTP
 * status, and what the caller may show (`detail`: the Ollama address as this server sees it, the
 * model, the HTTP status Ollama answered, why this Nextcloud's own translation failed; never the
 * text).
 */
class TranslateException extends \RuntimeException {
	/** @param array{url?: string, model?: string, status?: int, nextcloudError?: string, textOnly?: bool} $detail */
	public function __construct(
		public readonly string $error,
		public readonly int $status,
		string $message = '',
		public readonly array $detail = [],
	) {
		parent::__construct($message !== '' ? $message : $error);
	}

	/** The JSON answer of a route: `{error, message, …detail}`. */
	public function toArray(): array {
		return ['error' => $this->error, 'message' => $this->getMessage()] + $this->detail;
	}
}
