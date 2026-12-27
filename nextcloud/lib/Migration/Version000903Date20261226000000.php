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
 * Hosted friend invitations (lib/Service/HostingService.php): who invited whom (`parent_guest`, a
 * guest id, on invitations and guests), each guest's "invitations with storage" credits
 * (`credits`, -1 = unlimited) and whether the host suspended their space (`suspended`).
 */
class Version000903Date20261226000000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		$changed = false;
		if ($schema->hasTable('triangulair_invites')) {
			$t = $schema->getTable('triangulair_invites');
			if (!$t->hasColumn('parent_guest')) {
				$t->addColumn('parent_guest', Types::STRING, ['notnull' => false, 'length' => 32]);
				$t->addIndex(['parent_guest'], 'tl_inv_parent');
				$changed = true;
			}
		}
		if ($schema->hasTable('triangulair_guests')) {
			$t = $schema->getTable('triangulair_guests');
			if (!$t->hasColumn('parent_guest')) {
				$t->addColumn('parent_guest', Types::STRING, ['notnull' => false, 'length' => 32]);
				$changed = true;
			}
			if (!$t->hasColumn('credits')) {
				$t->addColumn('credits', Types::INTEGER, ['notnull' => true, 'default' => 3]);
				$changed = true;
			}
			if (!$t->hasColumn('suspended')) {
				$t->addColumn('suspended', Types::SMALLINT, ['notnull' => true, 'default' => 0]);
				$changed = true;
			}
		}
		return $changed ? $schema : null;
	}
}
