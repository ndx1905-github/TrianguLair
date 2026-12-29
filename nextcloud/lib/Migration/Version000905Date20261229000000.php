<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Types;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/**
 * A space offered to a friend (lib/Service/HostingService.php `friendInviteStatus`): each guest
 * keeps the hash of the invitation they redeemed (`invite_hash`), so that the host's app can learn
 * that the space it offered was taken, and its read address, without its friend's app.
 */
class Version000905Date20261229000000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		if (!$schema->hasTable('triangulair_guests')) {
			return null;
		}
		$t = $schema->getTable('triangulair_guests');
		if ($t->hasColumn('invite_hash')) {
			return null;
		}
		$t->addColumn('invite_hash', Types::STRING, ['notnull' => false, 'length' => 64]);
		$t->addIndex(['invite_hash'], 'tl_guest_invite');
		return $schema;
	}
}
