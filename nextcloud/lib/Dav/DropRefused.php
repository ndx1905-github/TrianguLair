<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Dav;

use Sabre\DAV\Exception;

/** A suggestion upload refused by FriendsCorsPlugin (403 bad name, 413 too big, 507 inbox full). */
class DropRefused extends Exception {
	public function __construct(
		private int $status,
		string $message,
	) {
		parent::__construct($message);
	}

	public function getHTTPCode(): int {
		return $this->status;
	}
}
