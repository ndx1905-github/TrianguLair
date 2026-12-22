<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Service;

/** A refused key request (lib/Service/KeyService.php): the error code and HTTP status for the app. */
class KeyException extends \Exception {
	public function __construct(
		public readonly string $error,
		public readonly int $status,
	) {
		parent::__construct($error);
	}
}
