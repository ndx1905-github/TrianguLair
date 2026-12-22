<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Service;

/** A failure of the translation proxy (TranslateService): an error code for the caller and its HTTP status. */
class TranslateException extends \RuntimeException {
	public function __construct(
		public readonly string $error,
		public readonly int $status,
	) {
		parent::__construct($error);
	}
}
