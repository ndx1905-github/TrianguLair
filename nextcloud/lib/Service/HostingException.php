<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Service;

/** A refusal of the hosted guests' API: an error code for the app and its HTTP status. */
class HostingException extends \RuntimeException {
	public function __construct(
		public readonly string $error,
		public readonly int $status,
	) {
		parent::__construct($error);
	}
}
